import {createServer} from 'node:http';
import {createHash, randomUUID, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ComparisonUnavailable} from './comparator.js';
import {Conflict,sqliteBusy} from './db/store.js';
import {Invalid, parse, Unsupported} from './core/input.js';

const fingerprint = value => createHash('sha256').update(value).digest();
const maxBytes = 1024 * 1024;
const maxSnapshotBytes = 1024 * 1024;
const resources = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js', ['app.js','text/javascript']],
  ['/recovery.js', ['recovery.js','text/javascript']],
  ['/findings.js', ['findings.js','text/javascript']],
  ['/style.css', ['style.css','text/css']],
  ['/mark.svg', ['mark.svg','image/svg+xml']]
]);

export function credentials(publisher, reviewer) {
  if (![publisher,reviewer].every(key => /^[A-Za-z0-9_-]{32,128}$/.test(key ?? '')) || publisher === reviewer) {
    throw new Error('Set distinct PUBLISHER_KEY and REVIEWER_KEY (32-128 URL-safe characters).');
  }
  const keys = [fingerprint(publisher), fingerprint(reviewer)];
  return header => {
    const hash = fingerprint(/^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(header ?? '')?.[1] ?? '');
    const publish = timingSafeEqual(hash,keys[0]);
    const review = timingSafeEqual(hash,keys[1]);
    if (!publish && !review) throw new Conflict(401, 'A valid access key is required.');
    return publish ? 'publisher' : 'reviewer';
  };
}

async function readBody(req) {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new Conflict(415, 'Send application/json.');
  }
  const oversized = new Conflict(413,'Payload exceeds 1 MiB.');
  if (Number(req.headers['content-length']) > maxBytes) throw oversized;
  const chunks = [];
  let size = 0;
  for await (const part of req.iterator({destroyOnReturn:false})) {
    size += part.length;
    if (size > maxBytes) throw oversized;
    chunks.push(part);
  }
  let text;
  try {
    text = new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
  } catch {
    throw new Invalid('Invalid UTF-8.');
  }
  return text;
}

export function apiServer(store, {auth, demo=false, log=console.log}) {
  if (!demo && !auth) throw new Error('Authentication required.');
  const assets = new Map([...resources].map(([path,[file,type]]) =>
    [path, {body: readFileSync(new URL('../web/' + file,import.meta.url)), type}]));
  const reviewCache = {hits:0,misses:0,oversized:0,bytes:0};
  const counters = {requests:0, errors:0, conflicts:0, comparisonUnavailable:0, databaseBusy:0, reviewCache, started:new Date().toISOString()};
  // One room per server. Only the response bytes are shared across authorized
  // readers. Recheck the committed event even when the revision ID is identical.
  let snapshot;
  function readReview(known) {
    if (snapshot && snapshot.etag === store.currentTag()) {
      if (known === snapshot.etag) return {etag:known};
      reviewCache.hits++;
      return snapshot;
    }
    snapshot = undefined;
    reviewCache.bytes = 0;
    // Another writer can commit after the check. Use state()'s own tag.
    const result = store.state(known);
    if (result.data) reviewCache.misses++;
    return result;
  }
  function encodeReview({etag,data}) {
    const body = Buffer.from(JSON.stringify(data));
    if (body.length <= maxSnapshotBytes) {
      snapshot = {etag,body};
      reviewCache.bytes = body.length;
    } else {
      snapshot = undefined;
      reviewCache.bytes = 0;
      reviewCache.oversized++;
    }
    return body;
  }
  const server = createServer({requestTimeout:15000, headersTimeout:10000, maxHeaderSize:8192}, async (req,res) => {
    const started = performance.now();
    const id = randomUUID();
    const {url,method,headers} = req;
    const get = method === 'GET';
    counters.requests++;
    res.setHeader('X-Request-Id',id);
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
    let route = 'other';
    res.once('finish', () => {
      if (res.statusCode >= 400) counters.errors++;
      if ([409,412].includes(res.statusCode)) counters.conflicts++;
      log(JSON.stringify({id,route,method,status:res.statusCode,ms:+(performance.now()-started).toFixed(2)}));
    });
    function send(status, data) {
      res.statusCode = status;
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
    }
    try {
      if (demo && (!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        headers.host !== '127.0.0.1:' + server.address().port ||
        (headers.origin && headers.origin !== 'http://' + headers.host))) {
        throw new Conflict(403, 'Demo access is local only.');
      }
      if (get && assets.has(url)) {
        route = 'asset';
        const {body,type} = assets.get(url);
        res.setHeader('Content-Type',type + '; charset=utf-8');
        return res.end(body);
      }
      if (get && url === '/healthz') {
        route = 'health';
        store.ping();
        return send(200,{ok:true});
      }
      const role = demo ? 'demo' : auth(headers.authorization);
      if (get && url === '/api/session') {
        route = 'session';
        return send(200,{role});
      }
      if (get && url === '/api/metrics') {
        route = 'metrics';
        return send(200,counters);
      }
      if (get && url === '/api/baseline') {
        route = 'baseline';
        return send(200,store.baseline());
      }
      if (get && url === '/api/compatible' && demo) {
        route = 'example';
        return send(200,JSON.parse(readFileSync(new URL('../examples/compatible.json',import.meta.url))));
      }
      const match = /^\/api\/revisions\/([1-9]\d{0,9})$/.exec(url);
      if (get && match) {
        route = 'revision';
        return send(200,store.revision(Number(match[1])));
      }
      if (url !== '/api/review') throw new Conflict(404,'No such resource.');
      route = 'review';
      if (!['GET','PUT','POST'].includes(method)) {
        res.setHeader('Allow','GET, PUT, POST');
        throw new Conflict(405,'Unsupported method.');
      }
      let result;
      if (get) result = readReview(headers['if-none-match']);
      else {
        const text = await readBody(req);
        const tag = headers['if-match'];
        result = method === 'PUT' ? await store.submit(tag,text,role) : await store.decide(tag,parse(text),role);
      }
      res.setHeader('ETag',result.etag);
      // Writes reach here only after COMMIT. Never cache a pending comparison.
      const body = result.body ?? (result.data && encodeReview(result));
      return send(body ? 200 : 304,body);
    } catch (error) {
      if (!req.complete) res.setHeader('Connection','close');
      if (error instanceof ComparisonUnavailable) {
        counters.comparisonUnavailable++;
        res.setHeader('Retry-After','1');
        return send(503,{error:error.message,writeRejected:true});
      }
      if (sqliteBusy(error) || (error instanceof Conflict && error.status === 503)) {
        counters.databaseBusy++;
        res.setHeader('Retry-After','1');
        return send(503,{error:'Database busy. Refresh before retrying.',id,writeRejected:!get});
      }
      if (error instanceof Conflict) {
        if (error.status === 401) res.setHeader('WWW-Authenticate','Bearer');
        return send(error.status,{error:error.message});
      }
      if (error instanceof Invalid || error instanceof Unsupported) return send(422,{error:error.message});
      log(JSON.stringify({id,event:'failure',code:error.code ?? error.name,sqlite:error.errcode}));
      return send(500,{error:'Internal error.',id});
    }
  });
  server.setTimeout(20000, socket => socket.destroy());
  server.maxConnections = 128;
  return server;
}

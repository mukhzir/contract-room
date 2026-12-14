import {readFileSync, mkdirSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {apiServer, credentials} from './http.js';
import {openStore} from './db/store.js';
import {parse} from './core/input.js';

const env = process.env;
const demo = process.argv.includes('--demo');
const host = demo ? '127.0.0.1' : env.HOST || '127.0.0.1';
const port = Number(env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid port.');
const examples = fileURLToPath(new URL('../examples/',import.meta.url));
function secret(name) {
  const path = env[name + '_FILE'];
  return path ? readFileSync(path,'utf8').trim() : env[name];
}
const auth = demo ? undefined : credentials(secret('PUBLISHER_KEY'),secret('REVIEWER_KEY'));
const db = demo ? ':memory:' : resolve(env.DATABASE || 'data/room.sqlite');
if (!demo) mkdirSync(dirname(db),{recursive:true,mode:0o700});
const store = openStore(db, () => {
  function read(name) {
    const raw = readFileSync(join(demo ? examples : env.SEED_DIR || examples,name + '.json'));
    if (raw.length > 1048576) throw new Error('Seed exceeds 1 MiB.');
    return parse(raw.toString('utf8'));
  }
  return {baseline:read('baseline'),consumers:read('consumers'),proposal:read('proposal')};
});
const server = apiServer(store,{auth,demo});
server.listen(port,host, () => {
  console.log(JSON.stringify({mode:demo ? 'temporary demo' : 'persistent',url:'http://' + host + ':' + server.address().port}));
});
function shutdown() {
  server.close(() => store.close());
}
process.once('SIGINT',shutdown);
process.once('SIGTERM',shutdown);

import assert from 'node:assert/strict';
import spec from '../examples/compatible.json' with {type:'json'};

const mode = process.argv[2];
assert.ok(['write','read'].includes(mode));
const url = 'http://127.0.0.1:4173/api/review';
const headers = {Authorization:'Bearer ' + process.env.PUBLISHER_KEY};
const current = await fetch(url,{headers});
assert.equal(current.status,200);
const review = await current.json();
if (mode === 'write') {
  assert.equal(review.current.id,1);
  const next = await fetch(url,{method:'PUT',headers:{...headers,'If-Match':current.headers.get('etag'),
    'Content-Type':'application/json'},body:JSON.stringify({spec})});
  assert.equal(next.status,200);
  assert.equal((await next.json()).current.id,2);
} else {
  assert.equal(review.current.id,2);
  assert.deepEqual(review.current.spec,spec);
  assert.equal(review.current.report.status,'clear');
}

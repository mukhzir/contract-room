import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Worker} from 'node:worker_threads';
import {ComparisonUnavailable,createComparator} from '../src/comparator.js';
import {Invalid} from '../src/core/input.js';
import {prepare} from '../src/proposal.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};

const context = {baseline,consumers};
const text = JSON.stringify({spec:proposal});

test('worker preserves strict parsing, report and document bytes across jobs',async t => {
  const comparator = createComparator(context);
  t.after(()=>comparator.close());
  await assert.rejects(comparator.run('{"spec":{},"spec":{}}'),Invalid);
  assert.deepEqual(await comparator.run(text),prepare(context,text));
  await assert.rejects(comparator.run('null'),Invalid);
  const unknown = JSON.stringify({spec:{...proposal,openapi:'3.1.0'}});
  assert.deepEqual(await comparator.run(unknown),prepare(context,unknown));
});

test('an interrupted worker rejects its job and a new worker can take the next one',async t => {
  let thread;
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const comparator = createComparator(context,{spawn(data) {
    thread = new Worker(new URL('./held-worker.js',import.meta.url),{workerData:{...data,gate}});
    return thread;
  }});
  t.after(()=>comparator.close());
  const result = assert.rejects(comparator.run(text),ComparisonUnavailable);
  await thread.terminate();
  await result;
  Atomics.store(gate,0,1);
  assert.deepEqual(await comparator.run(text),prepare(context,text));
});

test('a deadline retires a stalled worker and close stops admission',async () => {
  let thread;
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const comparator = createComparator(context,{timeoutMs:30,spawn(data) {
    thread = new Worker(new URL('./held-worker.js',import.meta.url),{workerData:{...data,gate}});
    return thread;
  }});
  const result = comparator.run(text);
  const exit = once(thread,'exit');
  await assert.rejects(result,ComparisonUnavailable);
  await exit;
  comparator.close();
  await assert.rejects(comparator.run(text),ComparisonUnavailable);
});

test('startup failure does not leak diagnostics or permanently occupy the slot',async t => {
  let attempts = 0;
  const comparator = createComparator(context,{spawn(workerData) {
    if (!attempts++) throw Error('private diagnostics');
    return new Worker(new URL('../src/compare-worker.js',import.meta.url),{workerData});
  }});
  t.after(()=>comparator.close());
  await assert.rejects(comparator.run(text),error =>
    error instanceof ComparisonUnavailable && !error.message.includes('private diagnostics'));
  assert.deepEqual(await comparator.run(text),prepare(context,text));
});

test('closing a room rejects an outstanding comparison',async () => {
  const comparator = createComparator(context);
  const result = assert.rejects(comparator.run(text),ComparisonUnavailable);
  comparator.close();
  await result;
});

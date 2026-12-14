import {Worker} from 'node:worker_threads';
import {Invalid} from './core/input.js';

export class ComparisonUnavailable extends Error {}

function start(workerData) {
  return new Worker(new URL('./compare-worker.js',import.meta.url),{workerData,env:{}});
}

// One active proposal per room, no waiting queue. Two proposals based on the
// same event cannot both commit, so avoid retaining work likely to be stale.
export function createComparator(context,{spawn=start,timeoutMs=10000}={}) {
  let worker, pending, retiring = false, closed = false;
  function finish(error,result) {
    if (!pending) return;
    const job = pending;
    pending = undefined;
    clearTimeout(job.timer);
    if (error) job.reject(error);
    else job.resolve(result);
  }
  function retire(thread) {
    if (worker !== thread || retiring) return;
    retiring = true;
    finish(new ComparisonUnavailable('Comparison interrupted. Refresh before retrying.'));
    thread.terminate();
  }
  function launch() {
    let thread;
    try { thread = spawn(context); }
    catch { throw new ComparisonUnavailable('Cannot start comparison. Refresh before retrying.'); }
    thread.on('message',result => {
      if (thread !== worker || retiring) return;
      if (result.invalid !== undefined) finish(new Invalid(result.invalid));
      else finish(null,result);
    });
    thread.once('error',()=>retire(thread));
    thread.once('messageerror',()=>retire(thread));
    thread.once('exit',() => {
      worker = undefined;
      retiring = false;
      finish(new ComparisonUnavailable('Comparison stopped. Refresh before retrying.'));
    });
    return thread;
  }
  async function run(text) {
    if (closed || retiring || pending) throw new ComparisonUnavailable('Comparison busy. Refresh before retrying.');
    worker ??= launch();
    const thread = worker;
    return new Promise((resolve,reject) => {
      pending = {resolve,reject,timer:setTimeout(()=>retire(thread),timeoutMs)};
      try { thread.postMessage(text); }
      catch { retire(thread); }
    });
  }
  function close() {
    closed = true;
    if (worker) retire(worker);
  }
  return {run,close};
}

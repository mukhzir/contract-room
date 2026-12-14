import {workerData} from 'node:worker_threads';

// Hold the real comparison until the reviewer has committed, independent of CPU speed.
Atomics.wait(workerData.gate,0,0,10000);
await import('../src/compare-worker.js');

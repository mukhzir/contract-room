import {parentPort,workerData} from 'node:worker_threads';
import {Invalid,Unsupported} from './core/input.js';
import {prepare} from './proposal.js';

parentPort.on('message',text => {
  try {
    parentPort.postMessage(prepare(workerData,text));
  } catch (error) {
    if (!(error instanceof Invalid || error instanceof Unsupported)) throw error;
    parentPort.postMessage({invalid:error.message});
  }
});

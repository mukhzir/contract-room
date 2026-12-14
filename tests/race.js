import {parentPort,workerData} from 'node:worker_threads';
import {openStore} from '../src/db/store.js';

const {path,etag,kind} = workerData;
const store = openStore(path);
parentPort.postMessage('ready');
parentPort.once('message', async () => {
  try {
    await store.decide(etag,{kind,note:'Review result'},'reviewer');
    parentPort.postMessage(200);
  } catch (e) {
    parentPort.postMessage(e.status);
  } finally {
    store.close();
  }
});

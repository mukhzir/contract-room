import {createHash} from 'node:crypto';
import {readJSON} from '../files.js';
import {Invalid,requireInput} from '../core/input.js';
import {auditDocument,summarize} from './coverage.js';

export function auditFiles(paths,options) {
  requireInput(paths.length > 0 && paths.length <= 32,'Usage: node src/audit.js [--details] file.json [more.json ...] (1–32 files)');
  const files = paths.map((path,index)=>{
    try {
      const {data,doc} = readJSON(path);
      const sha256 = createHash('sha256').update(data).digest('hex');
      return {sha256,...auditDocument(doc,options)};
    } catch (error) {
      // Avoid echoing paths, contract contents or operating system diagnostics.
      const reason = error instanceof Invalid ? error.message : 'Cannot read local UTF-8 JSON.';
      throw new Invalid('Input ' + (index+1) + ': ' + reason,{cause:error});
    }
  });
  return {summary:summarize(files),files};
}

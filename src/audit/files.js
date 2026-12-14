import {createHash} from 'node:crypto';
import {closeSync, fstatSync, openSync, readSync, constants} from 'node:fs';
import {Invalid, parse, requireInput} from '../core/input.js';
import {auditDocument, summarize} from './coverage.js';

const maxBytes = 1024 * 1024;

function readLocal(path) {
  const fd = openSync(path,constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    requireInput(stat.isFile() && stat.size <= maxBytes,'Expected a regular file up to 1 MiB.');
    const data = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < data.length) {
      const count = readSync(fd,data,size,data.length-size,null);
      if (!count) break;
      size += count;
    }
    requireInput(size === stat.size,'File size changed during audit.');
    return data.subarray(0,size);
  } finally {
    closeSync(fd);
  }
}

export function auditFiles(paths,options) {
  requireInput(paths.length > 0 && paths.length <= 32,'Usage: node src/audit.js [--details] file.json [more.json ...] (1–32 files)');
  const files = paths.map((path,index)=>{
    try {
      const data = readLocal(path);
      const sha256 = createHash('sha256').update(data).digest('hex');
      const doc = parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
      return {sha256,...auditDocument(doc,options)};
    } catch (error) {
      // Avoid echoing paths, contract contents or operating system diagnostics.
      const reason = error instanceof Invalid ? error.message : 'Cannot read local UTF-8 JSON.';
      throw new Invalid('Input ' + (index+1) + ': ' + reason,{cause:error});
    }
  });
  return {summary:summarize(files),files};
}

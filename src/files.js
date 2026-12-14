import {closeSync, fstatSync, openSync, readSync, constants} from 'node:fs';
import {Invalid, parse, requireInput} from './core/input.js';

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
    requireInput(size === stat.size,'File size changed while reading.');
    return data.subarray(0,size);
  } finally {
    closeSync(fd);
  }
}

// Keep the bytes alongside the parsed value so an audit hashes exactly what was read.
export function readJSON(path) {
  let data, text;
  try {
    data = readLocal(path);
    text = new TextDecoder('utf-8',{fatal:true}).decode(data);
  } catch (error) {
    if (error instanceof Invalid) throw error;
    throw new Invalid('Cannot read local UTF-8 JSON.');
  }
  return {data,doc:parse(text)};
}

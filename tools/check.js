import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {parse} from '../src/core/input.js';

const paths = execFileSync('git',['ls-files','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
const fix = process.argv.includes('--write');
for (const path of paths) {
  if (path.endsWith('.png')) continue;
  const source = readFileSync(path,'utf8');
  const normalized = source.replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,'').trimEnd() + '\n';
  if (source !== normalized) {
    if (fix) writeFileSync(path,normalized);
    else throw Error('Run npm run format for ' + path);
  }
  if (path.endsWith('.json')) parse(source);
  if (/\.c?js$/.test(path)) execFileSync(process.execPath,['--check',path]);
  if (/^(?:src|web)\/.*\.js$/.test(path) && /(?:\.innerHTML\s*=|\beval\s*\()/.test(source)) {
    throw Error('Unsafe rendering or code evaluation in ' + path);
  }
}
console.log('Checked syntax, text formatting, JSON and rendering rules.');

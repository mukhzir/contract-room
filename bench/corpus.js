import {basename,join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {auditFiles} from '../src/audit/files.js';
import sources from './openapi-sources.json' with {type:'json'};
import expected from './openapi-results.json' with {type:'json'};

const entries = sources.flatMap(({repository,revision,files})=>files.map(({path,sha256})=>({
  name:basename(path),sha256,url:'https://raw.githubusercontent.com/' + repository + '/' + revision + '/' + path
})));

const [directory,...extra] = process.argv.slice(2);
try {
  if (!directory || extra.length) throw Error('Usage: node bench/corpus.js --urls | DIRECTORY');
  if (directory === '--urls') {
    for (const {url} of entries) console.log(url);
  } else {
    const report = auditFiles(entries.map(({name})=>join(directory,name)));
    for (const [i,entry] of entries.entries()) {
      if (report.files[i].sha256 !== entry.sha256) throw Error('SHA-256 mismatch for ' + entry.name);
    }
    console.log(JSON.stringify(report,null,2));
    if (!isDeepStrictEqual(report,expected)) throw Error('Audit results changed. Review the differences.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}

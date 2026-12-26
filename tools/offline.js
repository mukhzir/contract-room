import {readFileSync,writeFileSync} from 'node:fs';
const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const names = ['baseline','proposal','consumers','compatible','receipt','receipt-created','orders','orders-regional',
  'delete','delete-204','version','version-changed','version-clients'];
const examples = Object.fromEntries(names.map(name =>
  [name,JSON.parse(read('examples/'+name+'.json'))]));
const main = read('web/index.html');
const view = main.slice(main.indexOf('<div id="status"'),main.indexOf('<div id="history"'));
if (!view.includes('id="detail"')) throw new Error('Missing findings template.');
// Single-file build for file://. Only the explicit first-party modules below
// are included. Browser tests exercise the assembled product without a server.
const sources = ['src/core/input.js','src/core/compare.js','web/findings.js','web/offline.js'];
const program = 'const examples = '+JSON.stringify(examples).replaceAll('<','\\u003c')+';\n' +
  sources.map(file=>read(file).replace(/^import .*;$/gm,'').replace(/^export \{ .*;$/gm,'').replace(/^export /gm,'')).join('\n');
if (/<\/script/i.test(program)) throw new Error('Unexpected closing script.');
const html = read('web/offline.html').replace('/* THEME */',()=>read('web/style.css'))
  .replace('<!-- MARK -->',()=>read('web/mark.svg')).replace('<!-- FINDINGS -->',()=>view)
  .replace('/* PROGRAM */',()=>program);
writeFileSync(process.argv[2] ?? 'Contract-Room.html',html);

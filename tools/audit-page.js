import {readFileSync,writeFileSync} from 'node:fs';

const read = path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
// Bundle only the read-only audit and the compiler. No room, network or disk adapters.
const modules = ['src/core/input.js','src/audit/security.js','src/audit/coverage.js','web/audit.js'];
const sample = JSON.stringify(JSON.parse(read('examples/security.json'))).replaceAll('<','\\u003c');
const source = 'const sample = '+sample+';\n'+modules.map(path=>read(path)
  .replace(/^import \{[^}]+\} from '[^']+';$/gm,'').replace(/^export /gm,'')).join('\n');
if (/<\/script/i.test(source)) throw Error('Unexpected closing script.');
const html = read('web/audit.html').replace('<!-- MARK -->',()=>read('web/mark.svg'))
  .replace('/* THEME */',()=>read('web/audit.css')).replace('/* PROGRAM */',()=>source);
writeFileSync(process.argv[2] ?? 'Contract-Room-Audit.html',html);

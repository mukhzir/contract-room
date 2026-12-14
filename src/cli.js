import {readFileSync, statSync} from 'node:fs';
import {analyze} from './core/compare.js';
import {parse, requireInput} from './core/input.js';

function read(file) {
  requireInput(statSync(file).size <= 1048576, 'File exceeds 1 MiB.');
  return parse(readFileSync(file, 'utf8'));
}

try {
  const args = process.argv.slice(2);
  requireInput([2, 3].includes(args.length), 'Usage: node src/cli.js baseline.json candidate.json [consumers.json]');
  const result = analyze(read(args[0]), read(args[1]), args[2] ? read(args[2]) : []);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = {clear: 0, breaking: 1, unknown: 2}[result.status];
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}

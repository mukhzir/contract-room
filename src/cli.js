import {readJSON} from './files.js';
import {analyze} from './core/compare.js';
import {requireInput} from './core/input.js';

const read = file => readJSON(file).doc;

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

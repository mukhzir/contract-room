import {analyze} from './core/compare.js';
import {isMap,parse,requireInput} from './core/input.js';

// Preserve the exact document that produced the report across the async boundary.
export function prepare({baseline,consumers},text) {
  const body = parse(text);
  requireInput(isMap(body),'Expected a JSON object.');
  const {spec} = body;
  requireInput(isMap(spec?.info) && typeof spec.info.version === 'string','Expected spec with info.version.');
  const report = analyze(baseline,spec,consumers);
  return {json:JSON.stringify(spec),report:JSON.stringify(report)};
}

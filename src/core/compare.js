import {checkStatus, compile, consumersFor, escapePart, pointerParts, requireInput, Unsupported} from './input.js';

const omit = Symbol('missing');

function sample(schema) {
  switch (schema.kind) {
    case 'string': return 'example';
    case 'number': return 1.5;
    case 'integer': return 7;
    case 'boolean': return true;
    case 'array': return [];
    case 'object':
      return Object.fromEntries([...schema.required].map(k => [k, sample(schema.fields.get(k))]));
  }
}

const pointer = parts => parts.map(k => '/' + escapePart(k)).join('');

// Omitting every optional key witnesses every new requirement. Serialize
// names separately so a delimiter in a name cannot inject a second parameter.
function requestLine(operation, query) {
  const pairs = new URLSearchParams();
  for (const [name, required] of query) {
    if (required) pairs.append(name, 'example');
  }
  return pairs.size ? operation + '?' + pairs : operation;
}

// Seek a value allowed by source and forbidden by target. A request travels
// old -> new; the response flows in the opposite direction. Each recursive
// frame lifts a child's witness into a valid instance of its parent.
function subset(source, target, parts, emit) {
  if (source.kind === 'integer' && target.kind === 'number') return;
  if (source.kind !== target.kind) {
    emit(parts, 'type', sample(source), source.kind, target.kind);
    return;
  }
  if (source.kind === 'array') {
    subset(source.items, target.items, [...parts, '0'], (p, rule, v, ...types) =>
      emit(p, rule, [v], ...types));
    return;
  }
  if (source.kind !== 'object') return;
  function at(key, path, rule, value, from, to) {
    const object = sample(source);
    if (value !== omit) Object.defineProperty(object, key, {value, enumerable: true});
    emit(path, rule, object, from, to);
  }
  for (const [key, dest] of target.fields) {
    const path = [...parts, key];
    if (target.required.has(key) && !source.required.has(key)) {
      at(key, path, 'required', omit, source.fields.has(key) ? 'optional' : 'undeclared', 'required');
      continue;
    }
    if (source.fields.has(key)) {
      subset(source.fields.get(key), dest, path, (p, ...args) => at(key, p, ...args));
    } else if (source.open) {
      // An unconstrained property can be null. All typed schemas here forbid null.
      at(key, path, 'constrained', null, 'any', dest.kind);
    }
  }
  if (!target.open) {
    for (const [key, src] of source.fields) {
      if (!target.fields.has(key)) {
        at(key, [...parts, key], 'extra', sample(src), src.kind, 'forbidden');
      }
    }
    if (source.open) {
      let k = 'extra';
      while (source.fields.has(k) || target.fields.has(k)) k += '_';
      at(k, [...parts, k], 'extra', null, 'any', 'forbidden');
    }
  }
}

// Only attribute failures along the reported path. A generated response can
// violate several requirements, and each deserves its own evidence.
function failedChecks(issue, clients) {
  const failed = [];
  if (issue.side !== 'response') return failed;
  for (const c of clients) {
    for (const check of c.checks ?? []) {
      if (issue.operation !== check.operation || checkStatus(check) !== issue.responseStatus ||
        !(check.pointer === issue.pointer || check.pointer.startsWith(issue.pointer + '/'))) continue;
      let current = issue.example;
      for (const key of pointerParts(check.pointer)) {
        if (!current || typeof current !== 'object' || !Object.hasOwn(current,key)) {
          current = undefined;
          break;
        }
        current = current[key];
      }
      const actual = current === undefined ? 'missing' : current === null ? 'null' :
        Array.isArray(current) ? 'array' : Number.isInteger(current) ? 'integer' : typeof current;
      if (actual !== check.type && !(check.type === 'number' && actual === 'integer')) {
        failed.push({client:c.name,pointer:check.pointer,expected:check.type,actual});
      }
    }
  }
  return failed;
}

export function analyze(baseline, candidate, consumers = []) {
  const old = compile(baseline);
  consumersFor(consumers, old);
  const findings = [];
  const report = {operations: old.size, findings, status: 'clear', truncated: false};
  let next;
  try {
    next = compile(candidate);
  } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    return {...report, status: 'unknown', reason: error.message, at: error.at};
  }
  report.candidateOperations = next.size;
  const full = Symbol('report limit');
  let bytes = 0;
  function unspecified(operation, reason) {
    report.reason ??= reason;
    report.at ??= operation;
    if (report.status === 'clear') report.status = 'unknown';
  }
  function add(issue) {
    if (issue.side !== 'response') {
      const query = old.get(issue.operation).query;
      if (query.size || next.get(issue.operation)?.query.size) {
        issue.requestLine = requestLine(issue.operation, query);
      }
    }
    issue.failedChecks = failedChecks(issue,consumers);
    const size = JSON.stringify(issue).length;
    requireInput(size <= 250000, 'Counterexample exceeds the report limit.');
    if (findings.length >= 40 || bytes + size > 500000) {
      report.truncated = true;
      throw full;
    }
    findings.push(issue);
    bytes += size;
    report.status = 'breaking';
  }
  try {
    for (const [operation, before] of old) {
      const after = next.get(operation);
      const users = consumers.filter(c => c.uses.includes(operation)).map(c => c.name);
      const base = {operation, consumers: users};
      if (!after) {
        add({...base, side: 'operation', rule: 'removed', pointer: '', example: before.request ? sample(before.request) : null,
          before: 'available', after: 'removed'});
        continue;
      }
      for (const name of before.query.keys()) {
        if (!after.query.has(name)) {
          unspecified(operation, 'Acceptance of removed query parameter ' + JSON.stringify(name) + ' is unspecified.');
          break;
        }
      }
      for (const [parameter, required] of after.query) {
        if (required && !before.query.get(parameter)) {
          add({...base, side: 'request', rule: 'queryRequired', parameter, pointer: '',
            example: before.request ? sample(before.request) : null,
            before: before.query.has(parameter) ? 'optional' : 'undeclared', after: 'required'});
        }
      }
      if (!!before.request !== !!after.request) {
        // Removing the body contract leaves acceptance unspecified.
        if (!after.request) {
          unspecified(operation, 'Request body acceptance is unspecified.');
        } else {
          add({...base, side: 'request', rule: 'body', pointer: '', example: null, before: 'absent', after: 'required'});
        }
      }
      // A client must accept every proposed (status, body) pair. Dropping
      // one alternative narrows the set. Never compare across status codes.
      for (const [responseStatus,source] of after.responses) {
        const target = before.responses.get(responseStatus);
        const response = {...base,side:'response',responseStatus};
        if (target === undefined) {
          add({...response,rule:'status',pointer:'',example:source === null ? null : sample(source),
            before:[...before.responses.keys()].join(', '),after:[...after.responses.keys()].join(', ')});
          continue;
        }
        if (source === null) continue;
        subset(source,target,[],(path,rule,example,from,to) => {
          add({...response,rule,example,pointer:pointer(path),before:to,after:from});
        });
      }
      if (before.request && after.request) {
        subset(before.request,after.request,[],(path,rule,example,from,to) => {
          add({...base,side:'request',rule,example,pointer:pointer(path),before:from,after:to});
        });
      }
    }
  } catch (error) {
    if (error !== full) throw error;
  }
  return report;
}

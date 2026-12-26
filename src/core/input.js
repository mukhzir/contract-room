export class Invalid extends Error {}
export function requireInput(ok, message) {
  if (!ok) throw new Invalid(message);
}

export const isMap = value =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// JSON.parse keeps only the last duplicate key. Reject ambiguous documents
// before two different parsers can disagree about what a reviewer approved.
export function parse(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Invalid('Expected valid JSON.');
  }
  const objects = [];
  const tokens = /"(?:[^"\\]|\\.)*"\s*:|"(?:[^"\\]|\\.)*"|[{}\[\]]/g;
  let depth = 0;
  for (const [token] of text.matchAll(tokens)) {
    if (token === '{') objects.push(new Set());
    if (token === '}') objects.pop();
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
    requireInput(depth <= 60, 'JSON nesting exceeds 60 levels.');
    if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      requireInput(!keys.has(key), 'Duplicate JSON member.');
      keys.add(key);
    }
  }
  return value;
}

export const escapePart = key => key.replaceAll('~', '~0').replaceAll('/', '~1');
export class Unsupported extends Error {
  constructor(at, message) {
    super(message);
    this.at = at;
  }
}

function supported(ok, at, message) {
  if (!ok) throw new Unsupported(at, message);
}

function keys(value, allowed, at) {
  requireInput(isMap(value), 'Expected an object at ' + (at || '/'));
  for (const key of Object.keys(value)) {
    supported(allowed.includes(key), at + '/' + escapePart(key), 'Unsupported keyword or operation: ' + key);
  }
}

const metadata = ['title', 'description', 'example'];
const primitives = ['string', 'boolean', 'integer', 'number'];
export const responseCodes = Object.freeze(['200','201','204']);
const verbs = ['get', 'put', 'post', 'patch', 'delete'];

// A scalar form value has the same representation for either explode setting.
// Only query is supported, so the name alone identifies a parameter here.
export function queryParameters(scope, at, inherited = new Map()) {
  if (!Object.hasOwn(scope, 'parameters')) return inherited;
  const entries = scope.parameters;
  requireInput(Array.isArray(entries) && entries.length <= 100, 'Expected up to 100 parameters at ' + at);
  const names = new Set();
  const result = new Map(inherited);
  for (const [index, param] of entries.entries()) {
    const where = at + '/parameters/' + index;
    keys(param, ['name','in','description','required','example','schema','style','explode',
      'allowEmptyValue','allowReserved','deprecated'], where);
    supported(param.in === 'query', where + '/in', 'Only query parameters are supported.');
    const {name} = param;
    requireInput(typeof name === 'string' && name.length > 0 && name.length <= 100 &&
      !/[\p{Cc}\p{Cs}]/u.test(name), 'Invalid query parameter name at ' + where);
    requireInput(!names.has(name), 'Duplicate query parameter at ' + where);
    names.add(name);
    for (const flag of ['required','explode','allowEmptyValue','allowReserved','deprecated']) {
      requireInput(!Object.hasOwn(param, flag) || typeof param[flag] === 'boolean',
        'Expected a boolean at ' + where + '/' + flag);
    }
    supported(!Object.hasOwn(param, 'style') || param.style === 'form', where + '/style',
      'Only form-style query parameters are supported.');
    for (const flag of ['allowEmptyValue','allowReserved']) {
      supported(!param[flag], where + '/' + flag, 'Unsupported query option: ' + flag);
    }
    keys(param.schema, ['type', ...metadata], where + '/schema');
    supported(param.schema.type === 'string', where + '/schema/type', 'Expected a plain string query parameter.');
    // An override replaces the whole declaration, including default required=false.
    result.set(name, param.required === true);
  }
  requireInput(result.size <= 100, 'Too many inherited query parameters at ' + at);
  return result;
}

// Compile only the supported wire contract. Bound expansion as well as input
// size: a tiny DAG of local references can otherwise expand exponentially.
export function compile(doc) {
  keys(doc, ['openapi', 'info', 'paths', 'components'], '');
  supported(typeof doc.openapi === 'string' && /^3\.0\.\d+$/.test(doc.openapi), '/openapi', 'Expected OpenAPI 3.0.x.');
  requireInput(isMap(doc.info) && typeof doc.info.title === 'string' &&
    typeof doc.info.version === 'string', 'Missing API title or version.');
  if (Object.hasOwn(doc, 'components')) {
    keys(doc.components, ['schemas'], '/components');
    requireInput(isMap(doc.components.schemas), 'Expected components.schemas.');
  }
  requireInput(isMap(doc.paths) && Object.keys(doc.paths).length, 'Expected at least one path.');
  let budget = 5000;
  function schema(s, at, stack = [], depth = 0) {
    requireInput(--budget >= 0 && depth <= 16, 'Schema expansion limit exceeded.');
    requireInput(isMap(s), 'Expected schema at ' + at);
    if (Object.hasOwn(s, '$ref')) {
      keys(s, ['$ref'], at);
      const match = typeof s.$ref === 'string' && /^#\/components\/schemas\/([\w.-]+)$/.exec(s.$ref);
      supported(match, at, 'Only local component schema references are supported.');
      const name = match[1];
      supported(!stack.includes(name), at, 'Recursive schema reference.');
      const all = doc.components?.schemas ?? {};
      requireInput(Object.hasOwn(all, name), 'Missing schema ' + name);
      return schema(all[name], s.$ref.slice(1), [...stack, name], depth + 1);
    }
    const kind = s.type;
    if (primitives.includes(kind)) {
      keys(s, ['type', ...metadata], at);
      return {kind};
    }
    if (kind === 'array') {
      keys(s, ['type', 'items', ...metadata], at);
      return {kind, items: schema(s.items, at + '/items', stack, depth + 1)};
    }
    supported(kind === 'object', at, 'Unsupported or missing schema type.');
    keys(s, ['type', 'properties', 'additionalProperties', 'required', ...metadata], at);
    const properties = Object.hasOwn(s, 'properties') ? s.properties : {};
    requireInput(isMap(properties), 'Invalid properties at ' + at);
    const fields = new Map();
    for (const [name, sub] of Object.entries(properties)) {
      requireInput(name.length > 0 && name.length <= 100, 'Invalid field name.');
      fields.set(name, schema(sub, at + '/properties/' + escapePart(name), stack, depth + 1));
    }
    const required = Object.hasOwn(s, 'required') ? s.required : [];
    requireInput(Array.isArray(required) && new Set(required).size === required.length &&
      required.every(k => fields.has(k)), 'Invalid required fields at ' + at);
    const open = Object.hasOwn(s, 'additionalProperties') ? s.additionalProperties : true;
    supported(typeof open === 'boolean', at, 'Schema-valued additionalProperties is unsupported.');
    return {kind, fields, required: new Set(required), open};
  }

  function jsonBody(body, at, input) {
    keys(body, input ? ['description', 'required', 'content'] : ['description', 'content'], at);
    if (input) supported(body.required === true, at, 'Only required request bodies are supported.');
    keys(body.content, ['application/json'], at + '/content');
    const media = body.content['application/json'];
    keys(media, ['schema', 'example'], at + '/content/application~1json');
    return schema(media.schema, at + '/content/application~1json/schema');
  }

  const operations = new Map();
  for (const [path, entry] of Object.entries(doc.paths)) {
    const at = '/paths/' + escapePart(path);
    supported(/^\/[a-zA-Z0-9._/-]*$/.test(path) && path.length <= 160, at, 'Expected a literal API path.');
    keys(entry, [...verbs, 'parameters'], at);
    const inherited = queryParameters(entry, at);
    for (const [verb, op] of Object.entries(entry)) {
      if (verb === 'parameters') continue;
      const where = at + '/' + verb;
      keys(op, ['summary', 'description', 'operationId', 'requestBody', 'responses', 'tags', 'parameters'], where);
      const query = queryParameters(op, where, inherited);
      keys(op.responses, responseCodes, where + '/responses');
      const responses = new Map();
      for (const [code,body] of Object.entries(op.responses)) {
        const location = where + '/responses/' + code;
        if (code === '204') {
          keys(body, ['description'], location);
          requireInput(typeof body.description === 'string', 'Expected a description at ' + location);
          // A declared response without a body is distinct from an absent status.
          responses.set(204, null);
        } else {
          responses.set(Number(code),jsonBody(body,location,false));
        }
      }
      requireInput(responses.size > 0,'Expected at least one response at ' + where);
      const request = Object.hasOwn(op, 'requestBody') ? jsonBody(op.requestBody, where + '/requestBody', true) : null;
      operations.set(verb.toUpperCase() + ' ' + path, {request, responses, query});
    }
  }
  requireInput(operations.size > 0 && operations.size <= 1000, 'Expected 1 to 1000 operations.');
  return operations;
}

// Checks written before status selection always described a 200 response.
export const checkStatus = check => Object.hasOwn(check,'responseStatus') ? check.responseStatus : 200;

export function consumersFor(consumers, baseline) {
  requireInput(Array.isArray(consumers) && consumers.length <= 100, 'Expected up to 100 consumer declarations.');
  const names = new Set();
  for (const c of consumers) {
    requireInput(isMap(c) && typeof c.name === 'string' && c.name.trim() && c.name.length <= 64 &&
      !names.has(c.name) && Array.isArray(c.uses) && c.uses.length > 0 && c.uses.length <= 100 &&
      c.uses.every(op => baseline.has(op)), 'Each consumer needs a unique name and valid baseline operations.');
    if (Object.hasOwn(c, 'checks')) {
      requireInput(Array.isArray(c.checks) && c.checks.length <= 20, 'Expected up to 20 checks per client.');
      for (const check of c.checks) {
        requireInput(isMap(check) && c.uses.includes(check.operation) &&
          typeof check.pointer === 'string' && check.pointer.startsWith('/') &&
          check.pointer.length <= 512 && !/~(?![01])/.test(check.pointer),
          'Each response check needs a declared operation and JSON pointer.');
        let schema = baseline.get(check.operation).responses.get(checkStatus(check));
        requireInput(schema !== undefined,'Client check must select a declared baseline response status.');
        requireInput(schema !== null,'HTTP 204 has no body to check.');
        for (const part of pointerParts(check.pointer)) {
          requireInput(schema.kind === 'object' && schema.required.has(part),
            'Client checks must follow required baseline response fields.');
          schema = schema.fields.get(part);
        }
        requireInput(primitives.includes(check.type) && schema.kind === check.type,
          'Client check must match the baseline primitive type.');
      }
    }
    names.add(c.name);
  }
  return consumers;
}

export const pointerParts = value => value.slice(1).split('/').map(part =>
  part.replaceAll('~1', '/').replaceAll('~0', '~'));

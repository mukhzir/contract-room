import {compile, errorCode, escapePart, Invalid, isMap, queryParameters, requireInput,
  successCodes, supportsDefault, Unsupported} from '../core/input.js';
import {securityInventory,summarizeSecurity} from './security.js';

const methods = ['get','put','post','patch','delete','head','options','trace'];
const standard = ['summary','description','operationId','tags','responses','requestBody','parameters'];
const schemaFields = ['title','description','example','type','items','properties','required','additionalProperties'];

// Only the production compiler decides acceptance. The inventory below can
// explain several overlapping obstacles even when compilation stops at one.
function accepts(document) {
  try {
    compile(document);
    return true;
  } catch (error) {
    if (error instanceof Invalid || error instanceof Unsupported) return false;
    throw error;
  }
}

function features(object, allowed, found) {
  for (const key of Object.keys(object)) {
    if (allowed.includes(key)) continue;
    if (key === 'parameters') found.add('parameters');
    else if (key === 'security' || key === 'securitySchemes') found.add('security');
    else if (key === 'servers') found.add('servers');
    else if (key === '$ref') found.add('nonSchemaReference');
    else if (key.startsWith('x-')) found.add('extension');
    else found.add('otherKeyword');
  }
}

// Follow only named, local schema references. Ignore examples, unused components
// and unrelated response statuses. Bound the walk separately from compilation.
function inspectBodies(operation, schemas, found) {
  const active = new Set();
  const seen = new Set();
  let remaining = 5000;

  function visit(node,depth,context) {
    if (--remaining < 0 || depth > 16) return found.add('inspectionLimit');
    if (!isMap(node)) return found.add('missingOrInvalidSchema');
    if (Object.hasOwn(node,'$ref')) {
      if (Object.keys(node).length > 1) found.add('referenceSiblings');
      const ref = node.$ref;
      const match = typeof ref === 'string' && /^#\/components\/schemas\/([\w.-]+)$/.exec(ref);
      if (!match) return found.add('unsupportedReference');
      const name = match[1];
      if (!Object.hasOwn(schemas,name)) return found.add('missingReference');
      if (active.has(name)) return found.add('recursiveReference');
      // A reference can be legal at one use site and unsupported at another.
      const site = (context.request ? 'request:' : context.required ? 'required:' : 'response:') + name;
      if (seen.has(site)) return;
      seen.add(site);
      active.add(name);
      visit(schemas[name],depth+1,context);
      active.delete(name);
      return;
    }
    for (const key of Object.keys(node)) {
      if (schemaFields.includes(key)) continue;
      if (key === 'default' && supportsDefault(node,context)) continue;
      if (['enum','nullable','format','default','pattern'].includes(key)) found.add('schema.' + key);
      else if (['allOf','anyOf','oneOf','not'].includes(key)) found.add('schema.composition');
      else if (key.startsWith('x-')) found.add('extension');
      else found.add('schema.otherKeyword');
    }
    if (!['object','array','integer','number','string','boolean'].includes(node.type)) found.add('schema.type');
    if (Object.hasOwn(node,'additionalProperties') && typeof node.additionalProperties !== 'boolean') {
      found.add('schema.typedMap');
    }
    const {request} = context;
    if (node.type === 'array') visit(node.items,depth+1,{request});
    if (isMap(node.properties)) {
      const required = new Set(Array.isArray(node.required) ? node.required : []);
      for (const [name,property] of Object.entries(node.properties)) {
        if (remaining < 0) break;
        visit(property,depth+1,{request,required:required.has(name)});
      }
    }
  }

  function body(value,request) {
    if (!isMap(value)) return found.add('missingOrInvalidBody');
    features(value,request ? ['description','content','required'] : ['description','content'],found);
    if (Object.hasOwn(value,'$ref')) return;
    if (request && value.required !== true) found.add('optionalRequest');
    const content = value.content;
    if (isMap(content) && Object.keys(content).some(key=>key !== 'application/json')) found.add('otherMedia');
    const json = content?.['application/json'];
    if (!isMap(json)) return found.add('missingJson');
    features(json,['schema','example'],found);
    visit(json.schema,0,{request});
  }

  if (Object.hasOwn(operation,'requestBody')) body(operation.requestBody,true);
  const responses = operation.responses;
  if (!isMap(responses)) return found.add('missingOrInvalidResponses');
  let hasSuccess = false;
  for (const status of Object.keys(responses)) {
    const error = errorCode(status);
    if (successCodes.includes(status) || error) {
      if (!error) hasSuccess = true;
      const value = responses[status];
      if (status === '204' || error) {
        if (!isMap(value)) {
          found.add('missingOrInvalidBody');
          continue;
        }
        features(value,['description','headers','content'],found);
        if (Object.hasOwn(value,'headers')) found.add('response.headers');
        if (Object.hasOwn(value,'content')) found.add(error ? 'response.errorContent' : 'response.contentOn204');
        if (typeof value.description !== 'string' && !Object.hasOwn(value,'$ref')) found.add('response.description');
      } else {
        body(value,false);
      }
      continue;
    }
    if (status.startsWith('x-')) {
      found.add('extension');
      continue;
    }
    found.add('unsupportedResponseStatus');
    if (status === 'default') found.add('response.default');
    else if (/^2(\d\d|XX)$/.test(status)) found.add('response.otherSuccess');
    else if (/^[45](\d\d|XX)$/.test(status)) found.add('response.errorStatus');
  }
  if (!hasSuccess) found.add('missingSupportedStatus');
}

function ranked(counts) {
  return Object.fromEntries(Object.entries(counts).sort(([a,x],[b,y])=>y-x || (a < b ? -1 : 1)));
}

function increment(counts,key,by=1) {
  counts[key] = (counts[key] ?? 0) + by;
}

export function auditDocument(doc,{details=false}={}) {
  requireInput(isMap(doc) && typeof doc.openapi === 'string' && /^3\.0\.\d+$/.test(doc.openapi),
    'Expected OpenAPI 3.0.x JSON.');
  requireInput(isMap(doc.info) && typeof doc.info.title === 'string' && typeof doc.info.version === 'string' &&
    isMap(doc.paths),'Expected info.title, info.version and paths.');
  const {openapi,info,components={}} = doc;
  requireInput(isMap(components) && (!Object.hasOwn(components,'schemas') || isMap(components.schemas)),
    'Invalid components.');
  const schemas = components.schemas ?? {};
  const security = securityInventory(doc,details);
  const global = new Set();
  features(doc,['openapi','info','components','paths'],global);
  features(components,['schemas'],global);
  const blockers = {}, responseStatuses = {};
  const locations = [];
  let operations = 0, supportedInIsolation = 0;
  for (const [path,item] of Object.entries(doc.paths)) {
    if (path.startsWith('x-')) {
      global.add('extension');
      continue;
    }
    requireInput(path.startsWith('/') && isMap(item),'Invalid path item.');
    const shared = Object.fromEntries(Object.entries(item).filter(([key])=>!methods.includes(key)));
    const verbs = methods.filter(method=>Object.hasOwn(item,method));
    if (!verbs.length && Object.keys(shared).length) global.add('pathWithoutOperations');
    for (const method of verbs) {
      requireInput(++operations <= 1000,'Expected up to 1,000 operations.');
      const op = item[method];
      requireInput(isMap(op),'Invalid operation.');
      security.observe(op,path,method);
      if (isMap(op.responses)) {
        for (const code of Object.keys(op.responses)) {
          if (/^(?:[1-5](?:\d\d|XX)|default)$/.test(code)) increment(responseStatuses,code);
        }
      }
      // Keep every path-level constraint, including inherited parameters.
      const isolated = {openapi,info,components:{schemas},paths:{[path]:{...shared,[method]:op}}};
      if (accepts(isolated)) {
        supportedInIsolation++;
        continue;
      }
      const found = new Set();
      if (!/^\/[a-zA-Z0-9._/-]*$/.test(path) || path.length > 160) found.add('nonliteralPath');
      if (['head','options','trace'].includes(method)) found.add('method');
      features(shared,['parameters'],found);
      features(op,standard,found);
      try {
        queryParameters(op,method,queryParameters(shared,path));
      } catch (error) {
        if (!(error instanceof Invalid || error instanceof Unsupported)) throw error;
        found.add('parameters');
      }
      inspectBodies(op,schemas,found);
      if (!found.size) found.add('otherCompilerRejection');
      for (const key of found) increment(blockers,key);
      if (details) locations.push({pointer:'/paths/' + escapePart(path) + '/' + method,blockers:[...found].sort()});
    }
  }
  requireInput(operations > 0,'No explicit operations.');
  return {compiles:accepts(doc),operations,supportedInIsolation,
    responseStatuses:ranked(responseStatuses),documentFeatures:[...global].sort(),
    operationBlockers:ranked(blockers),...security.report(),...(details ? {locations} : {})};
}

export function summarize(files) {
  const documentFeatures = {}, operationBlockers = {}, responseStatuses = {};
  let operations = 0, supportedInIsolation = 0, compiledDocuments = 0;
  for (const file of files) {
    if (file.compiles) compiledDocuments++;
    operations += file.operations;
    supportedInIsolation += file.supportedInIsolation;
    for (const [code,count] of Object.entries(file.responseStatuses)) increment(responseStatuses,code,count);
    for (const key of file.documentFeatures) increment(documentFeatures,key);
    for (const [key,count] of Object.entries(file.operationBlockers)) increment(operationBlockers,key,count);
  }
  return {documents:files.length,compiledDocuments,operations,supportedInIsolation,
    responseStatuses:ranked(responseStatuses),documentFeatures:ranked(documentFeatures),
    operationBlockers:ranked(operationBlockers),security:summarizeSecurity(files)};
}

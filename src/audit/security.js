import {escapePart,isMap} from '../core/input.js';

const nonempty = value => typeof value === 'string' && value.trim().length > 0;

// Check only the shape needed to interpret a requirement. Never follow a
// reference or inspect endpoints, credentials or the contents of OAuth flows.
function schemeKind(name,value) {
  if (!/^[a-zA-Z0-9._-]+$/.test(name) || !isMap(value)) return 'invalid';
  if (Object.hasOwn(value,'$ref')) return nonempty(value.$ref) ? 'unresolved' : 'invalid';
  switch (value.type) {
    case 'apiKey':
      return nonempty(value.name) && ['header','query','cookie'].includes(value.in) ? 'plain' : 'invalid';
    case 'http': return nonempty(value.scheme) ? 'plain' : 'invalid';
    case 'oauth2': return isMap(value.flows) ? 'scoped' : 'invalid';
    case 'openIdConnect': return nonempty(value.openIdConnectUrl) ? 'scoped' : 'invalid';
    default: return 'invalid';
  }
}

function count(group,key,n=1) {
  group[key] = (group[key] ?? 0) + n;
}

function counters() {
  return {schemes:{},root:{},sources:{},effective:{},problems:{}};
}

// The compiler deliberately rejects security requirements. These diagnostics
// describe the submitted document only, including operations that pass isolation.
export function securityInventory(doc,details) {
  const result = counters();
  const definitions = new Map();
  const referenced = new Set();
  const selected = new Set();
  const locations = [];
  const schemes = doc.components?.securitySchemes;
  if (schemes !== undefined && !isMap(schemes)) count(result.problems,'malformedDefinitions');
  if (isMap(schemes)) {
    for (const [name,scheme] of Object.entries(schemes)) {
      const kind = schemeKind(name,scheme);
      definitions.set(name,kind);
      if (kind === 'invalid' || kind === 'unresolved') count(result.schemes,kind);
    }
  }

  function declaration(value) {
    const names = new Set();
    const problems = new Set();
    let anonymous = false;
    if (!Array.isArray(value)) problems.add('malformedRequirement');
    for (const choice of Array.isArray(value) ? value : []) {
      if (!isMap(choice)) {
        problems.add('malformedRequirement');
        continue;
      }
      const entries = Object.entries(choice);
      if (!entries.length) anonymous = true;
      for (const [name,scopes] of entries) {
        const kind = definitions.get(name);
        if (!kind) problems.add('missingScheme');
        else {
          referenced.add(name);
          names.add(name);
          if (kind === 'invalid') problems.add('invalidScheme');
          if (kind === 'unresolved') problems.add('unresolvedScheme');
        }
        if (!Array.isArray(scopes) || !scopes.every(scope=>typeof scope === 'string') ||
          (kind === 'plain' && scopes.length)) problems.add('invalidScopes');
      }
    }
    // A bad alternative makes the whole declaration uncertain. Count a
    // problem once at its source even if many operations inherit it.
    for (const problem of problems) count(result.problems,problem);
    let state = 'unknown';
    if (!problems.size) {
      if (!value.length) state = 'empty';
      else if (!anonymous) state = 'required';
      else state = names.size ? 'optional' : 'anonymous';
    }
    return {state,names,problems:[...problems].sort()};
  }

  const root = Object.hasOwn(doc,'security') ? declaration(doc.security) : null;
  count(result.root,root?.state ?? 'absent');

  function select(requirement) {
    if (requirement.state !== 'unknown') {
      for (const name of requirement.names) selected.add(name);
    }
  }

  function observe(op,path,method) {
    const local = Object.hasOwn(op,'security');
    const source = local ? (root ? 'override' : 'local') : (root ? 'inherited' : 'absent');
    const requirement = local ? declaration(op.security) : root;
    const effective = requirement?.state ?? 'absent';
    count(result.sources,source);
    count(result.effective,effective);
    if (local) select(requirement);
    if (details) {
      locations.push({pointer:'/paths/'+escapePart(path)+'/'+method,source,effective,
        ...(requirement?.problems.length ? {problems:requirement.problems} : {})});
    }
  }

  function report() {
    // Scan the root's names at most once, never once per inheriting operation.
    if (result.sources.inherited) select(root);
    Object.assign(result.schemes,{defined:definitions.size,unreferenced:definitions.size-referenced.size,
      selected:selected.size});
    return {security:result,...(details ? {securityLocations:locations} : {})};
  }
  return {observe,report};
}

export function summarizeSecurity(files) {
  const result = counters();
  for (const file of files) {
    for (const group of Object.keys(result)) {
      for (const [key,n] of Object.entries(file.security[group])) count(result[group],key,n);
    }
  }
  return result;
}

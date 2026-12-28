// The builder supplies the sample and the same parser and auditor as the CLI.
const byId = id=>document.getElementById(id);
const states = {
  required:['Required','Every declared alternative names a scheme.'],
  optional:['Optional','The declaration offers both anonymous access and named schemes.'],
  empty:['Cleared','An explicit empty list removes any default requirement.'],
  anonymous:['Anonymous','The declaration contains only anonymous alternatives.'],
  absent:['Unspecified','The contract supplies no requirement here. Actual access is unknown.'],
  unknown:['Unknown','The declaration could not be interpreted safely.']
};
const sources = {
  inherited:['Inherited','This operation follows the document default.'],
  override:['Override','This operation replaces the document default.'],
  local:['Local only','This operation supplies its own rule without a document default.'],
  absent:['No declaration','Neither the operation nor the document declares a rule.']
};
const diagnostic = {
  malformedDefinitions:'invalid scheme collection',malformedRequirement:'invalid requirement',
  invalidScopes:'invalid scope list',missingScheme:'missing scheme',invalidScheme:'invalid scheme',
  unresolvedScheme:'unresolved reference'
};
let summary,rows,exampleMode,revision = 0;
function element(tag,text,cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function renderRows() {
  const list = byId('rows');
  const filter = byId('filter').value;
  list.replaceChildren();
  for (const [index,item] of rows.entries()) {
    const {pointer,source,effective,problems} = item;
    if (filter !== 'all' && filter !== source) continue;
    const [encoded,method] = pointer.slice('/paths/'.length).split('/');
    const path = encoded.replaceAll('~1','/').replaceAll('~0','~');
    const visible = exampleMode || byId('reveal').checked;
    const label = visible ? (path.length > 180 ? path.slice(0,180)+'…' : path) : 'Operation '+(index+1);
    const row = element('details');
    const title = element('summary');
    const route = element('span','','route');
    const verb = method.toUpperCase();
    route.append(element('span',verb,'method '+verb),element('code',label));
    title.append(route,element('span',sources[source][0],'source'),element('span',states[effective][0],'badge '+effective));
    const why = sources[source][1]+' '+states[effective][1]+(problems ? ' Check '+problems.map(key=>diagnostic[key]).join(', ')+'.' : '');
    row.append(title,element('p',why));
    list.append(row);
  }
  if (!list.childElementCount) list.append(element('p','No operations match this source.'));
}

function render(doc,example) {
  const {securityLocations,locations,...report} = auditDocument(doc,{details:true});
  summary = report;
  rows = securityLocations;
  exampleMode = example;
  const {security,operations,compiles,supportedInIsolation} = report;
  byId('title').textContent = example ? 'Schedule API' : 'Local contract';
  byId('subtitle').textContent = (example ? 'Interactive example' : 'Local file')+' · OpenAPI '+doc.openapi;
  byId('reset').textContent = example ? 'Reset example' : 'Load example';
  byId('experiment').hidden = !example;
  byId('localRoot').hidden = example;
  const state = Object.keys(security.root)[0];
  byId('localRoot').textContent = 'Default requirement · '+states[state][0];
  byId('defined').textContent = security.schemes.defined;
  byId('selected').textContent = security.schemes.selected;
  byId('unused').textContent = security.schemes.unreferenced;
  byId('paths').hidden = example;
  byId('reveal').checked = false;
  byId('filter').value = 'all';
  byId('total').textContent = operations;
  byId('bar').replaceChildren();
  byId('legend').replaceChildren();
  for (const [key,[name]] of Object.entries(states)) {
    const n = security.effective[key];
    if (!n) continue;
    const part = element('div','',key);
    part.style.flex = String(n);
    byId('bar').append(part);
    byId('legend').append(element('span',n+' '+name.toLowerCase(),key));
  }
  byId('verdict').classList.toggle('ok',compiles);
  byId('verdict').textContent = compiles ? 'Supported contract' : 'Unsupported contract';
  const securityBlocked = report.documentFeatures.includes('security') || report.operationBlockers.security;
  byId('explanation').textContent = 'Operations supported in isolation · '+supportedInIsolation+' of '+operations+'. '+
    (compiles ? 'The complete document fits the comparison rules.' :
      securityBlocked ? 'Security declarations block full comparison.' : 'See the summary for unsupported features.');
  const problems = Object.keys(security.problems).map(key=>diagnostic[key]);
  if (security.schemes.invalid && !security.problems.invalidScheme) problems.push('invalid scheme');
  if (security.schemes.unresolved && !security.problems.unresolvedScheme) problems.push('unresolved reference');
  byId('notes').textContent = problems.length ? 'Review these diagnostics · '+problems.join(', ') :
    'Select an operation to see how its rule was determined.';
  byId('error').hidden = true;
  renderRows();
}

function loadExample() {
  revision++;
  const doc = structuredClone(sample);
  const state = byId('root').value;
  if (state === 'optional') doc.security.push({});
  if (state === 'absent') delete doc.security;
  render(doc,true);
}
byId('filter').onchange = renderRows;
byId('reveal').onchange = renderRows;
byId('root').onchange = loadExample;
byId('reset').onclick = ()=>{byId('root').value = 'required'; loadExample();};
byId('open').onclick = ()=>byId('file').click();
byId('file').onchange = async event=>{
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const requested = ++revision;
  try {
    requireInput(file.size <= 1048576,'Document exceeds 1 MiB.');
    const bytes = await file.arrayBuffer();
    if (revision !== requested) return;
    const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    render(parse(text),false);
  } catch (error) {
    if (revision !== requested) return;
    const message = error instanceof Invalid ? error.message : 'Could not read a UTF-8 JSON document.';
    byId('error').textContent = message+' The previous report is still shown.';
    byId('error').hidden = false;
  }
};
byId('download').onclick = ()=>{
  // Always export the path-free report, even if paths are visible in this tab.
  const link = element('a');
  link.download = 'contract-audit.json';
  link.href = URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)+'\n'],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
loadExample();

const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const pretty = value => JSON.stringify(value,null,2);
const node = (tag,cls,text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};
let state, selected = 0, filter = 'all';
const ruleName = issue => ({
  required:issue.side === 'response' ? 'Required field lost' : 'New required field',
  type:'Type changed', extra:'Unexpected field', constrained:'Value restricted',
  removed:'Operation removed', body:'Body required', status:'New status code',
  queryRequired:'Required query parameter'
})[issue.rule];

// Stored reports from the original 200-only compiler have no status field.
const responseCode = finding => finding.responseStatus ?? 200;

function describe(f) {
  if (f.rule === 'status' && f.responseStatus >= 400) {
    return 'The proposal adds HTTP ' + f.responseStatus +
      '. A client may need a new error handler. The contract gives no response body schema.';
  }
  if (f.rule === 'status' && f.responseStatus === 204) {
    return 'HTTP 204 has no response body. A client that always parses JSON after success can fail here.';
  }
  if (f.rule === 'queryRequired') return 'The existing request can omit this query parameter. The proposal requires it.';
  if (f.rule === 'status') return 'The proposal can return HTTP ' + f.responseStatus +
    '. A client that handles only the baseline status can reject this response even if the JSON matches.';
  if (f.rule === 'removed') return 'This operation exists in the baseline and is missing from the proposal.';
  if (f.rule === 'body') return 'An existing client can send a request without a body. The proposal requires one.';
  if (f.rule === 'required') return f.side === 'response'
    ? 'The new response can omit a field that existing clients expect to receive.'
    : 'Existing clients can omit this field. The proposed request schema would reject them.';
  if (f.rule === 'extra') return 'The receiving schema forbids this property. The sender can include it.';
  if (f.rule === 'constrained') return 'The sender permits any JSON value here, including null. The receiver requires a specific type.';
  return f.side === 'response'
    ? 'The baseline requires a value of type ' + f.before + '. The proposal allows ' + f.after + '.'
    : 'The baseline allows ' + f.before + '. The proposed API expects ' + f.after + '.';
}

function endpoint(operation) {
  const [method,path] = operation.split(' ');
  const line = node('div','endpoint');
  line.append(node('span','method ' + method,method),node('code','',path));
  return line;
}

function renderStatus() {
  const {report} = state.current;
  const total = report.findings.length;
  const affected = new Set(report.findings.flatMap(f => f.consumers)).size;
  const label = report.status === 'clear' ? 'No breaks detected' :
    report.status === 'unknown' ? 'Unverified contract' :
    total + (report.truncated ? '+' : '') + ' breaking change' + (total === 1 ? '' : 's');
  const status = $('#status');
  const text = report.status === 'clear' ? 'Within the supported contract' :
    report.status === 'unknown' ? 'Approval blocked' :
    !state.consumers.length ? 'No registered clients' :
    !affected ? 'No registered clients use flagged operations' :
    affected === 1 ? '1 client uses a flagged operation' :
    affected + ' of ' + state.consumers.length + ' clients use flagged operations';
  status.replaceChildren(node('strong',report.status,label),node('span','',text),
    node('span','opcount',report.operations + ' baseline operation' + (report.operations === 1 ? '' : 's')));
}

function renderDetail(f,index,length) {
  const detail = $('#detail');
  const top = node('div','row');
  const paging = node('div','paging');
  const controls = [-1,1].map(step => {
    const b = node('button','arrow',step < 0 ? '‹' : '›');
    b.setAttribute('aria-label',step < 0 ? 'Previous finding' : 'Next finding');
    b.disabled = index + step < 0 || index + step >= length;
    b.onclick = () => {
      selected += step;
      renderFindings();
      const arrows = detail.querySelectorAll('.arrow');
      const same = arrows[step < 0 ? 0 : 1];
      (same.disabled ? detail.querySelector('.arrow:enabled') : same).focus();
    };
    return b;
  });
  paging.append(node('span','',(index+1) + ' of ' + length),...controls);
  top.append(endpoint(f.operation),paging);
  const heading = f.rule === 'queryRequired' ? 'Query ' + JSON.stringify(f.parameter) :
    f.rule === 'status' ? 'HTTP ' + f.responseStatus :
    f.pointer || (f.side === 'operation' ? 'Operation' : 'Body');
  const path = node('h2','field',heading);
  const change = node('div','change');
  for (const [label,value] of [['Baseline',f.before],['Proposal',f.after]]) {
    const box = node('div','value');
    box.append(node('span','eyebrow',label), node('code','',value));
    change.append(box);
  }
  change.insertBefore(node('span','to','→'),change.lastChild);
  const example = node('section','example');
  const bar = node('div','row');
  bar.append(node('h3','',f.side === 'response' ? 'Proposed HTTP ' + responseCode(f) + ' response' : 'Existing request'));
  const body = f.example !== null ? pretty(f.example) :
    f.responseStatus >= 400 ? '(no body documented)' : '(no body)';
  if (f.example !== null) {
    const copy = node('button','copy','Copy JSON');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(body);
        copy.textContent = 'Copied';
      } catch { copy.textContent = 'Select text to copy'; }
      setTimeout(() => {copy.textContent = 'Copy JSON';},1800);
    };
    bar.append(copy);
  }
  const pre = node('pre','code');
  const last = f.pointer.split('/').pop().replaceAll('~1','/').replaceAll('~0','~');
  for (const [i,line] of body.split('\n').entries()) {
    const row = node('div',last && line.trimStart().startsWith(JSON.stringify(last)+':') ? 'highlight' : '');
    const num = node('span','line',i+1);
    num.setAttribute('aria-hidden','true');
    row.append(num);
    const pos = line.indexOf(': ');
    if (pos !== -1) row.append(node('span','property',line.slice(0,pos+1)),document.createTextNode(line.slice(pos+1)));
    else row.append(document.createTextNode(line));
    pre.append(row);
  }
  example.append(bar);
  if (f.requestLine) example.append(node('pre','request-line',f.requestLine));
  example.append(pre);
  const clients = node('section','clients');
  clients.append(node('h3','','Clients using this route'));
  for (const name of f.consumers) {
    const entry = node('div','client');
    const initials = name.split(/\s+/).slice(0,2).map(p => p[0]).join('').toUpperCase();
    const info = node('div');
    info.append(node('span','',name));
    const failures = f.failedChecks.filter(check => check.client === name);
    for (const check of failures) {
      const reason = check.actual === 'missing' ? 'field missing' : 'got ' + check.actual;
      info.append(node('small','failed','Expected ' + check.expected + ', ' + reason));
    }
    entry.append(node('span','avatar',initials),info);
    clients.append(entry);
  }
  if (!f.consumers.length) clients.append(node('p','','No registered clients.'));
  clients.append(node('p','',f.failedChecks.length
    ? 'Failed checks use the example shown. Other clients share the route.'
    : 'Route usage alone does not prove a client will fail.'));
  const evidence = node('div','evidence');
  evidence.append(example,clients);
  detail.replaceChildren(top,path,node('p','description',describe(f)),change,evidence);
}

// The list scrolls horizontally on phones and vertically on desktop.
// Move only the list, keeping the detail controls in place.
function revealSelected(list) {
  const card = list.children[selected].getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  list.scrollBy(
    Math.min(0,card.left-bounds.left) || Math.max(0,card.right-bounds.left-list.clientWidth),
    Math.min(0,card.top-bounds.top) || Math.max(0,card.bottom-bounds.top-list.clientHeight)
  );
}

function renderFindings() {
  const report = state.current.report;
  const items = report.findings.filter(f => filter === 'all' || f.side === filter);
  for (const el of all('[data-filter]')) el.setAttribute('aria-pressed',String(el.dataset.filter === filter));
  $('#count').textContent = String(items.length) + (report.truncated ? '+' : '');
  $('#findings').replaceChildren();
  items.forEach((f,i) => {
    const b = node('button','finding');
    b.setAttribute('aria-pressed',String(selected === i));
    const row = node('div','finding-label');
    const side = f.side === 'response' ? 'Response ' + responseCode(f) : f.side;
    row.append(node('span','',ruleName(f)),node('small','',side));
    const label = f.rule === 'queryRequired' ? JSON.stringify(f.parameter) :
      f.rule === 'status' ? 'HTTP ' + f.responseStatus : f.pointer || f.operation;
    b.append(row,node('code','',label),node('span','route',f.operation));
    b.onclick = () => {
      selected = i;
      renderFindings();
      $('#findings').children[i].focus({preventScroll:true});
    };
    $('#findings').append(b);
  });
  if (report.reason) $('#findings').append(node('p','warning',report.reason + ' ' + report.at));
  if (report.truncated) $('#findings').append(node('p','warning','Report capped. Fix listed issues and compare again.'));
  if (items.length) {
    renderDetail(items[selected],selected,items.length);
    revealSelected($('#findings'));
    return;
  }
  const empty = node('div','empty');
  const clear = report.status === 'clear';
  empty.append(node('h2','',clear ? 'No breaking changes detected' : report.reason ? 'Manual review required' : 'No matching findings'),
    node('p','',report.reason || (clear ? 'The proposal passed the supported checks against the baseline. Review the documents before approval.' : 'Select another filter to see the other findings.')));
  $('#detail').replaceChildren(empty);
}

for (const button of all('[data-filter]')) button.onclick = () => {
  filter = button.dataset.filter;
  selected = 0;
  renderFindings();
};

export function findings(data) {
  state = data;
  filter = 'all';
  selected = 0;
  renderStatus();
  renderFindings();
}
export { $, all, pretty, node };

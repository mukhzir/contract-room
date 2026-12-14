import { $, all, pretty, node, findings } from './findings.js';
import {reconcile,sameRoom} from './recovery.js';

let key = '', role, state, etag, draft, pending = false;
const labels = {submitted:'In review',approved:'Approved',changes_requested:'Changes requested'};

async function api(path, {method='GET',body,check,expected} = {}) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (check) headers['If-None-Match'] = check;
  if (body) {
    headers['Content-Type'] = 'application/json';
    headers['If-Match'] = expected;
  }
  const res = await fetch('/api/' + path,{headers,method,body,signal:AbortSignal.timeout(10000)});
  if (check && res.status === 304) return null;
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'),{
    status:res.status,writeRejected:data.writeRejected === true
  });
  const tag = res.headers.get('etag');
  if (path === 'review' && (!tag || !data?.current || !data.events?.length)) throw new Error('Incomplete review.');
  return {data,tag};
}

function message(text='') {
  $('#message').hidden = !text;
  $('#message').textContent = text;
}
function renderHistory() {
  $('#events').replaceChildren();
  for (const event of state.events) {
    const div = node('div','event');
    const view = node('button','','Revision ' + event.revision);
    view.onclick = async () => {
      try {
        const {data} = await api('revisions/' + event.revision);
        $('#snapshotTitle').textContent = 'Revision ' + data.id;
        $('#past').textContent = pretty(data);
        $('#snapshot').showModal();
      } catch (e) { message(e.message); }
    };
    const summary = node('div');
    summary.append(node('strong','',event.kind === 'submitted' ? 'Submitted' : labels[event.kind]),
      node('p','',event.actor + ' · ' + new Date(event.created).toLocaleString()));
    if (event.note) summary.append(node('blockquote','',event.note));
    div.append(view,summary);
    $('#events').append(div);
  }
}

function chooseView(name) {
  for (const button of all('[data-view]')) {
    const active = button.dataset.view === name;
    button.setAttribute('aria-current',active ? 'page' : 'false');
    $('#' + button.dataset.view).hidden = !active;
  }
}

function show(result) {
  state = result.data;
  etag = result.tag;
  const {current,decision} = state;
  $('#title').textContent = state.title;
  $('#revision').textContent = 'Revision ' + current.id + '  /  ' + labels[decision];
  $('#versions').replaceChildren(node('code','','v' + state.version),node('span','','→'),node('code','','v' + current.spec.info.version));
  $('#digest').textContent = 'SHA-256  ' + current.digest.slice(0,12);
  $('#current').textContent = pretty(current.spec);
  $('#approve').hidden = role === 'publisher' || decision !== 'submitted' || current.report.status !== 'clear';
  $('#changes').hidden = role === 'publisher' || decision !== 'submitted';
  $('#publish').hidden = role === 'reviewer';
  $('#fix').hidden = role !== 'demo';
  $('#stale').hidden = true;
  $('#workspace').hidden = false;
  findings(state);
  renderHistory();
  chooseView('review');
  message();
}

async function connect() {
  try {
    role = (await api('session')).data.role;
    $('#baseline').textContent = pretty((await api('baseline')).data);
    show(await api('review'));
    $('#role').textContent = role === 'demo' ? 'Local demo' : role;
    $('#logout').hidden = role === 'demo';
    $('.session').hidden = $('nav').hidden = false;
    $('#login').hidden = true;
    $('#key').value = '';
  } catch (e) {
    $('#login').hidden = false;
    $('#loginError').textContent = e.status === 401 && !key ? '' : e.message;
    key = '';
  }
}

$('#login').onsubmit = e => {
  e.preventDefault();
  key = $('#key').value.trim();
  connect();
};
$('#logout').onclick = () => {
  key = '';
  clearDraft();
  location.reload();
};
for (const button of all('[data-view]')) button.onclick = () => chooseView(button.dataset.view);
$('#snapshot [data-close]').onclick = () => $('#snapshot').close();

function controls() {
  const locked = pending || Boolean(draft && draft.outcome !== 'editing');
  for (const button of all('.intro button')) button.disabled = pending || Boolean(draft) || !$('#stale').hidden;
  for (const button of all('#reuse,#discard,#refresh,[data-load],[data-close]')) button.disabled = pending;
  for (const field of all('dialog textarea')) field.readOnly = locked;
  for (const button of all('dialog form .primary,#file,#fix')) button.disabled = locked;
}

function clearDraft() {
  draft = undefined;
  $('#draft').hidden = true;
  $('#draft details').open = false;
  $('#copied').textContent = '';
  $('#original').value = $('#spec').value = $('#note').value = $('#file').value = '';
  controls();
}

function edit(kind,text) {
  const proposal = kind === 'submitted';
  const dialog = proposal ? $('#edit') : $('#reply');
  const field = dialog.querySelector('textarea');
  clearDraft();
  // Pin the condition when editing starts, even if another read finishes later.
  draft = {kind,revision:state.current.id,tag:etag,seq:state.events[0].seq,outcome:'editing'};
  field.value = text;
  field.required = kind !== 'approved';
  const title = proposal ? 'New revision based on' : kind === 'approved' ? 'Approve' : 'Request changes to';
  dialog.querySelector('h2').textContent = title + ' Revision ' + draft.revision;
  dialog.querySelector('[role=alert]').textContent = '';
  dialog.querySelector('[data-load]').hidden = $('#stale').hidden;
  dialog.querySelector('[data-close]').textContent = 'Cancel';
  controls();
  dialog.showModal();
  field.focus();
}

function markStale(text='A newer review is available.') {
  $('#reason').textContent = text;
  $('#stale').hidden = false;
  $('#reuse').hidden = true;
  for (const button of all('dialog[open] [data-load]')) button.hidden = false;
  controls();
}

function presentDraft(result) {
  const proposal = draft.kind === 'submitted';
  $('#draftTitle').textContent = (proposal ? 'Proposal' : 'Review note') + ' from Revision ' + draft.revision +
    ' · Viewing Revision ' + state.current.id + ' (' + labels[state.decision] + ')';
  $('#original').value = draft.text;
  $('#outcome').textContent = result.message;
  $('#copy').hidden = !draft.text;
  $('#reuse').hidden = !result.reuse;
  $('#reuse').textContent = proposal ? 'Reuse proposal' : draft.kind === 'approved' ? 'Reopen approval' : 'Reuse note';
  $('#draft').hidden = false;
  $('#draftTitle').focus();
}

function keep(dialog) {
  draft.text = dialog.querySelector('textarea').value;
  dialog.close();
  if ($('#stale').hidden) {
    presentDraft({reuse:true,message:'Draft kept in this tab.'});
  } else {
    presentDraft({message:'Draft kept in this tab. Load the latest review before continuing.'});
  }
}

async function refresh() {
  if (pending) return;
  pending = true;
  controls();
  try {
    const result = await api('review');
    if (!sameRoom(etag,result.tag)) {
      const warning = 'The room changed. Copy any draft you need and reload this tab.';
      markStale(warning);
      if (draft) presentDraft({message:warning});
      return;
    }
    const recovery = draft && await reconcile(draft,result,async id => (await api('revisions/' + id)).data);
    show(result);
    if (draft) presentDraft(recovery);
  } catch (error) {
    message('Could not load the latest review. ' + error.message);
  } finally {
    pending = false;
    controls();
  }
}

$('#refresh').onclick = refresh;
$('#discard').onclick = () => {
  clearDraft();
  $('nav [aria-current=page]').focus();
};
$('#reuse').onclick = () => edit(draft.kind,draft.text);
$('#copy').onclick = async () => {
  const source = draft;
  try {
    await navigator.clipboard.writeText(source.text);
    if (draft === source) $('#copied').textContent = 'Draft copied.';
  } catch {
    if (draft !== source) return;
    $('#draft details').open = true;
    $('#original').focus();
    $('#original').select();
    $('#copied').textContent = 'Text selected. Use your device’s copy command.';
  }
};

for (const dialog of all('#edit,#reply')) {
  dialog.oncancel = event => {
    event.preventDefault();
    if (!pending) keep(dialog);
  };
  dialog.querySelector('[data-close]').onclick = () => {
    if (draft.outcome !== 'editing') return keep(dialog);
    dialog.close();
    clearDraft();
  };
  dialog.querySelector('[data-load]').onclick = () => {
    keep(dialog);
    refresh();
  };
}
$('#publish').onclick = () => edit('submitted',pretty(state.current.spec));
$('#changes').onclick = () => edit('changes_requested','');
$('#approve').onclick = () => edit('approved','');

async function importProposal(read) {
  pending = true;
  controls();
  try {
    $('#spec').value = await read();
    $('#edit [role=alert]').textContent = '';
  } catch (e) { $('#edit [role=alert]').textContent = e.message; }
  finally {
    pending = false;
    controls();
  }
}
$('#file').onchange = () => {
  const file = $('#file').files[0];
  if (file) importProposal(async () => {
    if (file.size > 1048576) throw new Error('File exceeds 1 MiB.');
    const bytes = await file.arrayBuffer();
    try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch { throw new Error('Expected a UTF-8 file. Your draft is unchanged.'); }
  });
};
$('#fix').onclick = () => importProposal(async () => pretty((await api('compatible')).data));

async function save(e) {
  e.preventDefault();
  if (pending || draft?.outcome !== 'editing') return;
  const form = e.target;
  const alert = form.querySelector('[role=alert]');
  const proposal = draft.kind === 'submitted';
  const text = form.querySelector('textarea').value;
  if (proposal) {
    try { JSON.parse(text); }
    catch { alert.textContent = 'Expected valid JSON.'; return; }
  }
  // Preserve raw member names so the service can reject duplicate keys.
  const body = proposal ? '{"spec":' + text + '}' : JSON.stringify({kind:draft.kind,note:text});
  pending = true;
  controls();
  let result;
  try {
    result = await api('review',{method:proposal ? 'PUT' : 'POST',body,expected:draft.tag});
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && ![408,412].includes(error.status)) {
      alert.textContent = error.message;
      return;
    }
    const rejected = error.status === 412 || (error.status === 503 && error.writeRejected);
    draft.outcome = rejected ? 'rejected' : 'unknown';
    alert.textContent = rejected ? error.message : 'Save unconfirmed. Check activity before trying again.';
    markStale(rejected ? 'Save rejected. Check the latest review.' : 'Save unconfirmed. Check the latest review.');
    form.querySelector('[data-close]').textContent = 'Keep draft';
    return;
  } finally {
    pending = false;
    controls();
    if (draft && draft.outcome !== 'editing') form.querySelector('[data-load]').focus();
  }
  form.closest('dialog').close();
  show(result);
  clearDraft();
}
$('#decision').onsubmit = $('#editor').onsubmit = save;

await connect();
let checking = false;
setInterval(async () => {
  if (!etag || checking || pending || !$('#stale').hidden || document.hidden) return;
  const check = etag;
  checking = true;
  try {
    const changed = await api('review',{check});
    if (changed && check === etag) markStale();
    if ($('#message').textContent.startsWith('Sync paused')) message();
  } catch (e) { message('Sync paused. ' + e.message); }
  finally { checking = false; }
},2500);

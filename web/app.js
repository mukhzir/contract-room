import { $, all, pretty, node, findings } from './findings.js';

let key = '', role, state, etag, kind, pending = false;
const labels = {submitted:'In review',approved:'Approved',changes_requested:'Changes requested'};

async function api(path, {method='GET',body,check} = {}) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (check) headers['If-None-Match'] = check;
  if (body) {
    headers['Content-Type'] = 'application/json';
    headers['If-Match'] = etag;
  }
  const res = await fetch('/api/' + path,{headers,method,body,signal:AbortSignal.timeout(10000)});
  if (res.status === 304) return null;
  const data = await res.json();
  if (res.status === 412) $('#stale').hidden = false;
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'),{status:res.status});
  return {data,tag:res.headers.get('etag')};
}

function message(text='') {
  $('#message').hidden = !text;
  $('#message').textContent = text;
}
function action(button, fn) {
  $(button).onclick = async () => {
    try { await fn(); }
    catch (e) { message(e.message); }
  };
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
$('#logout').onclick = () => location.reload();
action('#refresh',async () => show(await api('review')));
for (const button of all('[data-view]')) button.onclick = () => chooseView(button.dataset.view);
for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close();
action('#publish',() => {
  $('#spec').value = pretty(state.current.spec);
  $('#file').value = '';
  $('#edit [role=alert]').textContent = '';
  $('#edit').showModal();
});
$('#file').onchange = async () => {
  const file = $('#file').files[0];
  if (!file) return;
  try {
    if (file.size > 1048576) throw new Error('File exceeds 1 MiB.');
    $('#spec').value = await file.text();
    $('#edit [role=alert]').textContent = '';
  } catch (e) { $('#edit [role=alert]').textContent = e.message; }
};
action('#fix',async () => { $('#spec').value = pretty((await api('compatible')).data); });
for (const [id,choice] of [['#changes','changes_requested'],['#approve','approved']]) {
  action(id,() => {
    kind = choice;
    $('#decisionTitle').textContent = $(id).textContent + ' · Revision ' + state.current.id;
    $('#note').value = '';
    $('#note').required = choice === 'changes_requested';
    $('#reply [role=alert]').textContent = '';
    $('#reply').showModal();
  });
}

async function save(e,method,body) {
  e.preventDefault();
  if (pending) return;
  const form = e.target;
  pending = true;
  const submit = form.querySelector('.primary');
  submit.disabled = true;
  try {
    const result = await api('review',{method,body});
    form.closest('dialog').close();
    show(result);
  } catch (error) {
    form.querySelector('[role=alert]').textContent = error.message;
  } finally { submit.disabled = pending = false; }
}

$('#decision').onsubmit = e => save(e,'POST',JSON.stringify({kind,note:$('#note').value}));
$('#editor').onsubmit = e => {
  // Preserve original member names so the server can detect duplicate keys.
  try { JSON.parse($('#spec').value); }
  catch { e.preventDefault(); $('#edit [role=alert]').textContent = 'Expected valid JSON.'; return; }
  save(e,'PUT','{"spec":' + $('#spec').value + '}');
};

await connect();
let checking = false;
setInterval(async () => {
  if (!etag || checking || pending || !$('#stale').hidden || document.hidden) return;
  const check = etag;
  checking = true;
  try {
    const changed = await api('review',{check});
    if (changed && check === etag) $('#stale').hidden = false;
    if ($('#message').textContent.startsWith('Sync paused')) message();
  } catch (e) { message('Sync paused. ' + e.message); }
  finally { checking = false; }
},2500);

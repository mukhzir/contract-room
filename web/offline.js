function load(proposal,baseline=examples.baseline,consumers=examples.consumers) {
  $('#base').value = pretty(baseline);
  $('#spec').value = pretty(proposal);
  $('#consumers').value = JSON.stringify(consumers);
}

function read(selector) {
  const source = $(selector).value;
  requireInput(new TextEncoder().encode(source).length <= 1048576, 'Document exceeds 1 MiB.');
  return parse(source);
}

function compare() {
  const baseline = read('#base');
  const proposal = read('#spec');
  const consumers = read('#consumers');
  const report = analyze(baseline,proposal,consumers);
  $('#title').textContent = baseline.info.title;
  $('#versions').replaceChildren(node('code','','v'+baseline.info.version),node('span','','→'),
    node('code','',typeof proposal.info?.version === 'string' ? 'v'+proposal.info.version : 'unknown'));
  findings({current:{report},consumers});
}

$('#publish').onclick = () => $('#edit').showModal();
$('#cancel').onclick = () => $('#edit').close();
$('#fix').onclick = () => load(examples.compatible);
$('#created').onclick = () => load(examples['receipt-created'],examples.receipt,[]);
$('#deleted').onclick = () => load(examples['delete-204'],examples.delete,[]);
$('#version').onclick = () => load(examples['version-changed'],examples.version,examples['version-clients']);
$('#query').onclick = () => load(examples['orders-regional'],examples.orders,[]);
$('#broken').onclick = () => load(examples.proposal);
$('#editor').onsubmit = e => {
  e.preventDefault();
  try {
    compare();
    $('#edit').close();
    $('[role=alert]').textContent = '';
  } catch (e) {
    $('[role=alert]').textContent = e.message;
  }
};
$('#reset').onclick = () => {load(examples.proposal); compare();};
$('#reset').click();

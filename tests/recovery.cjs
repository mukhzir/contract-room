const assert = require('node:assert/strict');
const compatible = require('../examples/compatible.json');
const baseline = require('../examples/baseline.json');

module.exports = (pageAt,checkWidths) => async (url,writer,reader) => {
  async function login(secret) {
    const page = await pageAt(url,390);
    await page.fill('#key',secret);
    await page.click('#login button');
    await page.waitForSelector('.field');
    return page;
  }
  const [publisher,reviewer] = await Promise.all([login(writer),login(reader)]);
  const review = async () => {
    const res = await publisher.request.get(url + '/api/review',{headers:{Authorization:'Bearer ' + writer}});
    assert.equal(res.status(),200);
    return res.json();
  };
  // Inject failures on the client boundary. For lost replies wait for a real
  // commit before dropping the response, then check the independent event log.
  const writes = [];
  let busy = true, losePut = false, losePost = false, loseRead = false;
  async function routeReview(route) {
    const req = route.request();
    const method = req.method();
    if (method === 'GET') {
      if (loseRead && !req.headers()['if-none-match']) {
        loseRead = false;
        return route.abort('failed');
      }
      return route.continue();
    }
    writes.push([method,req.headers()['if-match']]);
    if (method === 'PUT' && busy) {
      busy = false;
      return route.fulfill({status:503,headers:{'Retry-After':'1'},json:{error:'Database busy.',writeRejected:true}});
    }
    if ((method === 'PUT' && losePut) || (method === 'POST' && losePost)) {
      const saved = await route.fetch();
      assert.equal(saved.status(),200);
      losePut = losePost = false;
      if (method === 'POST') return route.fulfill({status:503,json:{error:'Gateway unavailable.'}});
      return route.abort('failed');
    }
    return route.continue();
  }
  for (const page of [publisher,reviewer]) await page.route('**/api/review',routeReview);

  const text = JSON.stringify(compatible,null,2) + '\n';
  await publisher.click('#publish');
  await publisher.fill('#spec',text);
  await publisher.click('#editor .primary');
  await publisher.waitForSelector('#editor [role=alert]:has-text("busy")');
  assert.ok(await publisher.isDisabled('#editor .primary'));
  assert.equal((await review()).events.length,1);
  loseRead = true;
  await publisher.click('#editor [data-load]');
  await publisher.waitForSelector('#message:has-text("Could not load")');
  assert.equal(await publisher.inputValue('#original'),text);
  assert.ok(await publisher.isHidden('#reuse') && await publisher.isDisabled('#publish'));
  await publisher.click('#refresh');
  await publisher.waitForSelector('#outcome:has-text("rejected")');
  await publisher.click('#reuse');
  assert.equal(await publisher.inputValue('#spec'),text);
  assert.equal(writes.length,1);
  losePut = true;
  await publisher.click('#editor .primary');
  await publisher.waitForSelector('#editor [role=alert]:has-text("unconfirmed")');
  assert.deepEqual(writes[0],writes[1]);
  await publisher.keyboard.press('Escape');
  await publisher.waitForSelector('#draftTitle:focus');
  await publisher.click('#refresh');
  await publisher.waitForSelector('#outcome:has-text("Revision 2 matches")');
  assert.ok(await publisher.isHidden('#reuse'));
  assert.equal((await review()).events.length,2);
  assert.equal(writes.length,2);
  await publisher.click('#discard');
  assert.equal(await publisher.inputValue('#original'),'');
  console.log('Busy response, failed refresh and lost proposal acknowledgement passed.');

  await reviewer.waitForSelector('#stale');
  await reviewer.click('#refresh');
  await reviewer.click('#approve');
  await reviewer.fill('#note','Only for revision two');
  await publisher.click('#publish');
  await publisher.fill('#spec',JSON.stringify(baseline));
  await publisher.click('#editor .primary');
  await publisher.waitForSelector('#revision:has-text("Revision 3")');
  await reviewer.click('#confirm');
  await reviewer.waitForSelector('#reply [role=alert]:has-text("review changed")');
  await reviewer.click('#reply [data-load]');
  await reviewer.waitForSelector('#draftTitle:has-text("Viewing Revision 3")');
  assert.ok(await reviewer.isHidden('#reuse'));
  assert.ok(await reviewer.isDisabled('#approve'));
  assert.equal(await reviewer.inputValue('#original'),'Only for revision two');
  assert.equal((await review()).decision,'submitted');
  await reviewer.click('#discard');
  await reviewer.click('#approve');
  assert.equal(await reviewer.inputValue('#note'),'');
  const note = '<b>Reviewed revision three</b>';
  await reviewer.fill('#note',note);
  losePost = true;
  await reviewer.click('#confirm');
  await reviewer.waitForSelector('#reply [role=alert]:has-text("unconfirmed")');
  await reviewer.click('#reply [data-load]');
  await reviewer.waitForSelector('#outcome:has-text("matching decision")');
  assert.ok(await reviewer.isHidden('#approve') && await reviewer.isHidden('#reuse'));
  await reviewer.click('#draft summary');
  assert.equal(await reviewer.inputValue('#original'),note);
  assert.equal(await reviewer.locator('#draft b').count(),0);
  await checkWidths(reviewer);
  await reviewer.click('#copy');
  await reviewer.waitForSelector('#copied:not(:empty)');
  assert.equal(writes.length,5);
  const saved = await review();
  assert.equal(saved.decision,'approved');
  assert.deepEqual(saved.events.map(e=>e.kind),['approved','submitted','submitted','submitted']);
  assert.equal(saved.events[0].note,note);
  assert.deepEqual(await reviewer.evaluate(()=>[localStorage.length,sessionStorage.length]),[0,0]);
  await reviewer.click('#logout');
  await reviewer.waitForSelector('#login');
  assert.equal(await reviewer.inputValue('#note'),'');
  assert.equal(await reviewer.inputValue('#original'),'');
  console.log('Approval isolation, lost decision acknowledgement, activity and logout passed.');
};

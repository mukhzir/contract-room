const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {randomBytes} = require('node:crypto');
const {once} = require('node:events');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

async function main() {
  const {openStore} = await import('../src/db/store.js');
  const {apiServer,credentials} = await import('../src/http.js');
  const seed = () => Object.fromEntries(['baseline','consumers','proposal'].map(k=>[k,require('../examples/'+k+'.json')]));
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  const faults = [];
  async function pageAt(url,width=1360) {
    const page = await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>faults.push(e.message));
    await page.goto(url);
    return page;
  }
  async function run(demo,fn) {
    const writer = randomBytes(32).toString('hex'), reader = randomBytes(32).toString('hex');
    const store = openStore(':memory:',seed);
    const server = apiServer(store,{demo,auth:credentials(writer,reader),log:()=>{}});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    try { await fn('http://127.0.0.1:'+server.address().port,writer,reader); }
    finally {
      for (const c of browser.contexts()) await c.close();
      server.closeAllConnections();
      server.close();
      store.close();
    }
  }
  async function checkEmptyResponse(page) {
    await page.waitForSelector('.field:has-text("HTTP 204")');
    assert.equal(await page.textContent('.example h3'),'Proposed HTTP 204 response');
    assert.match(await page.textContent('.description'),/no response body/);
    assert.match(await page.textContent('.example .code'),/\(no body\)$/);
    assert.equal(await page.locator('.example .copy, .failed').count(),0);
  }
  async function checkSelectedCard(page) {
    const visible = await page.locator('.finding[aria-pressed=true]').evaluate(card=>{
      const bounds = card.parentElement.getBoundingClientRect();
      const item = card.getBoundingClientRect();
      return item.left >= bounds.left-1 && item.right <= bounds.right+1 &&
        item.top >= bounds.top-1 && item.bottom <= bounds.bottom+1;
    });
    assert.ok(visible,'selected finding is clipped inside its list');
  }
  async function checkWidths(page,capture=false) {
    for (const width of [1360,1024,768,390,320]) {
      await page.setViewportSize({width,height:900});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),'overflow at ' + width);
      if (capture && process.env.CAPTURE && [1360,390].includes(width)) {
        await page.screenshot({path:'docs/review-'+width+'.png',fullPage:true});
      }
    }
  }
  try {
    await run(true, async url => {
      const page = await pageAt(url);
      await page.waitForSelector('.field');
      assert.equal(await page.locator('.finding').count(),3);
      assert.equal(await page.textContent('.failed'),'Expected string, got integer');
      await checkWidths(page,true);
      await page.click('[data-filter=request]');
      assert.equal(await page.textContent('.field'),'/region');
      await page.click('[data-filter=all]');
      await page.click('[aria-label="Next finding"]');
      assert.equal(await page.textContent('.field'),'/delivery/eta');
      await page.click('#changes');
      await page.fill('#note','<b>Preserve the ETA</b>');
      await page.click('#confirm');
      await page.waitForSelector('#revision:has-text("Changes requested")');
      await page.click('[data-view=history]');
      assert.equal(await page.textContent('blockquote'),'<b>Preserve the ETA</b>');
      assert.equal(await page.locator('blockquote b').count(),0);
      await page.locator('.event button').first().click();
      await page.click('#snapshot [data-close]');
      await page.click('#publish');
      await page.fill('#spec','{');
      await page.click('#editor .primary');
      await page.waitForSelector('#editor [role=alert]:has-text("valid JSON")');
      await page.click('#fix');
      await page.waitForFunction(()=>document.querySelector('#spec').value.includes('timezone'));
      await page.click('#editor .primary');
      await page.waitForSelector('#approve');
      await page.click('#approve');
      await page.click('#confirm');
      await page.waitForSelector('#revision:has-text("Approved")');
      const candidate = structuredClone(seed().baseline);
      const responses = candidate.paths['/shipments'].post.responses;
      responses[201] = responses[200];
      await page.click('#publish');
      await page.fill('#spec',JSON.stringify(candidate));
      await page.click('#editor .primary');
      await page.waitForSelector('.field:has-text("HTTP 201")');
      assert.equal(await page.textContent('.finding small'),'Response 201');
      assert.equal(await page.textContent('.example h3'),'Proposed HTTP 201 response');
      assert.ok(await page.isHidden('#approve'));
      assert.equal(await page.locator('.failed').count(),0);
      delete responses[201];
      responses[204] = {description:'No content'};
      await page.click('#publish');
      await page.fill('#spec',JSON.stringify(candidate));
      await page.click('#editor .primary');
      await checkEmptyResponse(page);
      assert.ok(await page.isHidden('#approve'));
      const query = structuredClone(seed().baseline);
      query.paths['/tracking'].get.parameters = [
        {name:'<em>region</em>',in:'query',required:true,schema:{type:'string'}}
      ];
      await page.click('#publish');
      await page.fill('#spec',JSON.stringify(query));
      await page.click('#editor .primary');
      await page.waitForSelector('.request-line');
      assert.equal(await page.textContent('.field'),'Query "<em>region</em>"');
      assert.equal(await page.locator('.field em').count(),0);
      assert.equal(await page.textContent('.request-line'),'GET /tracking');
      assert.ok(await page.isHidden('#approve'));
      console.log('Demo, responsive layout, note escaping, revision history and approval passed.');
    });
    await run(false, async (url,writer,reader) => {
      async function login(secret) {
        const page = await pageAt(url);
        await page.fill('#key',secret);
        await page.click('#login button');
        await page.waitForSelector('.field');
        return page;
      }
      const [a,b] = await Promise.all([login(writer),login(reader)]);
      assert.ok(await a.isHidden('#changes') && await b.isHidden('#publish'));
      await b.click('#changes');
      await b.fill('#note','Please keep the delivery ETA for the iOS tracker.');
      await a.click('#publish');
      const initial = await a.inputValue('#spec');
      await a.setInputFiles('#file',{name:'invalid.json',mimeType:'application/json',
        buffer:Buffer.from([0x22,0xff,0x22])});
      await a.waitForSelector('#editor [role=alert]:has-text("UTF-8")');
      assert.equal(await a.inputValue('#spec'),initial);
      await a.setInputFiles('#file',path.resolve('examples/compatible.json'));
      await a.waitForFunction(()=>document.querySelector('#spec').value.includes('timezone'));
      await a.click('#editor .primary');
      await a.waitForSelector('#revision:has-text("Revision 2")');
      await b.waitForSelector('#stale',{state:'visible'});
      await b.click('#confirm');
      await b.waitForSelector('#reply [role=alert]:has-text("review changed")');
      assert.equal(await b.inputValue('#note'),'Please keep the delivery ETA for the iOS tracker.');
      assert.ok(await b.isDisabled('#confirm'));
      await b.waitForSelector('#reply [data-load]:focus');
      await b.keyboard.press('Enter');
      await b.waitForSelector('#reuse');
      assert.equal(await b.inputValue('#original'),'Please keep the delivery ETA for the iOS tracker.');
      assert.match(await b.textContent('#draftTitle'),/Revision 1 .*Revision 2/);
      assert.ok(await b.isDisabled('#approve'));
      if (process.env.CAPTURE_DRAFT) {
        await b.click('#draft summary');
        await b.screenshot({path:'docs/draft-recovery.png',fullPage:true});
      }
      await checkWidths(b);
      await b.click('#reuse');
      assert.equal(await b.inputValue('#note'),'Please keep the delivery ETA for the iOS tracker.');
      assert.match(await b.textContent('#decisionTitle'),/Request changes to Revision 2/);
      await b.click('#reply [data-close]');
      await b.click('#approve');
      assert.equal(await b.inputValue('#note'),'');
      await b.click('#confirm');
      await b.waitForSelector('#revision:has-text("Approved")');
      console.log('Independent browser sessions, update detection, stale rejection and recovery passed.');
    });
    await run(false,require('./recovery.cjs')(pageAt,checkWidths));
    if (process.env.OFFLINE) {
      const p = await pageAt(pathToFileURL(path.resolve(process.env.OFFLINE)).href);
      await p.waitForSelector('.field');
      assert.equal(await p.locator('.finding').count(),3);
      await p.click('#publish');
      await p.click('#fix');
      await p.waitForFunction(()=>document.querySelector('#spec').value.includes('timezone'));
      await p.click('#editor .primary');
      await p.waitForSelector('.clear');
      await p.click('#publish');
      await p.click('#created');
      await p.click('#editor .primary');
      await p.waitForSelector('.field:has-text("HTTP 201")');
      assert.equal(await p.textContent('.finding-label span'),'New status code');
      assert.match(await p.textContent('.example .code'),/"id": "example"/);
      await checkWidths(p);
      await p.click('#publish');
      const base = JSON.parse(await p.inputValue('#spec'));
      const proposal = structuredClone(base);
      proposal.components.schemas = {Receipt:base.components.schemas.Receipt,Alternate:{type:'object',
        properties:{id:{type:'integer'}},required:['id']}};
      proposal.paths['/receipts'].post.responses[201].content['application/json'].schema = {
        $ref:'#/components/schemas/Alternate'
      };
      await p.fill('#base',JSON.stringify(base));
      await p.fill('#spec',JSON.stringify(proposal));
      await p.fill('#consumers',JSON.stringify([{name:'Register',uses:['POST /receipts'],
        checks:[{operation:'POST /receipts',responseStatus:201,pointer:'/id',type:'string'}]}]));
      await p.click('#editor .primary');
      await p.waitForSelector('.failed');
      assert.equal(await p.textContent('.failed'),'Expected string, got integer');
      assert.equal(await p.textContent('.example h3'),'Proposed HTTP 201 response');
      await p.click('#publish');
      await p.click('#deleted');
      await p.click('#editor .primary');
      await checkEmptyResponse(p);
      assert.equal(await p.textContent('.route'),'DELETE /session');
      assert.match(await p.textContent('#status'),/No registered clients/);
      await checkWidths(p);
      await p.click('#publish');
      await p.click('#version');
      await p.click('#editor .primary');
      await p.waitForSelector('.field:has-text("/gitVersion")');
      assert.equal(await p.locator('.finding').count(),2);
      assert.equal(await p.textContent('.failed'),'Expected string, field missing');
      assert.equal(await p.textContent('.example h3'),'Proposed HTTP 200 response');
      assert.match(await p.textContent('#status'),/1 client uses a flagged operation/);
      await p.setViewportSize({width:390,height:850});
      await p.click('[aria-label="Next finding"]');
      await p.waitForSelector('.field:has-text("HTTP 401")');
      await checkSelectedCard(p);
      assert.ok(await p.locator('[aria-label="Previous finding"]:focus').count());
      assert.match(await p.textContent('.description'),/new error handler/);
      assert.match(await p.textContent('.example .code'),/\(no body documented\)$/);
      assert.equal(await p.locator('.example .copy, .failed').count(),0);
      await p.keyboard.press('Enter');
      await p.waitForSelector('.field:has-text("/gitVersion")');
      await checkSelectedCard(p);
      assert.ok(await p.locator('[aria-label="Next finding"]:focus').count());
      await p.keyboard.press('Enter');
      await p.waitForSelector('.field:has-text("HTTP 401")');
      await checkWidths(p);
      await p.click('#publish');
      const secured = JSON.parse(await p.inputValue('#spec'));
      assert.equal(secured.components.securitySchemes.BuildKey.in,'header');
      secured.paths['/version/'].get.security = [{BuildKey:[]}];
      await p.fill('#spec',JSON.stringify(secured));
      await p.click('#editor .primary');
      await p.waitForSelector('#status:has-text("Unverified contract")');
      assert.match(await p.textContent('#findings .warning'),/\/paths\/~1version~1\/get\/security/);
      assert.equal(await p.locator('.finding').count(),0);
      await p.click('#publish');
      await p.click('#query');
      await p.click('#editor .primary');
      await p.waitForSelector('.request-line');
      assert.equal(await p.textContent('.finding-label span'),'Required query parameter');
      assert.equal(await p.textContent('.field'),'Query "region"');
      assert.equal(await p.textContent('.request-line'),'GET /orders?team+id=example');
      assert.equal(await p.locator('.example .copy').count(),0);
      await checkWidths(p);
      await p.click('#reset');
      assert.equal(await p.textContent('.example h3'),'Proposed HTTP 200 response');
      console.log('Offline comparison, status-specific checks and encoded query example passed.');
    }
    await require('./audit-browser.cjs')(pageAt,checkWidths);
    assert.deepEqual(faults,[]);
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync,readFileSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');

module.exports = async function auditBrowser(pageAt,checkWidths) {
  const {auditDocument} = await import('../src/audit/coverage.js');
  const dir = mkdtempSync(join(tmpdir(),'contract-page-'));
  const page = await pageAt('about:blank');
  const external = [];
  page.on('request',request=>{
    if (!request.url().startsWith('file:') && !request.url().startsWith('blob:')) external.push(request.url());
  });
  const upload = buffer=>page.setInputFiles('#file',{name:'private.json',mimeType:'application/json',buffer});
  try {
    const path = join(dir,'audit.html');
    execFileSync(process.execPath,['tools/audit-page.js',path]);
    await page.goto(pathToFileURL(path).href);
    await page.waitForSelector('details');
    assert.deepEqual(await page.locator('.badge').allTextContents(),['Required','Cleared','Optional']);
    await checkWidths(page);
    await page.selectOption('#root','optional');
    assert.deepEqual(await page.locator('.badge').allTextContents(),['Optional','Cleared','Optional']);
    await page.selectOption('#filter','inherited');
    assert.equal(await page.locator('details').count(),1);
    await page.locator('summary').press('Enter');
    assert.match(await page.textContent('details[open] p'),/document default/);
    await page.selectOption('#root','absent');
    assert.deepEqual(await page.locator('.source').allTextContents(),['No declaration','Local only','Local only']);
    await page.click('#reset');

    const doc = {
      openapi:'3.0.3',info:{title:'Private title',version:'1'},
      components:{securitySchemes:{privateScheme:{type:'apiKey',name:'privateHeader',in:'header'}}},
      security:[{privateScheme:[]}],
      paths:{'/private/~<em>route</em>':{get:{responses:{204:{description:'Private message'}}}}}
    };
    await upload(Buffer.from(JSON.stringify(doc)));
    await page.waitForSelector('#title:has-text("Local contract")');
    assert.match(await page.textContent('#explanation'),/Explicit security rules/);
    assert.equal(await page.textContent('code'),'Operation 1');
    assert.doesNotMatch(await page.innerText('body'),/private/i);
    await page.check('#reveal');
    assert.equal(await page.textContent('code'),Object.keys(doc.paths)[0]);
    assert.equal(await page.locator('code em').count(),0);
    await checkWidths(page);
    const pending = page.waitForEvent('download');
    await page.click('#download');
    const download = await pending;
    const json = readFileSync(await download.path(),'utf8');
    assert.doesNotMatch(json,/private|route/i);
    assert.deepEqual(JSON.parse(json),auditDocument(doc));

    for (const [buffer,reason] of [
      [Buffer.from([0xff]),'UTF-8'],[Buffer.from('{"a":1,"a":2}'),'Duplicate'],
      [Buffer.alloc(1048577),'1 MiB'],[Buffer.from('{}'),'OpenAPI']
    ]) {
      await upload(buffer);
      await page.getByRole('alert').filter({hasText:reason}).waitFor();
      assert.equal(await page.textContent('code'),Object.keys(doc.paths)[0]);
    }
    await upload(readFileSync('examples/baseline.json'));
    await page.waitForSelector('#verdict.ok');
    assert.equal(await page.isChecked('#reveal'),false);
    assert.equal(await page.locator('details').count(),3);
    assert.equal(await page.isHidden('#error'),true);
    const version = require('../examples/version.json');
    await upload(Buffer.from(JSON.stringify(version)));
    await page.waitForSelector('#unused:has-text("1")');
    assert.equal(await page.textContent('#verdict'),'Supported contract');
    assert.equal(await page.textContent('.badge'),'Unspecified');
    await upload(Buffer.from(JSON.stringify({...version,servers:[]})));
    await page.waitForSelector('#verdict:has-text("Unsupported contract")');
    assert.doesNotMatch(await page.textContent('#explanation'),/security/i);
    assert.deepEqual(external,[]);
    console.log('Offline audit, rule changes, source filters, private import, redacted export and recovery passed.');
  } finally {
    await page.close();
    rmSync(dir,{recursive:true,force:true});
  }
};

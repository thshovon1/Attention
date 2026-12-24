// Projects in the real extension: one recording and one screenshot edited independently in two projects, through the interface.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { launch, seed, until, wait } from './browser5.mjs';
const [, , dist = 'dist', out = '/tmp/attn5-projects'] = process.argv; mkdirSync(out, { recursive: true });
const A = await launch(dist);
try {
  const page = await A.open('projects.html', '#content .empty, #content .head');
  await seed(page, [{ id: 'shot-1', name: 'Reports dashboard' }, { id: 'rec-1', kind: 'rec', name: 'Export walkthrough', secs: 4 }]);
  const ids = await page.evaluate(async () => { const P = await import('./project-store.js'); const a = await P.addProject(P.newProject('Northwind', ['shot-1', 'rec-1'])), b = await P.addProject(P.newProject('Contoso', ['shot-1', 'rec-1'])); return [a.id, b.id]; });
  await until(() => page.locator('.asset').count().then(n => n === 2), { what: 'project cards' });
  await page.screenshot({ path: out + '/projects.png' });
  const link = await page.locator('.asset a').first().getAttribute('href'); assert.match(link, /project=/);
  // Two editors on the same recording, one per project.
  const eds = []; for (const id of ids) { const p = await A.open(`editor.html#rec-1?project=${id}`, '.project-bar'); await p.waitForFunction(() => document.querySelector('#load').hidden); eds.push(p); }
  assert.match(await eds[0].locator('.project-bar').innerText(), /Northwind[\s\S]*Main/);
  for (const [i, p] of eds.entries()) await p.evaluate(i => { const S = ATTN.S; S.texts.push({ text: 'Client ' + i, t0: 0, t1: 2, x: .5, y: .5, size: 6, color: '#ffffff' }); ATTN.commit(); }, i);
  for (const p of eds) await until(() => p.locator('#saved').innerText().then(t => t === 'Saved'));
  for (const [i, p] of eds.entries()) { await p.reload(); await p.waitForFunction(() => document.querySelector('#load').hidden && window.ATTN?.S.hist.length); assert.deepEqual(await p.evaluate(() => ATTN.S.texts.map(t => t.text)), ['Client ' + i]); }
  assert.equal(await page.evaluate(async () => (await chrome.storage.local.get('edit_rec-1'))['edit_rec-1']), undefined, 'the Library edit is untouched');
  // Studio in one project does not restyle the shared screenshot.
  const st = await A.open(`studio.html#shot-1?project=${ids[0]}`, '.project-bar'); await st.waitForFunction(() => !document.querySelector('#name').disabled);
  await st.locator('#name').fill('Northwind dashboard'); await st.locator('#name').press('Enter'); await until(() => st.locator('#saved').innerText().then(t => t === 'Saved')); await wait(150);
  await st.screenshot({ path: out + '/studio-project.png' });
  assert.equal(await page.evaluate(async () => (await (await import('./db.js')).DB.get('shot-1')).name), 'Reports dashboard');
  await st.reload(); await until(() => st.locator('#name').inputValue().then(v => v === 'Northwind dashboard'));
  // Closing the page straight after a change loses nothing; a change that no longer fits is offered back, never dropped.
  await st.locator('#name').fill('Renamed in a hurry'); await st.locator('#name').press('Enter'); await st.reload(); await until(() => st.locator('#name').inputValue().then(v => v), { what: 'the reloaded name' }); assert.equal(await st.locator('#name').inputValue(), 'Renamed in a hurry'); await until(() => st.locator('#saved').innerText().then(t => t === 'Saved')); await wait(400);
  const behind = await st.evaluate(async ([project]) => { const S = await import('./project-store.js'), { contextKey } = await import('./context.js'), e = await S.readAssetEdit({ project }, 'shot-1'), slot = 'attention-unsaved-' + contextKey({ project: e.project, branch: e.branch, asset: 'shot-1' }); localStorage.setItem(slot, JSON.stringify({ ...e.edit.data, name: 'Left behind', _at: Date.now() + 1000, _base: 'older' })); return slot; }, ids); await st.reload(); await st.waitForSelector('dialog :text("Changed in another tab")'); await st.click('dialog .btn:has-text("Reload")'); await st.waitForFunction(k => !localStorage.getItem(k), behind);
  await until(() => st.locator('#name').inputValue().then(v => v === 'Renamed in a hurry')).catch(() => { throw Error('reload after a clash'); }); await st.locator('#name').fill('Northwind dashboard'); await st.locator('#name').press('Enter'); await wait(300);
  // The same branch open twice: the second save is refused and offered a branch of its own.
  const twin = await A.open(`editor.html#rec-1?project=${ids[0]}`, '.project-bar'); await twin.waitForFunction(() => document.querySelector('#load').hidden && ATTN.S.hist.length);
  await eds[0].evaluate(() => { ATTN.S.texts[0].text = 'From tab one'; ATTN.commit(); }); await until(() => eds[0].locator('#saved').innerText().then(t => t === 'Saved'));
  await twin.bringToFront(); await twin.evaluate(() => { ATTN.S.texts[0].text = 'From tab two'; ATTN.commit(); });
  await twin.waitForSelector('dialog[open]'); await twin.screenshot({ path: out + '/conflict.png' });
  await twin.getByRole('button', { name: 'Save my draft as a branch' }).click();
  await until(() => twin.evaluate(() => window.ATTN?.ctx?.branchName === 'Main draft' && ATTN.S.texts[0]?.text === 'From tab two').catch(() => false), { what: 'draft branch opens' });
  assert.equal(await eds[0].evaluate(() => ATTN.S.texts[0].text), 'From tab one');
  // Save a version, compare, restore, all from the project menu.
  await eds[0].bringToFront(); await eds[0].locator('.project-bar').click(); await eds[0].getByRole('menuitem', { name: 'Save version…' }).click(); await eds[0].locator('dialog[open] input').fill('Sent for review'); await eds[0].locator('dialog[open] .btn.primary').click(); await wait(300);
  await eds[0].evaluate(() => { ATTN.S.texts[0].text = 'After review'; ATTN.commit(); }); await until(() => eds[0].locator('#saved').innerText().then(t => t === 'Saved'));
  await eds[0].locator('.project-bar').click(); await eds[0].getByRole('menuitem', { name: 'Compare…' }).click(); await eds[0].waitForSelector('.cmp-motion canvas'); await wait(700); await eds[0].screenshot({ path: out + '/compare-video.png' }); await eds[0].locator('dialog[open]').getByRole('button', { name: 'Close' }).click(); await wait(350);
  await eds[0].locator('.project-bar').click(); await eds[0].getByRole('menuitem', { name: 'Restore as new version…' }).click(); await eds[0].locator('dialog[open] label', { hasText: 'Sent for review' }).click(); await eds[0].locator('dialog[open] .btn.primary').click();
  await until(() => eds[0].evaluate(() => window.ATTN?.S.texts[0]?.text === 'From tab one').catch(() => false), { what: 'restored version' });
  // A missing source is shown and can be relinked.
  await seed(page, [{ id: 'rec-2', kind: 'rec', name: 'Second take', secs: 2 }]); await page.evaluate(async () => (await import('./db.js')).REC.del('rec-1'));
  await page.bringToFront(); await page.evaluate(id => { location.hash = id; }, ids[0]); await page.reload(); await page.getByText('1 missing').waitFor(); await page.screenshot({ path: out + '/missing.png' });
  await page.getByRole('button', { name: 'Actions for Missing capture' }).click(); await page.getByRole('menuitem', { name: 'Relink…' }).click(); await page.locator('dialog[open] .choice', { hasText: 'Second take' }).click(); await page.locator('dialog[open] .btn.primary').click();
  await until(() => page.locator('.asset', { hasText: 'Second take' }).count(), { what: 'relinked card' });
  assert.deepEqual(A.errors.filter(e => !/favicon|ResizeObserver/.test(e)), []);
  console.log('PASS projects in Chromium: independent video and screenshot edits, reload, conflict to branch, versions, comparison, restore and relink. Screenshots in ' + out);
} finally { await A.close(); }

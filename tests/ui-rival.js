// A rival's page with a real snapshot: two players through the PeerJS broker (needs internet), like trench-war.js.
// node ui-rival.js [tag] [width] [height]  ->  /tmp/sapper-out/ui-redo/<tag>-27-rival-real.png, <tag>-28-rival-incoming.png
const { chromium } = require('playwright-core');
const serve = require('./serve');
const [,, tag='a', w='390', h='844'] = process.argv;
(async () => {
  const web = await serve();
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const errs = [];
  const mk = async name => { const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, hasTouch: true }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name+': '+e.message)); await p.goto(web.url); await p.evaluate(n=>{ localStorage.setItem('sapper.tut','1'); localStorage.setItem('sapper.name', n); }, name); await p.reload(); await p.waitForTimeout(500); if (+h > 700) await p.addStyleTag({content:':root{--sat:47px;--sab:34px}'}); return p; };
  const host = await mk('JON'), a = await mk('DAVE');
  const tickAll = async (rounds, n = 30) => { for (let k = 0; k < rounds; k++) { for (const p of [host, a]) await p.evaluate(n => window.__sapper.fast(n), n); await host.waitForTimeout(250); } };
  await host.click('#warBtn'); await host.click('#warHost');
  await host.waitForFunction(() => window.__sapper.net.code, null, { timeout: 20000 });
  const code = await host.evaluate(() => window.__sapper.net.code);
  await a.click('#warBtn'); await a.fill('#warCode', code); await a.click('#warJoin');
  await host.waitForFunction(() => Object.keys(window.__sapper.net.players).length === 2, null, { timeout: 30000 });
  await host.click('#warStart');
  await a.waitForFunction(() => window.__sapper.state === 'play', null, { timeout: 10000 });
  await tickAll(8);
  const hostId = await a.evaluate(() => Object.keys(window.__sapper.net.players).find(id => window.__sapper.net.players[id].name === 'JON'));
  await a.evaluate(() => { hideNotes(); gold = 400; });
  await a.tap(`#warTabs button[data-page="${hostId}"]`);
  await tickAll(6);
  const O = `/tmp/sapper-out/ui-redo/${tag}-`;
  await a.waitForTimeout(600); await a.screenshot({ path: O + '27-rival-real.png' });
  await a.tap('#atkTray .item[data-atk]');
  await a.waitForTimeout(350); await a.screenshot({ path: O + '28-rival-fired.png' });
  await tickAll(4);
  await host.waitForTimeout(300); await host.screenshot({ path: O + '29-incoming-real.png' });
  console.log('snap', await a.evaluate(id => !!window.__sapper.net.players[id].snap, hostId), 'ERRORS', errs);
  await b.close(); web.close();
})().catch(e => { console.error(e); process.exit(1); });

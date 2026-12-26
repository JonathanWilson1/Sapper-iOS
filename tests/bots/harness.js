// Headless play-testing: scripted bots play whole games and report how each strategy fares.
//   node bots/harness.js [bots=idle,turtle,...] [seeds=1,2,3] [max=900] [out=file.json]
// Serves ../web itself (this checkout), seeds Math.random so a run is repeatable.
const { chromium } = require('playwright-core');
const fs = require('fs'),
  path = require('path');
const serve = require('../serve.js');
const arg = (k, d) => {
  const a = process.argv.find(a => a.startsWith(k + '='));
  return a ? a.slice(k.length + 1) : d;
};
const BOTS = arg('bots', 'idle,turtle,genspam,deep,battery,greedy,allround').split(',');
const SEEDS = arg('seeds', '11,22,33').split(',').map(Number);
const MAX = +arg('max', 900);
const OUT = arg('out', '');
const PAR = +arg('par', 4);
const inpage = fs.readFileSync(path.join(__dirname, 'inpage.js'), 'utf8');

async function runOne(browser, url, bot, seedN) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(s => {
    let a = s | 0;
    Math.random = function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    localStorage.setItem('sapper.tut', '1');
    localStorage.setItem('sapper.xp', '0');
    // freeze the real-time loop: the harness steps the simulation itself
    window.requestAnimationFrame = () => 0;
    // and no sound: thousands of notes a second at fast-forward speed takes the tab down
    window.AudioContext = window.webkitAudioContext = undefined;
  }, seedN * 7919 + 13);
  await p.goto(url + '?nogl');
  await p.waitForFunction(() => window.__sapper);
  await p.evaluate(() => startGame());
  await p.evaluate(inpage);
  let alive = true,
    secs = 0;
  while (alive && secs < MAX) {
    alive = await p.evaluate(([b, n]) => BOT.runChunk(b, n), [bot, 20]);
    secs += 20;
  }
  const r = await p.evaluate(() => BOT.result());
  r.bot = bot;
  r.seedN = seedN;
  r.capped = alive;
  r.errs = errs;
  await ctx.close();
  return r;
}

(async () => {
  const srv = await serve();
  const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const jobs = [];
  for (const b of BOTS) for (const s of SEEDS) jobs.push([b, s]);
  const results = [];
  let k = 0;
  await Promise.all(
    Array.from({ length: PAR }, async () => {
      while (k < jobs.length) {
        const [b, s] = jobs[k++];
        const t0 = Date.now();
        let r;
        try {
          r = await runOne(browser, srv.url, b, s);
        } catch (e) {
          console.error(`${b} seed ${s}: CRASHED ${String(e.message).split('\n')[0]}`);
          continue;
        }
        results.push(r);
        console.error(`${b} seed ${s}: ${r.t}s${r.won ? ' WON' : ''}${r.capped ? ' (cap)' : ''} score ${r.score} [${((Date.now() - t0) / 1000).toFixed(0)}s]${r.errs.length ? ' ERR ' + r.errs[0] : ''}`);
      }
    })
  );
  await browser.close();
  srv.close();
  const f = (v, d = 0) => (v === undefined ? '—' : typeof v === 'number' ? v.toFixed(d) : v);
  const avg = (a, fn) => {
    const v = a.map(fn).filter(x => x !== undefined && x !== null);
    return v.length ? v.reduce((x, y) => x + y, 0) / v.length : undefined;
  };
  const at = (r, t, key) => {
    const s = r.series.filter(s => s.t <= t).pop();
    return s ? s[key] : undefined;
  };
  console.log('bot       | surv(s) each         | won | score | mined | deep | relic@ | boon@ | bat1@ | bat4@ | acts/min | dead% | inc@120 | inc@240 | lost to');
  for (const b of BOTS) {
    const rs = results.filter(r => r.bot === b).sort((a, c) => a.seedN - c.seedN);
    const lost = {};
    for (const r of rs) for (const l of r.lost.slice(-1)) lost[l.by] = (lost[l.by] || 0) + 1;
    console.log(
      [
        b.padEnd(9),
        rs.map(r => r.t + (r.won ? 'W' : r.capped ? '+' : '')).join(' ').padEnd(20),
        rs.filter(r => r.won).length + '/' + rs.length,
        f(avg(rs, r => r.score)),
        f(avg(rs, r => r.mined)),
        f(avg(rs, r => r.deep)),
        f(avg(rs, r => r.firsts.relic)),
        f(avg(rs, r => r.firsts.boon)),
        f(avg(rs, r => r.firsts.battery1)),
        f(avg(rs, r => r.firsts.battery4)),
        f(avg(rs, r => r.apm), 1),
        f(avg(rs, r => r.deadPct)),
        f(avg(rs, r => at(r, 120, 'inc'))),
        f(avg(rs, r => at(r, 240, 'inc'))),
        Object.entries(lost).map(([k, v]) => `${k}×${v}`).join(', '),
        'miners down: ' + JSON.stringify(rs.reduce((a, r) => (Object.entries(r.minerDown || {}).forEach(([k, v]) => (a[k] = (a[k] || 0) + v)), a), {})),
        'left◆' + f(avg(rs, r => r.gold)),
      ].join(' | ')
    );
  }
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(results));
})();

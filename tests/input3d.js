// Input and resilience of the 3D renderer: tap a generator and the drill, pinch zoom, dig with the loupe up, lose and regain the WebGL context.
// node input3d.js  → /tmp/sapper-out/three3d/{loupe,ctx-lost,ctx-back}.png
const { chromium } = require('playwright-core');
const serve = require('./serve');
const OUT = '/tmp/sapper-out/three3d/';
(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(srv.url + '?gq=1');
  await p.evaluate(() => localStorage.setItem('sapper.tut', '1'));
  await p.reload();
  await p.waitForTimeout(400);
  await p.click('#startBtn');
  await p.waitForTimeout(500);
  await p.evaluate(() => {
    window.__sapper.fast(120);
    window.__pe = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: id === 1 }));
    window.__at = (wx, wy) => { const r = cv.getBoundingClientRect(); return [r.left + ((wx - cam.x) * scale) / dpr, r.top + ((wy - cam.y) * scale) / dpr]; };
  });
  const out = {};
  out.is3d = await p.evaluate(() => !!gfx.is3d && gfx.ok);
  out.gen = await p.evaluate(() => { const gn = gens[0], [x, y] = __at(gn.x + gn.w / 2, gn.y + gn.h / 2), before = gn.oc || 0; __pe('pointerdown', 1, x, y); __pe('pointerup', 1, x, y); return { before, after: gn.oc || 0 }; });
  out.drill = await p.evaluate(() => { const d = drills[0]; if (!d) return 'no drill'; gold = Math.max(gold, 50); const g0 = gold, r0 = d.rem || 0, [x, y] = __at(d.x + 3, d.y + 1); __pe('pointerdown', 1, x, y); __pe('pointerup', 1, x, y); return { paid: g0 - gold, running: (d.rem || 0) > r0 }; });
  out.pinch = await p.evaluate(() => { const s0 = scale; __pe('pointerdown', 1, 150, 400); __pe('pointerdown', 2, 240, 400); for (let k = 1; k <= 8; k++) { __pe('pointermove', 1, 150 - k * 8, 400); __pe('pointermove', 2, 240 + k * 8, 400); } const s1 = scale; __pe('pointerup', 1, 86, 400); __pe('pointerup', 2, 304, 400); return { before: +s0.toFixed(2), after: +s1.toFixed(2) }; });
  await p.waitForTimeout(200);
  // dig: hold a finger in the soil under the bunker, drag, and look at the loupe while it is down
  out.dig = await p.evaluate(() => { const gn = gens[0], [x, y] = __at(gn.x + 4, gn.y + gn.h + 14); let m0 = 0; for (let i = 0; i < mark.length; i++) m0 += mark[i] ? 1 : 0; __pe('pointerdown', 1, x, y); for (let k = 1; k <= 10; k++) __pe('pointermove', 1, x + k * 5, y + k); window.__hold = [x + 50, y + 10]; return { m0, cell: [gn.x + 4, gn.y + gn.h + 14] }; });
  await p.waitForTimeout(400);
  await p.screenshot({ path: OUT + 'loupe.png' });
  out.dig.marked = await p.evaluate(() => { let m = 0; for (let i = 0; i < mark.length; i++) m += mark[i] ? 1 : 0; const c = Math.floor(gens[0].y + gens[0].h + 14) * W + Math.floor(gens[0].x + 4); __pe('pointerup', 1, __hold[0], __hold[1]); return { total: m, atFinger: !!mark[c] }; });
  // the context goes away (the phone took it): the canvas renderer carries on; then it comes back
  out.info = await p.evaluate(() => gfx.info());
  await p.evaluate(() => { window.__lc = gfx.canvas.getContext('webgl2').getExtension('WEBGL_lose_context'); __lc.loseContext(); });
  await p.waitForTimeout(500);
  out.lost = await p.evaluate(() => ({ ok: gfx.ok, lost: gfx.lost, tick: tick }));
  await p.screenshot({ path: OUT + 'ctx-lost.png' });
  await p.evaluate(() => __lc.restoreContext());
  await p.waitForTimeout(800);
  out.back = await p.evaluate(() => ({ ok: gfx.ok, lost: gfx.lost, tick: tick, info: gfx.info() }));
  await p.screenshot({ path: OUT + 'ctx-back.png' });
  console.log(JSON.stringify(out, null, 1));
  console.log('ERRORS', errs);
  await b.close();
  srv.close();
})();

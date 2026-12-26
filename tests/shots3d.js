// Screenshots of the 3D renderer at iPhone size, for looking at. node shots3d.js [name ...]  → /tmp/sapper-out/three3d/
const { chromium, webkit } = require('playwright-core');
const serve = require('./serve');
const OUT = '/tmp/sapper-out/three3d/';
const only = process.argv.slice(2).filter(a => !a.startsWith('-'));
const useWebkit = process.argv.includes('--webkit');
(async () => {
  const srv = await serve();
  const b = useWebkit ? await webkit.launch() : await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const errs = [];
  const open = async (q = '') => {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
    p.on('pageerror', e => errs.push(e.message));
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text().slice(0, 300)); });
    await p.goto(srv.url + '?gq=1' + q);
    await p.evaluate(() => localStorage.setItem('sapper.tut', '1'));
    await p.waitForTimeout(500);
    return p;
  };
  const shot = async (p, name) => { await p.waitForTimeout(350); await p.screenshot({ path: OUT + name + (useWebkit ? '-wk' : '') + '.png' }); console.log('shot', name); };
  const want = n => !only.length || only.includes(n);
  const start = async p => { await p.click('#startBtn'); await p.waitForTimeout(300); };
  if (want('menu')) { const p = await open(); await p.waitForTimeout(1500); await shot(p, 'menu'); console.log(JSON.stringify(await p.evaluate(() => gfx.info && gfx.info()))); await p.close(); }
  if (want('early')) { const p = await open(); await start(p); await p.evaluate(() => { window.__sapper.fast(240); }); await shot(p, 'early'); await p.evaluate(() => { cam.y = gens[0].y - 60; }); await shot(p, 'early-base'); await p.evaluate(() => { zoomAt(2.2, 195, 400); cam.y = gens[0].y - 22; cam.x = gens[0].x - 16; }); await shot(p, 'early-zoom'); await p.close(); }
  if (want('base')) {
    const p = await open(); await start(p);
    await p.evaluate(() => {
      godMode = true; gold = 5000;
      const gn = gens[0], fy = gn.y + gn.h;
      // dig a gallery and build a row of rooms off it, then a second level
      const dig = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } };
      dig(gn.x - 60, fy + 6, 120, 14);
      dig(gn.x + 10, fy - 2, 6, 12);
      computeSupport();
      let k = 0;
      for (const id of ['hospital', 'mine', 'magazine', 'listen', 'pump']) { place(id, gn.x - 50 + k * 22, fy + 12, true); k++; }
      for (let x = gn.x - 58; x < gn.x + 58; x += 16) place('prop', x, fy + 8, true);
      window.__sapper.fast(60 * 50);
      for (let y = fy + 16; y < fy + 20; y++) for (let x = gn.x + 30; x < gn.x + 52; x++) if (!SOLID[g[y*W+x]] ) g[y * W + x] = 4;
      window.__sapper.fast(120);
      cam.y = fy - 40; clampCam();
    });
    await shot(p, 'base');
    await p.evaluate(() => { zoomAt(1.8, 195, 500); });
    await shot(p, 'base-zoom');
    await p.close();
  }
  if (want('barrage')) {
    const p = await open(); await start(p);
    await p.evaluate(() => { godMode = true; window.__sapper.fast(200); cam.y = -12; });
    for (let k = 0; k < 3; k++) {
      await p.evaluate(k => { const gx = gens[0].x; for (let n = 0; n < 4; n++) explode(gx - 30 + n * 16 + k * 5, surfOrig[gx] - 1 + (n & 1) * 3, 6 + n * 2, { fire: 0.6, shell: true }); for (let n = 0; n < 5; n++) spawnShell(n & 1 ? 'howitzer' : 'light', gx - 30 + n * 14); for (const s of shells) { s.y = 10 + Math.random() * 20; } window.__sapper.fast(3); }, k);
      await p.waitForTimeout(90 + k * 60);
      await p.screenshot({ path: OUT + 'barrage' + k + (useWebkit ? '-wk' : '') + '.png' });
    }
    await p.evaluate(() => { spawnShell('meteor', gens[0].x + 20); for (const s of shells) if (s.kind === 'meteor') { s.y = 0; s.x = gens[0].x - 10; } flares.push({ x: gens[0].x - 20, y: 8, vx: 0.02, life: 900 }); window.__sapper.fast(8); });
    await shot(p, 'meteor');
    await p.close();
  }
  if (want('deep')) {
    const p = await open(); await start(p);
    await p.evaluate(() => {
      godMode = true;
      const dig = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } };
      const x = gens[0].x;
      dig(x + 20, 80, 6, 300);
      for (const y of [300, 330, 360]) { dig(x - 30, y, 90, 6); place('prop', x - 10, y + 2, true); place('prop', x + 40, y + 2, true); }
      for (let y = 361; y < 366; y++) for (let xx = x - 30; xx < x - 8; xx++) g[y * W + xx] = 4;
      computeSupport();
      for (const d of diggers) { d.x = x + 5 + Math.floor(Math.random() * 30); d.y = 335; d.fx = d.x; d.fy = d.y; d.path = []; }
      const rl = relics[relics.length - 1]; window.__rl = rl;
      cam.y = 250; clampCam();
      window.__sapper.fast(30);
    });
    await shot(p, 'deep');
    await p.evaluate(() => { const rl = relics.find(r => r.y > 150) || relics[0]; const dig = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (g[y * W + x] !== 21) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } }; dig(rl.x - 20, rl.y - 3, 19, 6); dig(rl.x + 3, rl.y - 2, 12, 5); place('prop', rl.x - 10, rl.y - 1, true); zoomAt(1.7, 195, 400); cam.x = rl.x - 30; cam.y = rl.y - 60; clampCam(); window.__sapper.fast(20); });
    await shot(p, 'relic');
    await p.close();
  }
  if (want('battery')) {
    const p = await open(); await start(p);
    await p.evaluate(() => { godMode = true; const b = batteries[0]; const dig = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } }; dig(b.x + b.w + 3, b.y - 5, 40, 6); place('prop', b.x + b.w + 20, b.y - 3, true); zoomAt(1.6, 0, 400); cam.x = 0; cam.y = b.y - 70; clampCam(); window.__sapper.fast(20); });
    await shot(p, 'battery');
    await p.close();
  }
  if (want('flat')) { const p = await open(); await start(p); const d = await p.evaluate(() => { window.__sapper.fast(100); gfx.flat = true; gfx.render(); const u = gfx.canvas.toDataURL('image/png'); gfx.flat = false; return u; }); require('fs').writeFileSync(OUT + 'flat.png', Buffer.from(d.split(',')[1], 'base64')); await p.close(); }
  if (want('compare')) {
    // the old flat renderer and the new one, same daily seed, zoom 1, underground
    const grab = async q => { const p = await open(q); await p.evaluate(() => { startGame({ daily: true }); godMode = true; const gn = gens[0], fy = gn.y + gn.h; for (let y = fy + 24; y < fy + 30; y++) for (let x = gn.x - 40; x < gn.x + 50; x++) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } for (let y = fy; y < fy + 24; y++) for (let x = gn.x + 16; x < gn.x + 21; x++) { g[y * W + x] = 0; bgc[y * W + x] = bgc[y * W + x] || 1; } computeSupport(); place('prop', gn.x - 20, fy + 26, true); place('prop', gn.x + 34, fy + 26, true); window.__sapper.fast(200); cam.y = gn.y - 14; clampCam(); }); await p.waitForTimeout(500); const buf = await p.screenshot(); await p.close(); return buf.toString('base64'); };
    const a = await grab('&gl2d'), c = await grab('');
    const p = await b.newPage({ viewport: { width: 800, height: 880 }, deviceScaleFactor: 2 });
    await p.setContent(`<body style="margin:0;background:#111;color:#eee;font:16px monospace;display:flex;gap:20px;padding:0"><div><div style="padding:6px">BEFORE: flat renderer</div><img width=390 src="data:image/png;base64,${a}"></div><div><div style="padding:6px">AFTER: Three.js</div><img width=390 src="data:image/png;base64,${c}"></div></body>`);
    await p.waitForTimeout(300);
    await p.screenshot({ path: OUT + 'compare-zoom1.png' });
    console.log('shot compare-zoom1');
    await p.close();
  }
  if (want('perf')) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
    await p.goto(srv.url); await p.evaluate(() => localStorage.setItem('sapper.tut', '1')); await p.reload(); await p.waitForTimeout(500); await start(p);
    const r = await p.evaluate(() => new Promise(res => { const ts = []; let n = 0, last = performance.now(); const f = now => { ts.push(now - last); last = now; if (++n < 240) requestAnimationFrame(f); else { ts.sort((a, b) => a - b); res({ median: ts[120], p95: ts[228], info: gfx.info() }); } }; requestAnimationFrame(f); }));
    console.log('perf', JSON.stringify(r));
    await p.close();
  }
  console.log('ERRORS', errs.length, [...new Set(errs)].slice(0, 12));
  await b.close(); srv.close();
})();

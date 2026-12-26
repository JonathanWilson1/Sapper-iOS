// The dig-deeper loop: strata, the drill and its bits, gas, old workings, boon sets, the battery race, the relief hut.
// Prints PASS/FAIL per check and ends ALL PASSED. Screenshots go to /tmp/sapper-out/.
const { chromium } = require('playwright-core');
const path = require('path'),
  fs = require('fs');
const URL = 'file://' + path.join(__dirname, '..', 'web', 'index.html');
let fails = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`);
  if (!ok) fails++;
};
(async () => {
  fs.mkdirSync('/tmp/sapper-out', { recursive: true });
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const errs = [];
  const fresh = async (query = '') => {
    const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(() => {
      localStorage.setItem('sapper.tut', '1');
      localStorage.setItem('sapper.mute', '1');
    });
    await p.goto(URL + query);
    await p.waitForFunction(() => window.__sapper);
    await p.evaluate(() => {
      startGame();
      debugGod = true; // nothing dies while we poke at it
      game.nextEvent = game.harassAt = 1e9; // and no shelling
    });
    return p;
  };

  // ---- strata, ore, drill
  let p = await fresh();
  let r = await p.evaluate(() => {
    const tiers = [SKY + 20, SKY + 90, SKY + 180, SKY + 270, SKY + 360].map(y => +tierAt(y).toFixed(2));
    const ore = [SKY + 20, SKY + 90, SKY + 180, SKY + 270, SKY + 360].map(y => Math.round(tierLerp(ORE_TIER, tierAt(y))));
    const pace0 = drillPace(SKY + 180);
    up.drill = 2;
    const pace2 = drillPace(SKY + 180);
    up.drill = 0;
    // bore 20 rows of plain soil at two depths and time it
    const bore = y0 => {
      const d = drills[0];
      for (let y = y0 - 6; y < y0 + 40; y++) for (let x = d.x - 2; x < d.x + DRILL_W + 2; x++) g[y * W + x] = SOIL;
      for (let c = 0; c < DRILL_W; c++) g[d.y * W + d.x + c] = E;
      d.y = y0;
      for (let yy = y0; yy < y0 + 4; yy++) for (let c = 0; c < DRILL_W; c++) g[yy * W + d.x + c] = DRILL;
      gold = 100;
      d.rem = 0;
      d.work = 0;
      pressDrill(d);
      const rows = d.rem;
      let n = 0;
      while (d.rem && n < 60000) {
        window.__sapper.fast(1);
        n++;
      }
      return +(n / rows).toFixed(1); // ticks a row
    };
    const shallow = bore(SKY + 30),
      marl = bore(SKY + 170);
    up.drill = 3;
    const marlBits = bore(SKY + 230 - 60);
    up.drill = 0;
    return { tiers, ore, pace0, pace2, shallow, marl, marlBits, names: [SKY + 20, SKY + 180, SKY + 360].map(stratumName) };
  });
  check('strata run topsoil → the Glow with soft edges', r.tiers[0] === 0 && r.tiers[4] === 4 && r.tiers.every((t, k) => !k || t > r.tiers[k - 1]), r.tiers);
  check('ore pays more in every stratum', r.ore.every((v, k) => !k || v > r.ore[k - 1]) && r.ore[0] === 5 && r.ore[4] === 24, r.ore);
  check('the drill crawls in the marl without bits', r.marl > r.shallow * 4, { ticksPerRow: [r.shallow, r.marl] });
  check('drill bits win the speed back', r.marlBits < r.marl / 2.5, { marlBits3: r.marlBits });
  check('strata have names', r.names.join() === 'TOPSOIL,THE BLUE MARL,THE GLOW', r.names);
  r = await p.evaluate(() => {
    // on bedrock a tap is refused and costs nothing
    const d = drills[0];
    for (let c = 0; c < DRILL_W; c++) g[(d.y + 4) * W + d.x + c] = BED;
    gold = 50;
    d.rem = 0;
    pressDrill(d);
    return { gold, rem: d.rem };
  });
  check('a drill on bedrock refuses the tap and keeps your gold', r.gold === 50 && r.rem === 0, r);
  await p.close();

  // ---- gas
  p = await fresh();
  r = await p.evaluate(() => {
    let pockets = 0,
      shallow = 0;
    for (let i = 0; i < W * H; i++)
      if (g[i] === GAS) {
        pockets++;
        if (((i / W) | 0) - SKY < 120) shallow++;
      }
    window.__sapper.fast(600);
    let after = 0;
    for (let i = 0; i < W * H; i++) if (g[i] === GAS) after++;
    return { pockets, shallow, after, workings: workings.length, crates: workings.map(w => { let n = 0; for (let y = w.y; y < w.y + w.h; y++) for (let x = w.x; x < w.x + w.w; x++) if (g[y * W + x] === CRATE) n++; return n; }) };
  });
  check('the map has sealed gas pockets, none of them shallow', r.pockets > 150 && r.shallow === 0, { cells: r.pockets });
  check('sealed gas keeps (it only thins when open to the air)', r.after >= r.pockets * 0.97, { after: r.after });
  check('old workings are down there, with crates in them', r.workings >= 2 && r.crates.every(n => n >= 6), r);
  r = await p.evaluate(() => {
    // a cloud let go at the top of the base shaft sinks to the chamber floor
    const g0 = gens[0],
      fy = g0.y + GEN_H,
      sx = 37 + OX,
      top = surfOrig[34 + OX] + 6;
    releaseGas(sx, top, 60);
    let y0 = 0,
      n0 = 0;
    for (let i = 0; i < W * H; i++) if (g[i] === GAS && ((i / W) | 0) < fy + 2) { y0 += (i / W) | 0; n0++; }
    window.__sapper.fast(240);
    let y1 = 0,
      n1 = 0;
    for (let i = 0; i < W * H; i++) if (g[i] === GAS && ((i / W) | 0) < fy + 2) { y1 += (i / W) | 0; n1++; }
    return { made: n0, meanY0: y0 / n0, meanY1: y1 / Math.max(1, n1), left: n1, floor: fy };
  });
  check('released gas sinks down the shaft', r.made >= 40 && r.meanY1 > r.meanY0 + 6, r);
  r = await p.evaluate(() => {
    // a miner standing in gas goes down; with masks he does not
    const d = diggers.find(d => !d.down);
    const hx = gens[0].x + GEN_W + 5, hy = gens[0].y + GEN_H - 1;
    const stand = () => { d.x = hx; d.y = hy; d.fx = hx; d.fy = hy; d.path = []; d.target = -1; d.wait = 999; };
    stand();
    const fill = () => { stand(); for (let y = d.y - 3; y <= d.y; y++) for (let x = d.x - 2; x <= d.x + 2; x++) if (g[y * W + x] === E) g[y * W + x] = GAS; };
    let down = false;
    for (let k = 0; k < 40 && !down; k++) { fill(); window.__sapper.fast(5); down = !!d.down; }
    d.down = false; d.hp = 1; d.healing = 0;
    up.masks = 1;
    let down2 = false;
    for (let k = 0; k < 40 && !down2; k++) { fill(); window.__sapper.fast(5); down2 = !!d.down; }
    up.masks = 0;
    return { down, down2 };
  });
  check('gas downs a miner', r.down);
  check('gas masks keep him on his feet', !r.down2);
  r = await p.evaluate(() => {
    // fire flashes through a cloud
    const g0 = gens[0], y = g0.y + GEN_H - 1, x0 = g0.x + GEN_W + 2;
    for (let i = 0; i < W * (SKY + 100); i++) if (g[i] === GAS) g[i] = E;
    let n = 0;
    for (let x = x0 + 1; x < x0 + 9; x++) if (g[y * W + x] === E) { g[y * W + x] = GAS; n++; }
    gasBurnt = 0;
    g[y * W + x0] = FIRE; hp[y * W + x0] = 60;
    window.__sapper.fast(40);
    let left = 0;
    for (let i = 0; i < W * (SKY + 100); i++) if (g[i] === GAS) left++;
    return { n, left, gasBurnt };
  });
  check('fire flashes through gas', r.n >= 4 && r.left === 0 && r.gasBurnt >= r.n - 3, r);
  r = await p.evaluate(() => {
    // a pump vents it
    for (let i = 0; i < W * H; i++) if (g[i] === FIRE) g[i] = E;
    const g0 = gens[0], fy = g0.y + GEN_H;
    for (const d of diggers) { d.x = d.fx = gens[0].x - 6; d.wait = 9999; d.path = []; d.target = -1; d.down = false; d.hp = 1; }
    place('pump', g0.x + GEN_W + 4, fy - 2, true);
    const pm = pumps[pumps.length - 1];
    let n = 0;
    for (let y = pm.y - 4; y <= pm.y + 2; y++) for (let x = pm.x - 6; x < pm.x - 1; x++) if (g[y * W + x] === E) { g[y * W + x] = GAS; n++; }
    window.__sapper.fast(120);
    let left = 0;
    for (let y = pm.y - 6; y <= pm.y + 2; y++) for (let x = pm.x - 10; x < pm.x + 10; x++) if (g[y * W + x] === GAS) left++;
    return { n, left, vented: game.vented };
  });
  check('a pump vents gas', r.n >= 5 && r.left === 0 && r.vented >= r.n - 4, r);
  r = await p.evaluate(() => {
    // the GAS! event lands gas shells
    for (let i = 0; i < W * SKY * 3; i++) if (g[i] === GAS) g[i] = E;
    let before = 0;
    for (let i = 0; i < W * (SKY + 60); i++) if (g[i] === GAS) before++;
    EVENTS.find(e => e.id === 'gas').run();
    let peak = 0;
    for (let k = 0; k < 14; k++) {
      window.__sapper.fast(60);
      let n = 0;
      for (let i = 0; i < W * (SKY + 60); i++) if (g[i] === GAS) n++;
      peak = Math.max(peak, n);
    }
    return { before, peak, gens: gens.map(gn => Math.round(gn.hp)) };
  });
  check('a gas attack puts gas over your works and does not hurt generators', r.peak > r.before + 60 && r.gens[0] === 100, r);
  await p.close();

  // ---- boon sets
  p = await fresh();
  r = await p.evaluate(() => {
    const out = {};
    out.fams = PERKS.every(q => SETS[q.fam]);
    out.before = setBonus('ore');
    const v0 = (() => { const g0 = gold; const r0 = Math.random; mineOre(40, SKY + 20); return gold - g0; })();
    perks.rich = true;
    perks.salvage = true;
    out.after = setBonus('ore');
    out.dig = setBonus('dig');
    relics.length && 0;
    offerPerk();
    out.cards = [...document.querySelectorAll('#perkList button')].map(b => [b.dataset.perk, b.dataset.fam, b.querySelector('.fam').textContent]);
    out.state = state;
    takePerk(out.cards[0][0]);
    out.state2 = state;
    return out;
  });
  check('every boon belongs to a family', r.fams);
  check('two boons of a family complete its set', !r.before && r.after && !r.dig);
  check('boon cards say which set they build toward', r.cards.length === 3 && r.cards.every(c => c[1] && /TUNNEL RATS|PAY DIRT|FORTRESS/.test(c[2])), r.cards);
  check('choosing a boon resumes play', r.state === 'paused' && r.state2 === 'play');
  await p.close();

  // ---- battery race
  p = await fresh();
  r = await p.evaluate(() => {
    const out = {};
    window.__sapper.fast(120);
    const bt = batteries.find(q => q.side < 0 && !q.deep);
    const wx = bt.x + bt.w;
    // dig a pocket 20 cells from the pit and stand a miner in it
    const px0 = wx + 18, py = bt.y;
    for (let y = py - 3; y <= py; y++) for (let x = px0; x < px0 + 5; x++) { g[y * W + x] = E; prop[y * W + x] = 1; }
    const d = diggers[0];
    const hold = () => { d.x = px0 + 2; d.y = py; d.fx = d.x; d.fy = d.y; d.path = []; d.target = -1; d.wait = 999; d.hp = 1; d.down = false; };
    hold();
    window.__sapper.fast(30);
    out.alert = bt.alert;
    out.cm = bt.cm / 4;
    for (let k = 0; k < 40 && bt.alert; k++) { hold(); window.__sapper.fast(60); }
    out.blown = game.cmBlown;
    out.cool = bt.cool > 0;
    out.done1 = bt.done;
    // second go: open the wall while they are still counting
    bt.cool = 0;
    for (let y = py - 3; y <= py; y++) for (let x = wx; x < px0 + 5; x++) { g[y * W + x] = E; prop[y * W + x] = 1; }
    debugGod = true;
    d.down = false; d.dead = false;
    if (!diggers.includes(d)) diggers.push(d);
    const hold2 = () => { d.x = wx + 6; d.y = py; d.fx = d.x; d.fy = d.y; d.path = []; d.target = -1; d.wait = 999; d.hp = 1; d.down = false; };
    hold2();
    const s0 = soldiers.length;
    window.__sapper.fast(30);
    out.fuse = bt.fuse;
    out.garrison = soldiers.length - s0;
    const gold0 = gold;
    for (let k = 0; k < 8 && !bt.done; k++) window.__sapper.fast(60);
    out.done = bt.done;
    out.bat = game.bat;
    out.paid = gold - gold0;
    return out;
  });
  check('a miner near a battery starts the counter-mine clock', r.alert === 1 && r.cm >= 28 && r.cm <= 33, { alert: r.alert, secs: r.cm });
  check('too slow: the counter-mine goes off and they reset', r.blown === 1 && r.cool && !r.done1, r);
  check('breach: a charge is laid and the garrison comes out', r.fuse > 0 && r.garrison >= 1, { fuse: r.fuse, garrison: r.garrison });
  check('the battery blows and pays', r.done && r.bat === 1 && r.paid >= 100, r);
  await p.close();

  // ---- relief hut
  p = await fresh();
  r = await p.evaluate(() => {
    const out = {};
    const hut = rooms.find(q => q.kind === 'miners');
    for (let y = hut.y; y < hut.y + hut.h; y++) for (let x = hut.x; x < hut.x + hut.w; x++) g[y * W + x] = E;
    out.cost0 = ITEM.miners.cost;
    window.__sapper.fast(60 * 14);
    out.costFree = ITEM.miners.cost;
    gold = 0;
    out.placed = place('miners', gens[0].x - 30, gens[0].y + GEN_H - BAY_H / 2 + 0.5);
    out.costAfter = ITEM.miners.cost;
    window.__sapper.fast(60 * 30);
    out.huts = rooms.filter(q => q.kind === 'miners').length;
    out.sites = sites.length;
    return out;
  });
  check("lose every hut and the next one is free, once", r.cost0 === 100 && r.costFree === 0 && r.placed && r.costAfter === 100, r);
  await p.close();

  // ---- the Big Push
  p = await b.newPage({ viewport: { width: 390, height: 844 } });
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem('sapper.tut', '1'); localStorage.setItem('sapper.mute', '1'); });
  await p.goto(URL);
  await p.waitForFunction(() => window.__sapper);
  r = await p.evaluate(() => {
    startGame();
    debugGod = true;
    const out = { at: game.pushAt };
    game.t = game.pushAt - 13;
    game.nextEvent = game.t + 5;
    window.__sapper.fast(120);
    out.warned = game.pushWarned;
    out.held = game.nextEvent > game.pushAt;
    const s0 = game.shells || 0;
    window.__sapper.fast(60 * 12);
    out.pushes = game.pushes;
    let peak = 0, raid = 0;
    for (let k = 0; k < 10; k++) { window.__sapper.fast(60); peak = Math.max(peak, shells.length); raid = Math.max(raid, soldiers.length); }
    out.peak = peak; out.raid = raid;
    out.lull = game.nextEvent - game.t;
    out.next = game.pushAt - game.t;
    const g0 = gold;
    window.__sapper.fast(60 * 8);
    out.paid = gold - g0;
    return out;
  });
  check('the Big Push is announced, then lands', r.at === 150 && r.warned && r.held && r.pushes === 1 && r.raid >= 2, r);
  check('holding it pays, and a lull follows', r.paid >= 50 && r.lull > 10 && r.next > 120, { paid: r.paid, lull: Math.round(r.lull) });
  await p.close();

  // ---- Trench War: forward saps
  p = await b.newPage({ viewport: { width: 390, height: 844 } });
  p.on('pageerror', e => errs.push(e.message));
  await p.addInitScript(() => { localStorage.setItem('sapper.tut', '1'); localStorage.setItem('sapper.mute', '1'); });
  await p.goto(URL);
  await p.waitForFunction(() => window.__sapper);
  r = await p.evaluate(() => {
    startGame({ war: true, seed: 4242 });
    debugGod = true;
    const out = { saps: batteries.length, sap: batteries.every(q => q.sap), pushAt: game.pushAt };
    // pretend two rivals are in the war
    const sent = [];
    net.on = true; net.started = true; net.myId = 'me';
    net.players = { me: { name: 'ME', alive: true }, a: { name: 'A', alive: true }, b: { name: 'B', alive: true }, c: { name: 'C', alive: false } };
    const realSend = netSend;
    netSend = m => sent.push(m);
    blowBattery(batteries[0]);
    netSend = realSend;
    out.sent = sent.map(m => [m.t, m.to, m.kind]);
    out.won = !!game.won;
    out.tray = ATTACKS.filter(a => !a.hidden).map(a => a.id);
    net.on = false; net.started = false; net.pending = [];
    // and on the receiving end
    const h0 = gens[0].hp;
    debugGod = false;
    incomingAttack('mine', 'A', 0);
    let boom = 0;
    const ex = explode;
    explode = (...a) => { boom++; return ex(...a); };
    for (let k = 0; k < 6; k++) window.__sapper.fast(60);
    explode = ex;
    out.boom = boom; out.genLeft = gens.length ? Math.round(gens[0].hp) : 0; out.h0 = h0;
    return out;
  });
  check('a Trench War has two enemy saps and no Big Push', r.saps === 2 && r.sap, { saps: r.saps });
  check('blowing a sap mines every living rival, and is not a win', r.sent.length === 2 && r.sent.every(m => m[0] === 'attack' && m[2] === 'mine') && !r.won, r.sent);
  check('the mine cannot be bought from the tray', !r.tray.includes('mine') && r.tray.includes('gas'), r.tray);
  check('a mine under your line goes off beside a generator without killing it outright', r.boom >= 1 && r.genLeft > 0 && r.genLeft < r.h0, { hp: r.genLeft });
  await p.close();

  // ---- it draws, with and without WebGL
  for (const q of ['', '?nogl']) {
    p = await fresh(q);
    await p.evaluate(() => {
      const g0 = gens[0];
      releaseGas(g0.x - 8, g0.y, 90);
      cam.y = g0.y - 40;
    });
    await p.waitForTimeout(700);
    await p.screenshot({ path: `/tmp/sapper-out/gas${q ? '-nogl' : ''}.png` });
    await p.close();
  }
  check('no page errors', errs.length === 0, errs.slice(0, 3));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})();

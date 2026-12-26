// Trench War end to end: three players on one machine (host + 2 joiners) through the real PeerJS broker.
// Covers: join, start, snapshot flow (deltas, resync), attacks landing exactly once (paused target, lost message,
// duplicate), a dropped connection resuming as the same player, a player vanishing and being counted out,
// and how much time the network code takes per tick.
// Headless Chrome pauses rAF in background tabs, so the test steps each game by hand with __sapper.fast().
const { chromium } = require('playwright-core');
const serve = require('./serve');
const fs = require('fs');
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra !== '' ? '  — ' + extra : '')); };
(async () => {
  fs.mkdirSync('/tmp/sapper-out', { recursive: true });
  const web = await serve();
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const errs = [];
  const mk = async (name) => { const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name+': '+e.message)); await p.goto(web.url); await p.evaluate(n=>{ localStorage.setItem('sapper.tut','1'); localStorage.setItem('sapper.name', n); }, name); await p.reload(); await p.waitForTimeout(500); return p; };
  const host = await mk('JON'), a = await mk('DAVE'), c = await mk('MIKE');
  const all = [host, a, c];
  const tickAll = async (rounds, pages = all, n = 30) => { for (let k = 0; k < rounds; k++) { for (const p of pages) await p.evaluate(n => window.__sapper.fast(n), n); await host.waitForTimeout(250); } };
  const idOf = (page, name) => page.evaluate(n => Object.keys(window.__sapper.net.players).find(id => window.__sapper.net.players[id].name === n), name);
  const hits = () => host.evaluate(() => window.__sapper.game.hitsTaken || 0);

  // ---- join
  await host.click('#warBtn'); await host.click('#warHost');
  await host.waitForFunction(() => window.__sapper.net.code, null, { timeout: 20000 });
  const code = await host.evaluate(() => window.__sapper.net.code);
  for (const p of [a, c]) { await p.click('#warBtn'); await p.fill('#warCode', code); await p.click('#warJoin'); }
  await host.waitForFunction(() => Object.keys(window.__sapper.net.players).length === 3, null, { timeout: 30000 });
  await c.waitForFunction(() => Object.keys(window.__sapper.net.players).length === 3, null, { timeout: 10000 });
  check('join: three in the lobby', true, 'code ' + code + ', ' + await host.evaluate(() => Object.values(window.__sapper.net.players).map(p=>p.name).join(',')));

  // ---- start
  await host.click('#warStart');
  for (const p of [a, c]) await p.waitForFunction(() => window.__sapper.state === 'play', null, { timeout: 10000 });
  const same = await Promise.all(all.map(p => p.evaluate(() => { let x=0; const g=window.__sapper.g; for (let i=0;i<g.length;i+=97) x=(x*31+g[i])|0; return x; })));
  let mapDiff = '';
  if (!(same[0]===same[1] && same[1]===same[2])) {
    const gs = await Promise.all(all.map(p => p.evaluate(() => [Array.from(window.__sapper.g), game.t, tick])));
    const d = {}; let n = 0, ys = [];
    for (let i = 0; i < gs[0][0].length; i++) for (const k of [1, 2]) if (gs[0][0][i] !== gs[k][0][i]) { n++; const key = gs[0][0][i] + '>' + gs[k][0][i]; d[key] = (d[key] || 0) + 1; if (ys.length < 8) ys.push([i % 192, (i / 192) | 0]); }
    mapDiff = n + ' cells differ ' + JSON.stringify(d) + ' at ' + JSON.stringify(ys) + ' ticks ' + gs.map(x => x[2]).join('/');
  }
  check('start: everyone playing on the same map', same[0]===same[1] && same[1]===same[2], mapDiff);
  const late = await mk('LATE');
  await late.click('#warBtn'); await late.fill('#warCode', code); await late.click('#warJoin');
  await late.waitForFunction(() => /already started/.test(document.getElementById('warStatus').textContent), null, { timeout: 20000 }).catch(() => {});
  check('late joiner is told the war has started', /already started/.test(await late.textContent('#warStatus')), await late.textContent('#warStatus'));
  await late.close();

  // ---- snapshots
  await tickAll(8);
  const snaps = await a.evaluate(() => Object.values(window.__sapper.net.players).filter(p=>p.snap).map(p=>p.name+':'+p.snap.rows));
  check('snap: Dave has both rivals\' bunkers', snaps.length === 2, snaps.join(' '));
  const hostId = await idOf(a, 'JON'), daveId = await idOf(host, 'DAVE'), mikeId = await idOf(host, 'MIKE');
  // Dave opens Jon's page: Jon should start sending 6 a second instead of 1
  await a.click(`#warTabs button[data-page="${hostId}"]`);
  await host.waitForTimeout(1300);
  const before = await host.evaluate(() => ({ ...window.__sapper.net.perf, tick: window.__sapper.tick }));
  await host.evaluate(() => { for (let i = 0; i < 5; i++) window.__sapper.spawnShell('light', 70 + i * 10); });
  await tickAll(10, [host]);
  const after = await host.evaluate(() => ({ ...window.__sapper.net.perf, tick: window.__sapper.tick }));
  const sent = after.snaps - before.snaps, bytes = after.bytes - before.bytes, ticks = after.tick - before.tick;
  check(`snap: a watched bunker sends one every 10 ticks (6 a second)`, Math.abs(sent - ticks / 10) <= 2, `${ticks} ticks, ${sent} snapshots, ${after.fulls - before.fulls} full, avg ${Math.round(bytes / sent)} bytes of cells each`);
  await host.waitForTimeout(600);
  const match = async () => { await host.evaluate(() => { net.snapTick = -1e9; netTick(); }); await host.waitForTimeout(700);
    const h = await host.evaluate(() => { let x = 0; for (let i = 0; i < net.last.length; i++) x = (x * 31 + net.last[i]) | 0; return x; });
    const d = await a.evaluate(id => { const gr = net.players[id].grid; let x = 0; for (let i = 0; i < gr.length; i++) x = (x * 31 + gr[i]) | 0; return x; }, hostId);
    return h === d; };
  check('snap: Dave\'s copy of Jon\'s bunker matches cell for cell after shelling', await match());
  // a snapshot goes missing: Dave must notice, ask for a full one and end up correct again
  const needs0 = await a.evaluate(() => net.perf.needs), fulls0 = await host.evaluate(() => net.perf.fulls);
  await host.evaluate(() => { net.seq++; explode(96, 60, 10, 3); window.__sapper.fast(12); });
  await host.waitForTimeout(800);
  for (let k = 0; k < 16; k++) { await host.evaluate(() => window.__sapper.fast(15)); await host.waitForTimeout(250); }
  check('snap: a lost snapshot is noticed and repaired by a full one', (await a.evaluate(() => net.perf.needs)) > needs0 && (await host.evaluate(() => net.perf.fulls)) > fulls0 && await match());
  // Jon's link to Dave backs up: snapshots for Dave are skipped (not queued), and he catches up once it clears
  await host.evaluate(id => { const cn = net.conns.find(x => x.pid === id); Object.defineProperty(cn, 'bufferSize', { get: () => 1, configurable: true }); }, daveId);
  const skip0 = await host.evaluate(() => net.perf.skipped), daveN0 = await a.evaluate(id => net.players[id].snap.n, hostId);
  await host.evaluate(() => { explode(120, 62, 9, 3); window.__sapper.fast(40); });
  await host.waitForTimeout(600);
  const skipped = (await host.evaluate(() => net.perf.skipped)) - skip0, heldBack = (await a.evaluate(id => net.players[id].snap.n, hostId)) === daveN0;
  await host.evaluate(id => { delete net.conns.find(x => x.pid === id).bufferSize; }, daveId);
  for (let k = 0; k < 16; k++) { await host.evaluate(() => window.__sapper.fast(15)); await host.waitForTimeout(250); }
  check('snap: a backed-up link gets snapshots skipped, then catches up', skipped >= 3 && heldBack && await match(), `${skipped} skipped`);
  // between snapshots a falling shell keeps moving on Dave's screen instead of sitting still
  await host.evaluate(() => { window.__sapper.spawnShell('light', 90); window.__sapper.fast(25); });
  await a.waitForFunction(id => net.players[id].view.shells.length > 0, hostId, { timeout: 3000 }).catch(() => {});
  const glide = await a.evaluate(id => { const v = net.players[id].view; if (!v.shells.length) return null; smoothView(v, v.at + 10); const y0 = v.shells[0].y; smoothView(v, v.at + 90); return +(v.shells[0].y - y0).toFixed(1); }, hostId);
  check('smooth: a rival\'s shell moves between snapshots', glide > 1, `${glide} cells in 80 ms with no new snapshot`);
  await host.evaluate(() => window.__sapper.fast(240));
  await host.waitForTimeout(400);
  await a.evaluate(() => { for (let i = 0; i < 30; i++) render(); });
  await a.screenshot({ path: '/tmp/sapper-out/war-rival.png' });

  // ---- attacks: exactly once
  await a.evaluate(() => { window.__sapper.gold = 5000; });
  await a.click('#atkTray .item[data-atk="barrage"]');
  await host.waitForFunction(() => (window.__sapper.game.hitsTaken || 0) === 1, null, { timeout: 5000 }).catch(() => {});
  await a.waitForFunction(() => net.pending.length === 0, null, { timeout: 5000 }).catch(() => {});
  check('attack: lands once and is acknowledged', (await hits()) === 1 && (await a.evaluate(() => net.pending.length)) === 0);
  // the same message arriving again (a re-send that crossed with the ack) must not fire twice
  await a.evaluate(() => net.conns[0].send({ t: 'attack', to: net.view, kind: 'barrage', lv: 0, n: net.atkN, from: net.myId }));
  await host.waitForTimeout(1200);
  check('attack: a duplicate is ignored', (await hits()) === 1);
  // target has the pause menu (or the shop) open: the attack waits and lands on resume — it used to vanish
  await host.evaluate(() => pause());
  await a.waitForTimeout(2600);
  await a.click('#atkTray .item[data-atk="heavy"]');
  await host.waitForTimeout(1500);
  const whilePaused = await hits();
  await host.evaluate(() => { resume(); window.__sapper.fast(2); });
  check('attack: sent at a paused player lands when they resume', whilePaused === 1 && (await hits()) === 2, `while paused ${whilePaused}, after ${await hits()}`);
  // the message is lost on the way: it is re-sent until acknowledged, and still lands once
  await a.waitForTimeout(2600);
  await a.evaluate(() => { const cn = net.conns[0], real = cn.send.bind(cn); let dropped = 0; cn.send = m => { if (m && m.t === 'attack' && !dropped++) return; real(m); }; });
  await a.click('#atkTray .item[data-atk="raid"]');
  await host.waitForTimeout(1000);
  const lostFirst = await hits();
  await host.waitForFunction(() => (window.__sapper.game.hitsTaken || 0) === 3, null, { timeout: 8000 }).catch(() => {});
  await host.waitForTimeout(3500);
  check('attack: a lost message is re-sent and lands once', lostFirst === 2 && (await hits()) === 3 && (await a.evaluate(() => net.pending.length)) === 0, `resent ${await a.evaluate(() => net.perf.resent)}`);
  await tickAll(4);
  await a.evaluate(() => { for (let i = 0; i < 5; i++) render(); });
  await a.screenshot({ path: '/tmp/sapper-out/war-impact.png' });

  // ---- a dropped connection: Mike's link dies, he shows NO SIGNAL, then resumes as the same player
  await c.evaluate(() => net.conns[0].close());
  await host.waitForFunction(id => net.players[id].away === true, mikeId, { timeout: 8000 }).catch(() => {});
  const sawAway = await host.evaluate(id => net.players[id].away === true, mikeId);
  const daveSawAway = await a.waitForFunction(id => net.players[id].away === true, mikeId, { timeout: 3000 }).then(() => true, () => false);
  await host.waitForFunction(id => net.players[id].away === false, mikeId, { timeout: 15000 }).catch(() => {});
  await c.waitForFunction(() => net.link === 'ok', null, { timeout: 5000 }).catch(() => {});
  const st = await host.evaluate(id => ({ away: net.players[id].away, alive: net.players[id].alive, n: Object.keys(net.players).length }), mikeId);
  check('drop: host and Dave see Mike lose signal', sawAway && daveSawAway);
  check('resume: Mike reconnects as the same player, still alive', st.away === false && st.alive && st.n === 3 && (await c.evaluate(() => net.link)) === 'ok', JSON.stringify(st));
  // and the war still works through the new connection: Mike attacks Jon, Dave sees Mike's bunker update
  const mikeSnapBefore = await a.evaluate(id => net.players[id].snap.n, mikeId);
  await c.evaluate(() => { window.__sapper.gold = 5000; });
  await c.click(`#warTabs button[data-page="${hostId}"]`);
  await c.waitForTimeout(300);
  await c.click('#atkTray .item[data-atk="barrage"]');
  await host.waitForFunction(() => (window.__sapper.game.hitsTaken || 0) === 4, null, { timeout: 6000 }).catch(() => {});
  await tickAll(4);
  check('resume: attacks and snapshots flow again after reconnecting', (await hits()) === 4 && (await a.evaluate(id => net.players[id].snap.n, mikeId)) > mikeSnapBefore);

  // ---- timing: what the network code costs inside a game tick / per message
  const perf = await Promise.all(all.map(p => p.evaluate(() => ({ ...net.perf }))));
  const worst = Math.max(...perf.map(p => p.snapMax)), worstRx = Math.max(...perf.map(p => p.rxMax)), worstSnapRx = Math.max(...perf.map(p => p.rxSnapMax));
  const avg = perf[0].snapMs / perf[0].snaps;
  const rivalMs = await a.evaluate(() => { const t0 = performance.now(); for (let i = 0; i < 40; i++) render(); return (performance.now() - t0) / 40; });
  const ownMs = await host.evaluate(() => { setView('me'); const t0 = performance.now(); for (let i = 0; i < 40; i++) render(); return (performance.now() - t0) / 40; });
  check('timing: building a snapshot stays small', worst < 4 && avg < 1.5, `host avg ${avg.toFixed(2)} ms, worst ${worst.toFixed(2)} ms (any phone)`);
  const avgRx = perf[1].rxSnapMs / perf[1].rxSnaps;
  check('timing: taking in a snapshot stays small', avgRx < 1 && worstSnapRx < 8, `Dave avg ${avgRx.toFixed(2)} ms over ${perf[1].rxSnaps}, worst ${worstSnapRx.toFixed(2)} ms (a whole-bunker one); worst of any message ${worstRx.toFixed(2)} ms (the one-off start message builds the map)`);
  check('timing: drawing a rival costs about the same as drawing your own bunker', rivalMs < ownMs * 1.6 + 2, `rival ${rivalMs.toFixed(2)} ms, own ${ownMs.toFixed(2)} ms`);
  console.log('perf per phone', JSON.stringify(perf.map(p => ({ snaps: p.snaps, fulls: p.fulls, kb: +(p.bytes / 1024).toFixed(1), skipped: p.skipped, needs: p.needs }))));

  // ---- hostile or broken peers (everything a phone receives is untrusted)
  // 1. snapshot bands must run top to bottom without overlap; and no more than ~12 snapshots a second per sender
  const bandsOk = await a.evaluate(id => {
    const mk = list => { const b = new Uint8Array(list.length * 10), dv = new DataView(b.buffer); list.forEach(([y, n], k) => { dv.setUint16(k * 10, y, true); dv.setUint16(k * 10 + 2, n, true); dv.setUint32(k * 10 + 4, 2, true); b[k * 10 + 8] = 1; b[k * 10 + 9] = 1; }); return b; };
    const p = net.players[id];
    return { overlap: applyBands(p, mk([[0, H], [0, H]])), backwards: applyBands(p, mk([[50, 2], [10, 2]])), touching: applyBands(p, mk([[10, 2], [11, 2]])), fine: applyBands(p, mk([[10, 2], [12, 2]])) };
  }, hostId);
  check('untrusted: overlapping or out-of-order snapshot bands are refused', bandsOk.overlap === false && bandsOk.backwards === false && bandsOk.touching === false && bandsOk.fine === true, JSON.stringify(bandsOk));
  const flood = await a.evaluate(id => { const p = net.players[id]; p.snapLim = null; let got = 0; for (let i = 0; i < 60; i++) { onNet({ t: 'snap', from: id, n: 900000 + i, full: 0, rle: new ArrayBuffer(0), ent: {} }, net.conns[0]); if (p.snap.n === 900000 + i) got++; } return got; }, hostId);
  check('untrusted: a flood of snapshots is cut off (24 at once, then 12 a second)', flood === 24, `${flood} of 60 taken`);
  const relayedSnaps = await (async () => {
    await c.evaluate(() => { window.__snaps = 0; net.conns[0].on('data', m => { if (m && m.t === 'snap' && m.n >= 800000) window.__snaps++; }); });
    await a.evaluate(() => { for (let i = 0; i < 60; i++) net.conns[0].send({ t: 'snap', from: net.myId, n: 800000 + i, full: 0, rle: new ArrayBuffer(0), ent: {} }); });
    await c.waitForTimeout(1500); return c.evaluate(() => window.__snaps); })();
  check('untrusted: the host relays no more than the limit', relayedSnaps >= 1 && relayedSnaps <= 30, `${relayedSnaps} of 60 relayed`);
  // 2. a repeat hello on a connection that is already a player changes nothing
  await a.evaluate(() => { net.conns[0].send({ t: 'hello', from: net.myId, name: 'EVIL', key: 'zzzzzzzzzzzzzzzz' }); net.conns[0].send({ t: 'hello', from: net.myId, name: 'EVIL', key: net.key }); });
  await host.waitForTimeout(1000);
  const bound = await host.evaluate(id => ({ conns: net.conns.filter(x => x.pid === id).length, n: Object.keys(net.players).length, name: net.players[id].name, away: !!net.players[id].away, keys: net.keys.size }), daveId);
  check('untrusted: a repeat hello cannot rebind or orphan a player', bound.conns === 1 && bound.n === 3 && bound.name === 'DAVE' && !bound.away && bound.keys === 2 && (await a.evaluate(() => net.link)) === 'ok', JSON.stringify(bound));
  await host.evaluate(() => { debugGod = true; }); // Jon must survive the test's own bombardment
  // 3. attacks queued for a paused player: at most 3 per sender, unacknowledged beyond that, and they land one at a time
  await tickAll(2);
  const q = await host.evaluate(id => { net.inbox.length = 0; pause(); const cn = net.conns.find(x => x.pid === id), p = net.players[id]; const acks = []; const real = cn.send.bind(cn); cn.send = m => { if (m && m.t === 'ack') acks.push(m.n); real(m); };
    for (let i = 0; i < 8; i++) { p.atkLim = null; onNet({ t: 'attack', to: net.myId, kind: 'tunnel', lv: 0, n: 700000 + i }, cn); } cn.send = real;
    return { queued: net.inbox.length, acks: acks.length, hits: game.hitsTaken || 0 }; }, daveId);
  const land = [];
  await host.evaluate(() => { resume(); window.__sapper.fast(3); }); land.push(await hits() - q.hits);
  await host.evaluate(() => window.__sapper.fast(3)); land.push(await hits() - q.hits);
  await host.waitForTimeout(2100); await host.evaluate(() => window.__sapper.fast(3)); land.push(await hits() - q.hits);
  await host.waitForTimeout(2100); await host.evaluate(() => window.__sapper.fast(3)); land.push(await hits() - q.hits);
  await host.waitForTimeout(2100); await host.evaluate(() => window.__sapper.fast(3)); land.push(await hits() - q.hits);
  check('untrusted: the paused queue is capped per sender, the overflow is not acknowledged', q.queued === 3 && q.acks === 3, JSON.stringify(q));
  check('untrusted: queued attacks land one at a time, not all at once', land.join(',') === '1,1,2,3,3', 'landed so far after each step: ' + land.join(','));
  // 4. notices about other people's fights: rate-limited per sender, memory bounded, and the host limits what it relays
  const notes = await c.evaluate(({ dave, jon }) => { const p = net.players[dave]; p.noteLim = null; let shown = 0; const real = toast; toast = m2 => { if (/ sent /.test(m2)) shown++; real(m2); };
    for (let i = 0; i < 300; i++) onNet({ t: 'attack', from: dave, to: jon, kind: 'barrage', lv: 0, n: 600000 + i }, net.conns[0]); toast = real;
    for (let i = 0; i < 300; i++) atkMark(p, 'x:' + i);
    return { shown, remembered: p.atkSeen.size }; }, { dave: daveId, jon: hostId });
  check('untrusted: bystander notices are rate-limited and the repeat list stays small', notes.shown === 3 && notes.remembered === 64, JSON.stringify(notes));
  await c.evaluate(() => { window.__atk = 0; net.conns[0].on('data', m => { if (m && m.t === 'attack' && m.n >= 500000) window.__atk++; }); });
  await a.evaluate(jon => { for (let i = 0; i < 40; i++) net.conns[0].send({ t: 'attack', from: net.myId, to: jon, kind: 'barrage', lv: 0, n: 500000 + i }); net.conns[0].send({ t: 'attack', from: net.myId, to: jon, kind: 'nuke', lv: 0, n: 499999 }); }, hostId);
  await c.waitForTimeout(1500);
  const relayedAtk = await c.evaluate(() => window.__atk);
  check('untrusted: the host relays only a gun\'s worth of attack messages', relayedAtk >= 1 && relayedAtk <= 6, `${relayedAtk} of 41 relayed`);
  // 5. mines are free (earned by blowing a sap), so a peer gets only as many as there are saps: 2 per rival, re-sends not double-counted
  const mines = await host.evaluate(id => { net.inbox.length = 0; const cn = net.conns.find(x => x.pid === id), p = net.players[id]; p.mineGot = null; p.atkSeen = null; const acks = []; const real = cn.send.bind(cn); cn.send = m => { if (m && m.t === 'ack') acks.push(m.n); real(m); };
    const h0 = game.hitsTaken || 0; const send = n => { p.atkLim = null; p.relayLim = null; net.inboxAt = 0; onNet({ t: 'attack', to: net.myId, kind: 'mine', lv: 0, n }, cn); };
    for (let i = 0; i < 10; i++) send(800000 + i); send(800000); send(0); cn.send = real;
    return { landed: (game.hitsTaken || 0) - h0, acks: acks.length, distinct: new Set(acks).size }; }, daveId);
  check('untrusted: a peer cannot send more mines than there are saps', mines.landed === 2 && mines.distinct === 2 && mines.acks === 3, JSON.stringify(mines));
  await c.evaluate(() => { window.__mine = 0; net.conns[0].on('data', m => { if (m && m.t === 'attack' && m.kind === 'mine' && m.n >= 810000) window.__mine++; }); });
  await host.evaluate(id => { const p = net.players[id]; p.mineRelay = null; p.relayLim = null; }, daveId);
  await a.evaluate(mike => { for (let i = 0; i < 4; i++) net.conns[0].send({ t: 'attack', from: net.myId, to: mike, kind: 'mine', lv: 0, n: 810000 + i }); }, mikeId);
  await c.waitForTimeout(1200);
  const relayedMines = await c.evaluate(() => window.__mine);
  check('untrusted: the host passes on no more mines than there are saps', relayedMines === 2, `${relayedMines} of 4 relayed`);
  await tickAll(14); // let everyone resync after the junk snapshots
  check('untrusted: the war carries on normally afterwards', await a.evaluate(id => net.players[id].sn > 0 && net.players[id].sn < 100000, hostId) && errs.length === 0);

  await host.evaluate(() => { debugGod = false; });
  // ---- Mike loses -> others told
  await c.evaluate(() => { for (const gn of [...window.__sapper.gens]) gn.hp = -1; window.__sapper.fast(5); });
  await host.waitForFunction(id => net.players[id].alive === false, mikeId, { timeout: 5000 }).catch(() => {});
  check('dead: Jon sees Mike\'s line fall', await host.evaluate(id => net.players[id].alive === false, mikeId));

  // ---- Dave's phone vanishes (no goodbye): NO SIGNAL after the quiet period, out after the grace period, Jon wins
  await host.evaluate(() => { net.cfg.quiet = 3000; net.cfg.grace = 4000; });
  await a.context().close();
  await host.waitForFunction(id => net.players[id].away || net.players[id].left, daveId, { timeout: 12000 }).catch(() => {});
  const goneAway = await host.evaluate(id => !!(net.players[id].away || net.players[id].left), daveId);
  await host.waitForFunction(id => net.players[id].left === true, daveId, { timeout: 12000 }).catch(() => {});
  check('vanish: Dave is marked NO SIGNAL, then out', goneAway && await host.evaluate(id => net.players[id].left === true && net.players[id].alive === false, daveId));
  check('vanish: Jon is declared the winner', await host.evaluate(() => checkWinner.done === true && /YOU WIN/.test(document.getElementById('banner').textContent)), await host.evaluate(() => document.getElementById('banner').textContent.trim().slice(0, 60)));
  await host.screenshot({ path: '/tmp/sapper-out/war-host.png' });

  // ---- the host goes back to the menu: Mike is told at once
  await host.evaluate(() => toMenu());
  await c.waitForFunction(() => net.link === 'gone', null, { timeout: 5000 }).catch(() => {});
  check('host leaves: the others are told straight away', (await c.evaluate(() => net.link)) === 'gone');

  console.log('ERRORS', errs);
  console.log(fails || errs.length ? `FAILED (${fails} checks, ${errs.length} page errors)` : 'ALL PASSED');
  await b.close(); web.close();
  process.exit(fails || errs.length ? 1 : 0);
})();

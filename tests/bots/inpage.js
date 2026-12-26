// Runs inside the game page (injected by harness.js). Scripted players that drive SAPPER through the same
// globals a finger would end up calling: dig marks, place(), buyUpgrade(), pressDrill(), overcharge(), takePerk().
// Each bot's think() runs once per game second. BOT.log collects what the design review needs.
(() => {
  const B = (window.BOT = {});
  // no frames are drawn in a bot run, so there is nothing to make a share card or GIF from
  window.buildShareGif = window.buildShareCard = window.grabScreen = () => {};
  const L = (B.log = { series: [], acts: {}, actTimes: [], firsts: {}, dmg: {}, lost: [], notes: [] });
  let cause = 'other';
  const first = (k, v) => {
    if (L.firsts[k] === undefined) L.firsts[k] = v === undefined ? +game.t.toFixed(1) : v;
  };
  B.first = first;
  const act = k => {
    L.acts[k] = (L.acts[k] || 0) + 1;
    L.actTimes.push(game.t);
  };
  B.act = act;

  // --- attribute generator damage to what caused it
  const wrapCause = (name, c) => {
    const f = window[name];
    if (typeof f !== 'function') return;
    window[name] = function () {
      const p = cause;
      cause = c;
      try {
        return f.apply(this, arguments);
      } finally {
        cause = p;
      }
    };
  };
  for (const [n, c] of [
    ['updateShells', 'shell'],
    ['updateSoldiers', 'raid/tunnel'],
    ['updateGens', 'flood/overcharge'],
    ['updateBodies', 'rockfall'],
    ['updateDeep', 'dud/deep'],
    ['updateRooms', 'magazine'],
    ['updateHazards', 'hazard'],
  ])
    wrapCause(n, c);
  const ex0 = explode;
  let lastR = 0;
  window.explode = function (x, y, r, o) {
    lastR = r;
    return ex0(x, y, r, o);
  };
  const hg0 = hurtGen;
  window.hurtGen = function (gn, dmg) {
    if (gn) {
      let c = cause;
      if (c === 'shell') c = lastR >= 45 ? 'giant meteor' : lastR >= 30 ? 'meteor' : lastR >= 20 ? 'buster' : lastR >= 12 ? 'heavy shell' : 'shell';
      L.dmg[c] = (L.dmg[c] || 0) + dmg;
      gn._last = c;
    }
    return hg0(gn, dmg);
  };
  const recent = [];
  const ex1 = window.explode;
  window.explode = function (x, y, r, o) {
    recent.push([tick, x, y, r]);
    if (recent.length > 40) recent.shift();
    return ex1(x, y, r, o);
  };
  L.minerDown = {};
  B.casualties = () => {
    for (const d of diggers)
      if (d.down && !d._seen) {
        d._seen = true;
        const t = g[d.y * W + d.x];
        const c = recent.some(e => tick - e[0] < 200 && Math.hypot(e[1] - d.x, e[2] - d.y) < e[3] * 1.3)
          ? 'blast'
          : typeof GAS !== 'undefined' && [d.y * W + d.x, d.y * W + d.x - 1, d.y * W + d.x + 1, d.y * W + d.x - W].some(i => g[i] === GAS)
            ? 'gas'
            : t === WATER
            ? 'water'
            : t === FIRE
              ? 'fire'
              : 'buried/other';
        L.minerDown[c] = (L.minerDown[c] || 0) + 1;
      }
  };
  const dg0 = destroyGen;
  window.destroyGen = function (gn) {
    L.lost.push({ t: +game.t.toFixed(0), by: gn._last || 'unknown', left: gens.length - 1 });
    return dg0(gn);
  };

  // --- helpers
  const O = OX;
  const diggable = i => DIGT[g[i]] > 0;
  B.markRect = (x0, y0, w, h) => {
    let n = 0;
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) {
        if (!inB(x, y) || x < 1 || x > W - 2) continue;
        const i = y * W + x;
        zone[i] = 1;
        if (diggable(i) && !mark[i]) {
          mark[i] = 1;
          n++;
        }
      }
    return n;
  };
  // open cells the crew can actually stand in (flood from a miner or the hut)
  B.reach = () => {
    const seen = new Uint8Array(W * H),
      q = [];
    const hut = rooms.find(r => r.kind === 'miners');
    const s = diggers.find(d => !d.down) || (hut && { x: hut.x + 2, y: hut.y + hut.h - 1 });
    if (!s) return seen;
    const under = n => ((n / W) | 0) > surfOrig[n % W] + 3; // the open sky doesn't count: nobody tunnels from no man's land
    q.push(s.y * W + s.x);
    seen[q[0]] = 1;
    for (let qi = 0; qi < q.length; qi++) {
      const c = q[qi],
        cx = c % W;
      for (const n of [c - 1, c + 1, c - W, c + W]) {
        if (n < 0 || n >= W * H || seen[n]) continue;
        if ((n === c - 1 && cx === 0) || (n === c + 1 && cx === W - 1)) continue;
        if (!walkable(n) || !under(n)) continue;
        seen[n] = 1;
        q.push(n);
      }
    }
    return seen;
  };
  // mark a 3-tall gallery from the nearest reachable open cell to (tx,ty), through anything diggable (rock costs more)
  B.tunnelTo = (tx, ty, tall = 5) => {
    const seen = B.reach();
    const dist = new Float64Array(W * H).fill(1e9),
      prev = new Int32Array(W * H).fill(-1);
    const start = ty * W + tx;
    const under = n => ((n / W) | 0) > surfOrig[n % W] + 3;
    // Dijkstra with small buckets (costs 1 soil / 6 rock / 0.2 open)
    const buckets = [];
    const push = (i, d) => {
      const b = Math.floor(d * 5);
      if (!(b >= 0 && b < 30000)) return; // too far to be worth it (and keeps the bucket list small)
      (buckets[b] = buckets[b] || []).push(i);
    };
    if (!inB(tx, ty)) return 0;
    dist[start] = 0;
    push(start, 0);
    let end = -1;
    for (let b = 0; b < buckets.length && end < 0; b++) {
      const arr = buckets[b];
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const c = arr[k];
        if (Math.floor(dist[c] * 5) !== b) continue;
        if (seen[c]) {
          end = c;
          break;
        }
        const cx = c % W;
        for (const n of [c - 1, c + 1, c - W, c + W]) {
          if (n < 0 || n >= W * H) continue;
          if ((n === c - 1 && cx === 0) || (n === c + 1 && cx === W - 1)) continue;
          const t = g[n];
          let cost;
          if (!SOLID[t]) cost = t === WATER ? 3 : 0.2;
          else if (DIGT[t]) cost = t === ROCK ? 6 : t === CONC ? 8 : t === GOLD ? 0.6 : 1;
          else continue;
          if (!under(n)) continue;
          if (n === c - W || n === c + W) cost *= 1.15;
          const nd = dist[c] + cost;
          if (nd < dist[n]) {
            dist[n] = nd;
            prev[n] = c;
            push(n, nd);
          }
        }
      }
    }
    if (end < 0) return 0;
    let n = 0;
    for (let p = end; p !== -1; p = prev[p]) {
      const x = p % W,
        y = (p / W) | 0;
      n += B.markRect(x, y - tall + 1, 1, tall);
      if (n > 4000) break;
    }
    return n;
  };
  // drop a prop where a dug gallery has a long unbraced roof
  B.propUp = (max = 1) => {
    let placed = 0;
    if (gold < ITEM.prop.cost + 5) return 0;
    const seen = B.reach();
    for (let y = SKY + 4; y < H - 4 && placed < max; y += 1)
      for (let x = 4; x < W - 4 && placed < max; x += 2) {
        const i = y * W + x;
        if (!seen[i] || sup[i] || prop[i]) continue;
        // an open cell with unsupported soil right above it
        const a = g[i - W];
        if ((a === SOIL || a === GRASS) && !sup[i - W] && zone[i]) {
          let run = 0;
          while (run < 12 && !SOLID[g[i + run]] && zone[i + run]) run++;
          if (run >= 6 && place('prop', x + Math.min(4, run >> 1), y)) {
            placed++;
            act('prop');
          }
        }
      }
    return placed;
  };
  B.buy = id => {
    const u = UPGRADES.find(u => u.id === id),
      c = u && u.costs[up[id]];
    if (c === undefined || gold < c) return false;
    state = 'paused';
    buyUpgrade(id);
    state = 'play';
    act('upgrade:' + id);
    first('upgrade');
    return true;
  };
  B.room = (id, cx, cy) => {
    if (gold < ITEM[id].cost) return false;
    const ok = place(id, cx, cy);
    if (ok) {
      act('build:' + id);
      first('build:' + id);
    }
    return ok;
  };
  B.drill = () => {
    const d = drills[0];
    if (d && d.slow && typeof drillPace === 'function') B.buy('drill');
    if (!d || d.rem || gold < DRILL_COST + 5 || d.y + 6 >= H - 5) return false;
    pressDrill(d);
    act('drill');
    return true;
  };
  B.overchargeAll = () => {
    for (const gn of gens)
      if (!gn.oc && !gn.cool && gn.hp > gn.max * 0.6) {
        overcharge(gn);
        act('overcharge');
      }
  };
  B.genRow = () => {
    // next generator bay in a neat row either side of the first, 32 apart
    const g0 = gens[0];
    if (!g0) return false;
    const fy = g0.y + GEN_H,
      cy = fy - BAY_H / 2 + 0.5;
    const taken = x => gens.some(o => Math.abs(o.x + o.w / 2 - x) < 30) || sites.some(s => Math.abs((s.x0 + s.x1) / 2 - x) < 30);
    for (let k = 1; k < 6; k++)
      for (const s of [1, -1]) {
        const cx = g0.x + GEN_W / 2 + s * 32 * k;
        if (cx < 14 || cx > W - 14 || taken(cx)) continue;
        if (B.room('gen', cx, cy)) return true;
      }
    return false;
  };
  B.goldCells = (maxD, yMax) => {
    // unmarked ore near open ground
    const seen = B.reach(),
      out = [];
    for (let y = SKY; y < Math.min(H - 4, yMax || H); y++)
      for (let x = 2; x < W - 2; x++) {
        const i = y * W + x;
        if (g[i] !== GOLD || mark[i]) continue;
        out.push(i);
      }
    return out;
  };

  const PERK_PREF = {
    def: ['shelter', 'plate', 'flak', 'salvage', 'crew', 'shift', 'rich', 'deep', 'lucky', 'cool', 'timber', 'rations'],
    eco: ['rich', 'salvage', 'lucky', 'shift', 'crew', 'deep', 'cool', 'flak', 'shelter', 'plate', 'timber', 'rations'],
  };
  B.pickPerk = pref => {
    const btns = [...document.querySelectorAll('#perkList button')];
    if (!btns.length) return;
    // whatever choose-one screens exist, pick by preference list then first
    const ids = btns.map(b => b.dataset.perk || b.dataset.pick || b.dataset.id);
    let pick = ids[0];
    for (const p of PERK_PREF[pref] || PERK_PREF.def)
      if (ids.includes(p)) {
        pick = p;
        break;
      }
    first('boon');
    act('boon');
    L.notes.push(`${game.t.toFixed(0)}s boon ${pick} of [${ids.join(',')}]`);
    takePerk(pick);
  };

  // --- the bots
  const base = () => {
    const g0 = gens[0];
    return g0 ? { g0, fy: g0.y + GEN_H, cx: g0.x + GEN_W / 2 } : null;
  };
  const S = {}; // per-run bot memory
  const BOTS = {
    idle() {},
    // sits tight: seals the shaft and the chamber roof with concrete, armour, hospital. Never digs.
    turtle(t) {
      const b = base();
      if (!b) return;
      if (!S.sealed && gold >= 60) {
        S.sealed = true;
        drawMode = true;
        const s34 = surfOrig[34 + O];
        for (let y = s34 + 4; y < s34 + 10; y++) for (let x = 34 + O; x < 41 + O; x += 2) paintConcrete({ x: x + 0.5, y: y + 0.5 });
        paintLast = null;
        drawMode = false;
        act('concrete');
      }
      if (!S.roof && gold >= 90 && t > 20) {
        S.roof = true;
        const top = b.fy - 11;
        for (let y = top + 2; y < top + 4; y++)
          for (let x = b.g0.x - 3; x < b.g0.x + GEN_W + 3; x += 2) {
            paintLast = null;
            paintConcrete({ x: x + 0.5, y: y + 0.5 });
          }
        paintLast = null;
        act('concrete');
      }
      if (t > 40) B.buy('armour');
      if (t > 60 && !S.hosp && gold >= ITEM.hospital.cost) S.hosp = B.room('hospital', b.g0.x - 28, b.fy - BAY_H / 2 + 0.5);
    },
    // only ever builds generators in a row and tunes them
    genspam(t) {
      const b = base();
      if (!b) return;
      if (gold >= ITEM.gen.cost && sites.length < 2) B.genRow();
      if (gens.length >= 3) B.buy('gen');
      if (t > 30) B.overchargeAll();
      B.propUp(1);
    },
    // drill, drill, drill; side galleries to each relic; boons
    deep(t) {
      const b = base();
      if (!b) return;
      B.keepHut();
      B.drill();
      if (t > 20 && up.drill < 2) B.buy('drill');
      const d = drills[0];
      if (d) {
        for (const rl of relics)
          if (!rl.bot && d.y > rl.y + 2) {
            rl.bot = true;
            B.tunnelTo(rl.x, rl.y + 1);
            B.markRect(rl.x - 1, rl.y - 1, 4, 4);
            act('dig:relic');
          }
      }
      if (t % 8 === 0) {
        // ore beside the shaft
        const dx = d ? d.x : b.cx;
        let n = 0;
        for (const i of B.goldCells())
          if (Math.abs((i % W) - dx) < 26 && d && ((i / W) | 0) < d.y) {
            mark[i] = 1;
            zone[i] = 1;
            n++;
          }
        if (n > 6) {
          act('dig:ore');
          // connect anything unreachable
        }
      }
      if (t % 15 === 7) B.connectMarked(dx => true);
      if (gold > 260 && up.shovel < 2) B.buy('shovel');
      B.propUp(1);
    },
    // straight for the guns
    battery(t) {
      const b = base();
      if (!b || !batteries.length) return;
      if (!S.order) {
        S.order = batteries
          .map(bt => bt)
          .sort((a, c) => Math.hypot(a.x - b.cx, a.y - b.fy) - Math.hypot(c.x - b.cx, c.y - b.fy));
      }
      const tgt = S.order.find(bt => !bt.done);
      if (tgt && S.cur !== tgt && t > 2) {
        S.cur = tgt;
        const wx = tgt.side < 0 ? tgt.x + tgt.w : tgt.x - 1;
        B.tunnelTo(wx + (tgt.side < 0 ? 1 : -1), tgt.y - 1);
        B.markRect(wx, tgt.y - 3, 1, 3);
        act('dig:battery');
      }
      if (t % 10 === 5 && tgt) {
        // re-issue if the gallery got blocked
        const wx = tgt.side < 0 ? tgt.x + tgt.w : tgt.x - 1;
        if (!tgt.fuse) {
          B.tunnelTo(wx + (tgt.side < 0 ? 1 : -1), tgt.y - 1);
          B.markRect(wx, tgt.y - 3, 1, 3);
        }
      }
      if (gold > 150) B.buy('shovel');
      B.propUp(1);
    },
    // every ore cell within reach, mine head, more huts, shovels
    greedy(t) {
      const b = base();
      if (!b) return;
      B.keepHut();
      if (t % 6 === 1) {
        const r = Math.min(160, 30 + t * 0.5);
        let n = 0;
        for (const i of B.goldCells()) {
          const x = i % W,
            y = (i / W) | 0;
          if (Math.hypot(x - b.cx, (y - b.fy) * 0.8) < r) {
            mark[i] = 1;
            zone[i] = 1;
            n++;
          }
        }
        if (n) act('dig:ore');
        B.connectMarked();
      }
      if (!S.mine && gold >= ITEM.mine.cost + 20 && t > 30) S.mine = B.room('mine', b.g0.x + 40, b.fy - BAY_H / 2 + 0.5);
      if (gold >= 80) B.buy('shovel');
      if (S.mine && rooms.filter(r => r.kind === 'miners').length + sites.filter(s => s.id === 'miners').length < 3 && gold >= ITEM.miners.cost + 30)
        B.room('miners', b.g0.x - 30 - 20 * rooms.filter(r => r.kind === 'miners').length, b.fy - BAY_H / 2 + 0.5);
      B.propUp(1);
    },
    // what a decent player does: a bit of everything, in a sensible order
    allround(t) {
      const b = base();
      if (!b) return;
      B.keepHut();
      B.drill();
      if (t % 6 === 1) {
        const r = Math.min(120, 30 + t * 0.4);
        let n = 0;
        for (const i of B.goldCells()) {
          const x = i % W,
            y = (i / W) | 0;
          if (Math.hypot(x - b.cx, (y - b.fy) * 0.8) < r) {
            mark[i] = 1;
            zone[i] = 1;
            n++;
          }
        }
        if (n) act('dig:ore');
        B.connectMarked();
      }
      const d = drills[0];
      if (d)
        for (const rl of relics)
          if (!rl.bot && d.y > rl.y - 20) {
            rl.bot = true;
            B.tunnelTo(rl.x, rl.y + 1);
            B.markRect(rl.x - 1, rl.y - 1, 4, 4);
            act('dig:relic');
          }
      if (gens.length + sites.filter(s => s.id === 'gen').length < 3 && gold >= ITEM.gen.cost) B.genRow();
      else if (gold >= 80 && up.shovel < 1) B.buy('shovel');
      else if (!S.hosp && gold >= ITEM.hospital.cost + 40 && t > 90) S.hosp = B.room('hospital', b.g0.x - 28, b.fy - BAY_H / 2 + 0.5);
      else if (t > 120 && gold > 200) B.buy('armour') || B.buy('gen') || B.buy('shovel');
      if (t > 150 && batteries.length) {
        const tgt = batteries.filter(bt => !bt.done).sort((a, c) => Math.hypot(a.x - b.cx, a.y - b.fy) - Math.hypot(c.x - b.cx, c.y - b.fy))[0];
        if (tgt && t % 12 === 3 && !tgt.fuse) {
          const wx = tgt.side < 0 ? tgt.x + tgt.w : tgt.x - 1;
          B.tunnelTo(wx + (tgt.side < 0 ? 1 : -1), tgt.y - 1);
          B.markRect(wx, tgt.y - 3, 1, 3);
          if (S.cur !== tgt) act('dig:battery');
          S.cur = tgt;
        }
      }
      if (t > 40) B.overchargeAll();
      B.propUp(1);
    },
  };
  // tunnel to a handful of marked-but-unreachable cells
  B.connectMarked = () => {
    const seen = B.reach();
    const touches = i => seen[i - 1] || seen[i + 1] || seen[i - W] || seen[i + W];
    // group: sample marked cells not adjacent to reachable space
    let done = 0;
    const tried = new Set();
    for (let i = W * SKY; i < W * (H - 4) && done < 3; i++) {
      if (!mark[i] || touches(i)) continue;
      const key = (((i % W) / 12) | 0) + '_' + ((((i / W) | 0) / 12) | 0);
      if (tried.has(key)) continue;
      tried.add(key);
      // is any neighbour marked and touching? cheap check: skip if a marked cell within 2 touches open space
      B.tunnelTo(i % W, (i / W) | 0);
      done++;
    }
    return done;
  };
  B.keepHut = () => {
    const b = base();
    if (!b) return;
    if (game.gasWarn > 0 && up.masks === 0) B.buy('masks'); // the toast said so
    if (!rooms.some(r => r.kind === 'miners')) first('hutLost');
    if (!rooms.some(r => r.kind === 'miners') && !sites.some(s => s.id === 'miners') && gold >= ITEM.miners.cost) {
      for (const dx of [-30, 34, -50, 54, -70]) if (B.room('miners', b.cx + dx, b.fy - BAY_H / 2 + 0.5)) break;
    }
  };
  // the best line I can find: strip the map with the drill, put a second base far below the guns, then go for the batteries
  BOTS.smart = t => {
    const b = base();
    if (!b) return;
    B.keepHut();
    const d = drills[0];
    if (d && d.y < H - 12) B.drill();
    if (up.drill < 2) B.buy('drill');
    if (gold > 200) B.buy('shovel');
    if (d && !S.deepGen && d.y > b.fy + 110 && gold >= ITEM.gen.cost) {
      const y = b.fy + 96;
      S.deepY = y;
      S.deepGen = B.room('gen', d.x + DRILL_W + 12, y);
    }
    if (S.deepGen && !S.deepHosp && gold >= ITEM.hospital.cost) S.deepHosp = B.room('hospital', d.x + DRILL_W + 12 + BAY_W, S.deepY);
    if (S.deepHosp && !S.deepHut && gold >= ITEM.miners.cost) S.deepHut = B.room('miners', d.x - 12, S.deepY);
    if (S.deepHut && !S.listen && gold >= ITEM.listen.cost) S.listen = B.room('listen', d.x - 12 - BAY_W, S.deepY);
    if (S.deepHosp) B.buy('armour');
    if (S.deepHut && t % 5 === 0) {
      for (const rl of relics)
        if (!rl.bot) {
          rl.bot = true;
          B.tunnelTo(rl.x, rl.y + 1);
          B.markRect(rl.x - 1, rl.y - 1, 4, 4);
          act('dig:relic');
          break;
        }
    }
    if (S.deepHut && batteries.length && t % 8 === 3) {
      const tgt = batteries.filter(bt => !bt.done).sort((a, c) => Math.hypot(a.x - b.cx, a.y - S.deepY) - Math.hypot(c.x - b.cx, c.y - S.deepY))[0];
      if (tgt && !tgt.fuse) {
        const wx = tgt.side < 0 ? tgt.x + tgt.w : tgt.x - 1;
        B.tunnelTo(wx + (tgt.side < 0 ? 1 : -1), tgt.y - 1);
        B.markRect(wx, tgt.y - 3, 1, 3);
        if (S.cur !== tgt) act('dig:battery');
        S.cur = tgt;
      }
    }
    B.propUp(2);
  };
  // drill only: how much does one finger on the drill earn?
  BOTS.drillonly = () => {
    const d = drills[0];
    if (d && d.y < H - 12) B.drill();
  };
  B.bots = BOTS;

  B.sample = () => {
    const alive = diggers.filter(d => !d.down);
    const idle = alive.filter(d => d.target < 0 && !d.site).length;
    let marks = 0;
    for (let i = 0; i < mark.length; i += 7) if (mark[i]) marks++;
    L.series.push({
      t: Math.round(game.t),
      gold,
      inc: +(gens.reduce((a, gn) => a + genEff(gn), 0) * 60).toFixed(0),
      gens: gens.length,
      hp: Math.round(gens.reduce((a, gn) => a + gn.hp, 0)),
      deep: game.deep || 0,
      mined: game.mined,
      loot: game.loot || 0,
      relics: game.relics || 0,
      bat: game.bat || 0,
      miners: alive.length,
      idle,
      marks: marks * 7,
      int: +game.intensity.toFixed(2),
      ev: game.events,
    });
    if (game.relics) first('relic');
    for (let k = 1; k <= 4; k++) if ((game.bat || 0) >= k) first('battery' + k);
    for (const m of [50, 100, 150, 200, 250, 300, 350]) if ((game.deep || 0) >= m) first('depth' + m);
  };
  // run `secs` game seconds of bot play; returns true while the game is still going
  B.runChunk = (name, secs) => {
    const bot = BOTS[name];
    for (let s = 0; s < secs; s++) {
      if (state === 'paused' && !$('perkScr').hidden) B.pickPerk(name === 'turtle' || name === 'battery' ? 'def' : 'eco');
      if (state === 'paused') {
        // any other chooser a build might add: take the first option
        const any = document.querySelector('.screen:not([hidden]) button[data-pick], .screen:not([hidden]) button[data-perk]');
        if (any) any.click();
      }
      if (state !== 'play') {
        if (state === 'dying' || state === 'over') return false;
        window.__sapper.fast(30);
        if (state !== 'play' && state !== 'paused') return false;
        continue;
      }
      try {
        bot(Math.round(game.t));
      } catch (e) {
        L.notes.push('BOT ERROR ' + e.message);
      }
      window.__sapper.fast(60);
      B.casualties();
      if (Math.round(game.t) % 10 === 0) B.sample();
    }
    return state === 'play' || state === 'paused';
  };
  B.result = () => {
    B.sample();
    // decisions per minute and dead time from action timestamps
    const T = Math.max(1, game.t),
      at = L.actTimes;
    let dead = 0,
      prev = 0;
    for (const a of [...at, T]) {
      if (a - prev > 20) dead += a - prev - 20;
      prev = a;
    }
    return {
      t: Math.round(game.t),
      won: !!game.won,
      score: scoreOf(),
      gold,
      mined: game.mined,
      deep: game.deep,
      relics: game.relics,
      bat: game.bat,
      events: game.events,
      acts: L.acts,
      minerDown: L.minerDown,
      hutLost: L.firsts.hutLost,
      apm: +((at.length / T) * 60).toFixed(1),
      deadPct: Math.round((dead / T) * 100),
      firsts: L.firsts,
      dmg: Object.fromEntries(Object.entries(L.dmg).map(([k, v]) => [k, Math.round(v)])),
      lost: L.lost,
      notes: L.notes,
      series: L.series,
      seed,
    };
  };
})();

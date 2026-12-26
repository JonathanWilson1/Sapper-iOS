// SAPPER — deep.js
// What makes digging down worth it: buried finds (crates, duds, relics and the boons they grant),
// the enemy batteries you tunnel out to and blow up, depth milestones, and your rank between games.
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

// ---------- boons: dig up a relic, choose one of three
let perks = {};
// Boons come in three families. Two from the same family complete its SET, a bonus on top: that is what makes a build.
const PERKS = [
  { id: 'crew', fam: 'dig', name: 'VETERAN CREW', desc: 'Miners dig 30% faster' },
  { id: 'shift', fam: 'dig', name: 'SECOND SHIFT', desc: "Every Miners' Hut holds 3 more miners" },
  { id: 'timber', fam: 'dig', name: 'TIMBER YARD', desc: 'Props are free' },
  { id: 'sappers', fam: 'dig', name: 'STORM SAPPERS', desc: 'Battery charges blow in half the time; enemy counter-mines take twice as long' },
  { id: 'rich', fam: 'ore', name: 'RICH SEAMS', desc: 'All ore pays 40% more' },
  { id: 'lucky', fam: 'ore', name: 'LUCKY STRIKE', desc: 'Four times the chance of a ◆40 nugget' },
  { id: 'salvage', fam: 'ore', name: 'SALVAGE PARTY', desc: '+◆25 after every wave' },
  { id: 'lode', fam: 'ore', name: 'MOTHER LODE', desc: 'Ore in the Glow pays double' },
  { id: 'quarter', fam: 'ore', name: 'QUARTERMASTER', desc: 'Supply crates pay triple' },
  { id: 'gasworks', fam: 'ore', name: 'GAS WORKS', desc: 'Pumps bottle the gas they vent and sell it for ◆' },
  { id: 'deep', fam: 'iron', name: 'SEALED DYNAMOS', desc: 'The Glow saps generators half as much' },
  { id: 'plate', fam: 'iron', name: 'BOILER PLATE', desc: 'Generators +50 strength, fully repaired' },
  { id: 'shelter', fam: 'iron', name: 'DEEP SHELTERS', desc: 'Generators take 30% less damage' },
  { id: 'cool', fam: 'iron', name: 'COLD RUNNING', desc: 'Overcharging no longer sparks fires or wears the generator' },
  { id: 'flak', fam: 'iron', name: 'COUNTER-BATTERY', desc: 'The steady shelling between waves comes a third less often' },
  { id: 'rations', fam: 'iron', name: 'IRON RATIONS', desc: 'Wounded miners hold on three times as long' },
  { id: 'masks', fam: 'iron', name: 'GAS DRILL', desc: 'Every miner carries a mask: gas cannot hurt them' },
];
const SETS = {
  dig: { tag: 'DIG', name: 'TUNNEL RATS', desc: 'Miners move 40% faster' },
  ore: { tag: 'ORE', name: 'PAY DIRT', desc: 'Every ore +◆3, depth pay doubled' },
  iron: { tag: 'IRON', name: 'FORTRESS', desc: 'Generators repair themselves' },
};
const famCount = f => PERKS.reduce((n, p) => n + (p.fam === f && perks[p.id] ? 1 : 0), 0);
const setBonus = f => famCount(f) >= 2;
const crewSize = () => DIGGERS_PER_HUT + (perks.shift ? 3 : 0);
let perkQueue = 0;
function offerPerk() {
  const pool = PERKS.filter(p => !perks[p.id]);
  if (!pool.length) {
    gold += 150;
    toast('Relic sold for ◆150');
    return;
  }
  if (state !== 'play') {
    perkQueue++; // another screen is open: offer it when play resumes
    return;
  }
  const pick = [];
  while (pick.length < 3 && pool.length) pick.push(pool.splice((drand() * pool.length) | 0, 1)[0]);
  $('perkList').innerHTML = pick
    .map((p, k) => {
      const st = SETS[p.fam],
        n = famCount(p.fam);
      // the set this boon belongs to: how far along it is, and what the pair gives, before you choose
      const set =
        `<span class="pk-set fam${n === 1 ? ' now' : n >= 2 ? ' had' : ''}">${n === 1 ? '<i class="pk-tag">COMPLETES</i>' : ''}` +
        `<span class="pk-fam">${icon('fam_' + p.fam)}<b>${st.name}</b></span>` +
        `<span class="pk-pips"><i class="${n >= 1 ? 'on' : n === 0 ? 'next' : ''}"></i><i class="${n >= 2 ? 'on' : n === 1 ? 'next' : ''}"></i></span>` +
        (n >= 2 ? '<small>Set already active</small>' : `<small>${n === 1 ? '' : 'Pair: '}${st.desc}</small>`) +
        `</span>`;
      return `<button class="perk" data-perk="${p.id}" data-fam="${p.fam}" style="--k:${k}"><span class="pk-n">${['I', 'II', 'III'][k]}</span><span class="pk-ic">${icon(p.id)}</span><b>${p.name}</b><small>${p.desc}</small>${set}<span class="pk-take">TAKE</span></button>`;
    })
    .join('');
  state = 'paused';
  offerPerk.at = performance.now();
  show('perkScr', true);
  sfx.coin();
  haptic('medium');
}
function takePerk(id) {
  const p = PERKS.find(p => p.id === id);
  if (!p || perks[id]) return;
  perks[id] = true;
  if (id === 'plate')
    for (const gn of gens) {
      gn.max += 50;
      gn.hp = gn.max;
    }
  if (id === 'deep') for (const gn of gens) gn.rate = genRate(gn.x + GEN_W / 2, gn.y + GEN_H);
  if (id === 'timber') {
    ITEM.prop.cost = 0;
    buildTray();
  }
  show('perkScr', false);
  state = 'play';
  last = performance.now();
  if (famCount(p.fam) === 2) {
    const st = SETS[p.fam];
    banner(`SET COMPLETE — ${st.name}`, st.desc.toUpperCase());
    game.sets = (game.sets || 0) + 1;
    haptic('heavy');
  } else banner(p.name, p.desc.toUpperCase());
  sfx.thunk();
  if (perkQueue > 0) {
    perkQueue--;
    schedule(1.5, offerPerk);
  }
}

// ---------- buried finds, scattered by the map seed so everyone on the same map digs up the same things
let relics = [],
  duds = [],
  batteries = [],
  blasts = [],
  workings = [];
function clearFinds() {
  workings = [];
  relics = [];
  duds = [];
  batteries = [];
  blasts = [];
  perks = {};
  perkQueue = 0;
  gasBurnt = 0;
  Object.assign(game, { hutFree: 0, noHut: 0, blunt: -1, gasWarn: -99, vented: 0, tierSeen: 0, sets: 0, cmBlown: 0, sapTip: false, pushes: 0, pushAt: PUSH_EVERY, pushWarned: false });
}
function placeFinds(withBatteries) {
  clearFinds();
  const r = mulberry((seed ^ 0x5a99e4) >>> 0);
  const O = OX,
    baseTop = SKY,
    baseBot = surfOrig[58 + O + 7] + 40;
  const inBase = (x, y) => x > 20 + O && x < 110 + O && y < baseBot;
  const earth = (x, y, w, h) => {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) {
        if (!inB(xx, yy)) return false;
        const t = g[yy * W + xx];
        if (t !== SOIL && t !== ROCK && t !== SAND && t !== GOLD) return false;
      }
    return true;
  };
  const tryPut = (n, w, h, y0, y1, fn) => {
    for (let k = 0, made = 0; k < n * 30 && made < n; k++) {
      const x = 12 + ((r() * (W - 24 - w)) | 0),
        y = (y0 + r() * (y1 - y0)) | 0;
      if (inBase(x, y) || inBase(x + w, y) || !earth(x - 1, y - 1, w + 2, h + 2)) continue;
      fn(x, y);
      made++;
    }
  };
  // supply crates from the last war
  tryPut(16, 3, 2, baseTop + 22, H - 12, (x, y) => fillRect(x, y, 3, 2, CRATE));
  // duds: shells that never went off. Safe to dig out; a blast nearby sets them off
  tryPut(12, 2, 3, baseTop + 8, baseTop + 170, (x, y) => {
    fillRect(x, y, 2, 3, DUD);
    duds.push({ x, y });
  });
  // relics: one in each band of depth, ringed with gold so the glow has something to catch
  for (let band = 0; band < 5; band++) {
    const y0 = SKY + 58 + band * 72;
    tryPut(1, 2, 2, y0, Math.min(H - 14, y0 + 44), (x, y) => {
      for (let yy = y - 2; yy < y + 4; yy++)
        for (let xx = x - 2; xx < x + 4; xx++)
          if (inB(xx, yy) && hash2(xx, yy, seed + 91) < 0.55 && g[yy * W + xx] !== E)
            g[yy * W + xx] = hash2(xx, yy, seed + 92) < 0.5 ? GOLD : ROCK;
      fillRect(x, y, 2, 2, RELIC);
      relics.push({ x, y });
    });
  }
  // old workings: galleries from the last war, down in the Old Front. Timbered, stacked with crates, and full of the gas
  // that killed the men who dug them. Break in with a pump or masks ready.
  for (let k = 0, made = 0; k < 40 && made < 3; k++) {
    const len = 26 + ((r() * 16) | 0),
      x0 = 14 + ((r() * (W - 28 - len)) | 0),
      y0 = SKY + 216 + ((r() * 84) | 0);
    let ok = true;
    for (let y = y0 - 2; y < y0 + 7 && ok; y++)
      for (let x = x0 - 2; x < x0 + len + 2; x++) {
        const t = g[y * W + x];
        if (t === RELIC || t === CRATE || t === DUD || t === BED || t === E) {
          ok = false;
          break;
        }
      }
    if (!ok) continue;
    made++;
    for (let y = y0; y < y0 + 5; y++)
      for (let x = x0; x < x0 + len; x++) {
        const i = y * W + x;
        g[i] = GAS;
        hp[i] = 0;
        bgc[i] = 1;
        if (y === y0 || (x - x0) % 9 === 0 || x === x0 + len - 1) prop[i] = 1;
      }
    for (let x = x0 - 1; x <= x0 + len; x++)
      for (const y of [y0 - 1, y0 + 5]) {
        const i = y * W + x;
        if (g[i] === WATER || g[i] === SAND || g[i] === GAS) g[i] = SOIL; // a sound roof and floor
      }
    for (let c = 0; c < 3; c++) fillRect(x0 + 3 + ((r() * (len - 8)) | 0), y0 + 3, 3, 2, CRATE);
    const dx = x0 + 2 + ((r() * (len - 5)) | 0);
    if (g[(y0 + 2) * W + dx] === GAS && g[(y0 + 4) * W + dx + 1] === GAS) {
      fillRect(dx, y0 + 2, 2, 3, DUD);
      duds.push({ x: dx, y: y0 + 2 });
    }
    workings.push({ x: x0, y: y0, w: len, h: 5 });
  }
  // enemy batteries: a gun pit dug into each edge of the map, two a side.
  // In a Trench War there are two forward saps instead (one shallow, one deep, the same for every player):
  // blow one and your sappers mine under every rival's line.
  const war = !demo && game.war;
  if (!withBatteries && !war) return;
  const BW = 9,
    BH = 6;
  for (const side of [-1, 1])
    for (let n = 0; n < 2; n++) {
      if (war && n !== (side < 0 ? 0 : 1)) continue;
      const x0 = side < 0 ? 0 : W - BW,
        col = side < 0 ? 4 : W - 5,
        fy = surfOrig[col] + (n ? 150 + ((r() * 40) | 0) : 52 + ((r() * 26) | 0));
      for (let y = fy - BH - 5; y <= fy + 4; y++)
        for (let x = x0 - 4; x < x0 + BW + 4; x++) {
          if (!inB(x, y)) continue;
          const i = y * W + x,
            inside = x >= x0 && x < x0 + BW && y > fy - BH && y <= fy;
          if (inside) {
            g[i] = E;
            bgc[i] = 1;
            if (y === fy - BH + 1 || x === x0 || x === x0 + BW - 1) prop[i] = 1;
          } else if (g[i] === WATER || g[i] === SAND || g[i] === E || g[i] === GAS) {
            g[i] = SOIL;
            bgc[i] = 1;
          }
          hp[i] = 0;
        }
      fillRect(x0, fy + 1, BW, 1, CONC);
      batteries.push({ side, x: x0, y: fy, w: BW, h: BH, done: false, fuse: 0, fire: 0, deep: n, alert: 0, cm: 0, cool: 0, sap: war });
    }
}
// a miner has dug one cell of a find
function findDug(t, x, y) {
  if (t === CRATE) {
    const v = (9 + Math.round(Math.min(1, Math.max(0, y - SKY) / 300) * 11)) * (perks.quarter ? 3 : 1);
    gold += v;
    game.loot = (game.loot || 0) + v;
    popup(x, y, '+' + v);
    sfx.coin();
    if (!game.sawCrate) {
      game.sawCrate = true;
      toast('A supply crate from the last war — dig it all out');
    }
  } else if (t === DUD) {
    const d = duds.find(d => x >= d.x && x < d.x + 2 && y >= d.y && y < d.y + 3);
    let left = 0;
    if (d) for (let yy = d.y; yy < d.y + 3; yy++) for (let xx = d.x; xx < d.x + 2; xx++) if (g[yy * W + xx] === DUD && !(xx === x && yy === y)) left++;
    if (!left) {
      if (d) duds.splice(duds.indexOf(d), 1);
      gold += 30;
      popup(x, y, 'DEFUSED +30');
      sfx.coin();
    }
  } else if (t === RELIC) {
    const rl = relics.find(rl => x >= rl.x && x < rl.x + 2 && y >= rl.y && y < rl.y + 2);
    if (!rl) return;
    relics.splice(relics.indexOf(rl), 1);
    for (let yy = rl.y; yy < rl.y + 2; yy++) for (let xx = rl.x; xx < rl.x + 2; xx++) if (g[yy * W + xx] === RELIC) g[yy * W + xx] = E;
    game.relics = (game.relics || 0) + 1;
    flashes.push({ x: rl.x + 1, y: rl.y + 1, r: 26, life: 26, max: 26, cold: true });
    for (let k = 0; k < 40; k++) {
      const a = rand() * 6.28,
        sp = 0.1 + rand() * 0.5;
      particles.push({ x: rl.x + 1, y: rl.y + 1, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 70, max: 70, k: 'glow' });
    }
    banner('RELIC UNEARTHED', 'CHOOSE A BOON');
    schedule(0.9, offerPerk);
  }
}
// a blast has broken a dud open: it goes off a moment later, and takes its neighbours with it
function dudHit(x, y) {
  const d = duds.find(d => x >= d.x && x < d.x + 2 && y >= d.y && y < d.y + 3);
  if (!d) return;
  duds.splice(duds.indexOf(d), 1);
  blasts.push({ x: d.x + 1, y: d.y + 1.5, at: tick + 10 + ((rand() * 14) | 0), d });
}

// ---------- enemy batteries
const BAT_HEAR = 34; // cells: inside this the gun crew hear your picks
function nearestBattery() {
  const cx = cam.x + cv.width / scale / 2,
    cy = cam.y + viewRows() / 2;
  let best = null,
    bd = 1e9;
  for (const b of batteries) {
    if (b.done) continue;
    const d = Math.hypot(b.x + b.w / 2 - cx, b.y - cy);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}
function blowBattery(b) {
  b.done = true;
  game.bat = (game.bat || 0) + 1;
  const cx = b.x + b.w / 2,
    cy = b.y - 2;
  explode(cx, cy, 9, { fire: 1 });
  schedule(0.35, () => explode(cx + b.side * -2, cy - 1, 7, { fire: 1 }));
  schedule(0.7, () => explode(cx, cy, 11, { fire: 1 }));
  const left = batteries.filter(b => !b.done).length,
    pay = 100 + 40 * game.bat;
  gold += pay;
  popup(cx, cy - 6, '+' + pay);
  haptic('heavy');
  if (b.sap) {
    const n = sapMines();
    banner('SAP BLOWN', n ? `YOUR MINES GO UP UNDER ${n > 1 ? 'EVERY RIVAL' : 'YOUR RIVAL'}  +◆${pay}` : `+◆${pay}`);
    return;
  }
  // the guns need time to re-lay: a ceasefire, and a lighter war from here on
  game.nextEvent = Math.max(game.nextEvent, game.t + 35);
  game.harassAt = Math.max(game.harassAt, game.t + 35);
  haptic('heavy');
  if (left) banner('BATTERY SILENCED', `${left} LEFT — THE GUNS FALL QUIET FOR NOW  +◆${pay}`);
  else {
    banner('THE GUNS FALL SILENT', 'EVERY BATTERY DESTROYED');
    game.won = true;
    schedule(2.2, gameOver);
  }
}
function updateDeep() {
  // duds cooking off
  for (let k = blasts.length - 1; k >= 0; k--)
    if (tick >= blasts[k].at) {
      const b = blasts.splice(k, 1)[0];
      for (let yy = b.d.y; yy < b.d.y + 3; yy++) for (let xx = b.d.x; xx < b.d.x + 2; xx++) if (g[yy * W + xx] === DUD) g[yy * W + xx] = E;
      explode(b.x, b.y, 9, { fire: 0.6 });
      if (state === 'play' && !game.sawDud) {
        game.sawDud = true;
        toast('A buried dud went up! Dig them out before the shells find them');
      }
    }
  if (state !== 'play') return;
  if (game.war && batteries.length && !game.sapTip && game.t > 25) {
    game.sapTip = true;
    toast('ORDERS: dig out to an ENEMY SAP (⚑ on the map) and blow it — that mines every rival');
  }
  if (tick % 15 === 0) {
    for (const b of batteries) {
      if (b.done) continue;
      if (b.fire > 0) b.fire--;
      if (b.fuse) {
        if (--b.fuse <= 0) blowBattery(b);
        continue;
      }
      // breached: the wall between your gallery and the gun pit is open, and one of your miners is there to lay the charge
      const wx = b.side < 0 ? b.x + b.w : b.x - 1;
      let open = false;
      for (let y = b.y - b.h + 1; y <= b.y; y++) if (!SOLID[g[y * W + wx]]) open = true;
      let near = null,
        nd = 1e9;
      for (const d of diggers) {
        if (d.down) continue;
        const dd = Math.hypot(d.x - (b.x + b.w / 2), d.y - (b.y - 2));
        if (dd < nd) {
          nd = dd;
          near = d;
        }
      }
      if (b.cool > 0) b.cool--;
      if (open && diggers.some(d => !d.down && Math.abs(d.x - wx) < 16 && Math.abs(d.y - b.y) < 12)) {
        b.fuse = perks.sappers ? 8 : 16; // × 15 ticks = 4 s
        b.alert = 0;
        banner('BREACH!', b.deep ? 'CHARGE LAID — THE GARRISON IS COMING OUT' : 'CHARGE LAID — STAND CLEAR');
        sfx.thunk();
        haptic('medium');
        // the gun crew don't wait to be blown up: they come down your gallery for your generators
        for (let k = 0; k < (b.deep ? 3 : 1); k++)
          soldiers.push({ x: b.x + b.w / 2 + k * 0.7 * b.side, y: b.y, fy: 0, vy: 0, hp: 3, dir: -b.side, work: 0, anim: rand() * 10, atk: 0 });
      } else if (!b.alert && !b.cool && nd < BAT_HEAR) {
        // they can hear picks through the earth: from here it is a race
        b.alert = 1;
        b.cm = (b.deep ? 44 : 32) * 4 * (perks.sappers ? 2 : 1);
        banner('THEY HEAR YOU DIGGING', `BREACH IN ${b.cm / 4}s OR THEY BLOW YOUR GALLERY`);
        hudCache.side = ''; // the countdown chip appears at once
        haptic('medium');
        sfx.thunk();
      } else if (b.alert) {
        if (b.cm <= 20 && b.cm % 4 === 0) sfx.tick();
        if (--b.cm <= 0) {
          b.alert = 0;
          b.cool = 30 * 4;
          game.cmBlown = (game.cmBlown || 0) + 1;
          const tx = near && nd < 70 ? near.x : wx - b.side * 8,
            ty = near && nd < 70 ? near.y - 1 : b.y - 2;
          explode(tx, ty, 8, { fire: 0.3 });
          banner('COUNTER-MINE!', 'GALLERY BLOWN IN — DIG BACK, BREACH FASTER');
        }
      }
    }
    if (setBonus('iron')) for (const gn of gens) if (gn.hp < gn.max) gn.hp = Math.min(gn.max, gn.hp + 0.07); // FORTRESS: ~17 a minute
    // a new stratum
    {
      const tr = Math.round(tierAt((game.deep || 0) + SKY));
      if (tr > (game.tierSeen || 0)) {
        game.tierSeen = tr;
        banner(`ENTERING ${STRATA[tr].name}`, STRATA[tr].note);
        sfx.thunk();
        haptic('medium');
        game.bannerHold = game.t + 3;
      }
    }
    // depth milestones
    const d = game.deep || 0,
      nextM = ((game.depthMark || 0) + 1) * 50;
    if (d >= nextM) {
      game.depthMark = (game.depthMark || 0) + 1;
      const pay = (15 + game.depthMark * 10) * (setBonus('ore') ? 2 : 1);
      gold += pay;
      if (game.t > (game.bannerHold || 0)) banner(`DEPTH ${nextM}`, `+◆${pay}`);
      else toast(`Depth ${nextM}  +◆${pay}`);
      sfx.coin();
    }
  }
}
// lit sprites for the things in this file (called from drawEntities)
function drawDeep() {
  if (net.on && net.view !== 'me') return; // a rival's page: these are your pits, not theirs
  for (const b of batteries) {
    const fl = b.y,
      gx = b.side < 0 ? b.x + 1 : b.x + b.w - 7,
      dir = -b.side; // the gun points away from your lines, at the sky
    if (b.done) {
      px(gx, fl - 1, 6, 1, '#1a1612');
      px(gx + 2, fl - 2, 2, 1, '#2a2420');
      continue;
    }
    const rec = b.fire > 0 ? 0.5 : 0;
    px(gx + 1, fl - 1, 4, 1, '#2c3028'); // carriage
    px(gx + 0.5, fl - 0.6, 1.2, 1.2, '#15130f');
    px(gx + 4.2, fl - 0.6, 1.2, 1.2, '#15130f'); // wheels
    for (let k = 0; k < 5; k++) px(gx + 2.5 + dir * (k * 0.8 - rec), fl - 2 - k * 0.7, 1, 0.8, '#3c4236'); // barrel
    px(gx + 2, fl - 2.2, 2, 1.2, '#4a5040'); // breech
    const sx = b.side < 0 ? b.x + 6 : b.x + 1;
    for (let k = 0; k < 2; k++) {
      // crew in field grey
      const x = sx + k * 1.6,
        bob = ((tick >> 4) + k) & 1 ? 0 : 0.2;
      px(x, fl - 3.6 + bob, 1, 0.5, '#3d4436');
      px(x + 0.1, fl - 3.1 + bob, 0.8, 0.8, '#b8906a');
      px(x, fl - 2.3 + bob, 1, 1.4, '#5c6650');
      px(x + 0.1, fl - 0.9, 0.35, 1, '#2c3226');
      px(x + 0.55, fl - 0.9, 0.35, 1, '#3a4232');
    }
    px(b.x + b.w / 2 - 0.3, b.y - b.h + 2, 0.7, 0.7, b.fuse ? ((tick >> 2) & 1 ? '#ff4030' : '#601010') : '#c8402a'); // red lamp
    batteryLabel(b);
  }
}
function batteryLabel(b) {
  if (state !== 'play' || capThis) return;
  if (b.fuse) wlabel(`${Math.ceil(b.fuse / 4)}`, b.x + b.w / 2, b.y - b.h - 1, '#ff5040', 4, 16, true, 'hot');
  else if (b.alert) wlabel(`COUNTER-MINE ${Math.ceil(b.cm / 4)}`, b.x + b.w / 2 + (b.side < 0 ? 12 : -12), b.y - b.h - 1, (tick >> 3) & 1 ? '#ff5040' : '#ffb0a0', 3, 14, true, 'hot');
  else wlabel(b.sap ? 'ENEMY SAP' : 'ENEMY BATTERY', b.x + b.w / 2 + (b.side < 0 ? 9 : -9), b.y - b.h - 1, '#e0705a', 2.4, 12, true, 'enemy');
}

// ---------- rank: every game adds its score to your service record
const RANKS = [
  ['PRIVATE', 0],
  ['LANCE CORPORAL', 2500],
  ['CORPORAL', 7000],
  ['SERGEANT', 15000],
  ['STAFF SERGEANT', 30000],
  ['SERGEANT MAJOR', 55000],
  ['LIEUTENANT', 90000],
  ['CAPTAIN', 150000],
  ['MAJOR', 240000],
  ['COLONEL', 400000],
];
const getXP = () => +(localStorage.getItem('sapper.xp') || 0);
function rankOf(xp) {
  let k = 0;
  while (k + 1 < RANKS.length && xp >= RANKS[k + 1][1]) k++;
  return k;
}
const rankGold = () => Math.min(80, rankOf(getXP()) * 10); // a little extra kit at the start for old hands
function rankLine() {
  const xp = getXP(),
    k = rankOf(xp),
    nx = RANKS[k + 1];
  return `${RANKS[k][0]}` + (nx ? ` · ${xp.toLocaleString()} / ${nx[1].toLocaleString()}` : ` · ${xp.toLocaleString()}`);
}
// how far through the current rank, 0..1
function rankFrac(xp) {
  const k = rankOf(xp),
    nx = RANKS[k + 1];
  return nx ? (xp - RANKS[k][1]) / (nx[1] - RANKS[k][1]) : 1;
}
// sleeve insignia: chevrons for the ranks, then a crown, then officers' pips
function rankBadge(k) {
  const chev = Math.min(3, k),
    crown = k === 4 || k === 5,
    pips = k >= 6 ? k - 5 : 0;
  let s = '';
  for (let c = 0; c < chev && !pips; c++) s += `<path d="M6 ${15 + c * 6 + (crown ? 4 : 0)}l10 6 10-6" fill="none" stroke="#e0b958" stroke-width="3.200"/>`;
  if (crown) s += `<path d="M9 12V5l3.500 3L16 3.500 19.500 8 23 5v7z" fill="#e0b958"/>`;
  for (let c = 0; c < pips; c++) {
    const x = pips === 1 ? 16 : pips === 2 ? 10 + c * 12 : pips === 3 ? 7 + c * 9 : 5.5 + c * 7,
      r = pips > 2 ? 3.4 : 4.6;
    s += `<path d="M${x} ${16 - r}l${r * 0.3} ${r * 0.7} ${r * 0.7} ${r * 0.3}-${r * 0.7} ${r * 0.3}-${r * 0.3} ${r * 0.7}-${r * 0.3}-${r * 0.7}-${r * 0.7}-${r * 0.3} ${r * 0.7}-${r * 0.3}z" fill="#e0b958"/>`;
  }
  if (!s) s = '<path d="M9 16h14" stroke="#8d7a48" stroke-width="3"/>';
  return `<svg class="badge" viewBox="0 0 32 32" aria-hidden="true">${s}</svg>`;
}
function awardXP(sc) {
  const before = getXP(),
    after = before + sc;
  localStorage.setItem('sapper.xp', after);
  if (game.won) localStorage.setItem('sapper.wins', +(localStorage.getItem('sapper.wins') || 0) + 1);
  const a = rankOf(before),
    b = rankOf(after),
    nx = RANKS[b + 1];
  // the bar starts where you were (or empty after a promotion) and fills to where you are now
  return (
    `<div class="rankrow${b > a ? ' promo' : ''}">${rankBadge(b)}<div class="rec-main">` +
    (b > a ? `<div class="promoted">PROMOTED</div>` : '') +
    `<div class="rk-name">${RANKS[b][0]}<span>+${sc.toLocaleString()} XP</span></div>` +
    `<div class="xpbar"><i id="overXp" style="transform:scaleX(${b > a ? 0 : rankFrac(before)})" data-to="${rankFrac(after)}"></i></div>` +
    `<div class="rk-sub">${nx ? `${after.toLocaleString()} / ${nx[1].toLocaleString()}` : `${after.toLocaleString()} · TOP RANK`}` +
    (b > a ? ` · NOW +◆${Math.min(80, b * 10)} START GOLD` : nx ? ` TO ${nx[0]}` : '') +
    `</div></div></div>`
  );
}

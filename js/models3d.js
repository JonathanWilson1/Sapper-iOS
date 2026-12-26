// SAPPER — models3d.js
// What things look like in the 3D renderer: the battlefield behind the cut (built once per map), and every frame the
// buildings, people, shells, particles and effects, as boxes and billboards handed to gfx3d.js.
// Boxes are given by their top-left-front corner and size in cells: x right, y down, z into the earth (0 = the cut face).
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

// ---------- the battlefield: no-man's-land running back from the cut face to the ridges
let fieldH = null, // ground height at (x, z)
  fieldFires = []; // things burning out there: each gets a glow and a column of smoke
function buildField3D(G) {
  const r = mulberry(seed * 13 + 5),
    T = G.DEPTH,
    SB = G.sbox;
  const craters = [];
  for (let k = 0; k < 52; k++) craters.push({ x: -50 + r() * (W + 100), z: 10 + r() * r() * 100, rad: 2.5 + r() * 6.5 });
  const sx = x => {
    const xi = Math.max(0, Math.min(W - 1, Math.floor(x)));
    return Math.max(surfOrig[xi], surfOrig[Math.max(0, xi - 1)]);
  };
  const hgt = (x, z) => {
    const near = sx(x),
      far = SKY - 1 + (fbm(x * 0.035, z * 0.045, seed + 801, 3) - 0.5) * 9 - (z > 40 ? (z - 40) * 0.1 : 0);
    let k = Math.min(1, Math.max(0, (z - T) / 14));
    k = k * k * (3 - 2 * k);
    let y = near + (far - near) * k;
    for (const c of craters) {
      const dx = x - c.x,
        dz = z - c.z;
      if (Math.abs(dx) > c.rad * 1.6 || Math.abs(dz) > c.rad * 1.6) continue;
      const u = Math.hypot(dx, dz) / c.rad;
      if (u < 1) y += (1 - u * u) * c.rad * 0.42 * k;
      y -= Math.exp(-((u - 1.05) * (u - 1.05)) / 0.03) * c.rad * 0.13 * k;
    }
    return y;
  };
  fieldH = hgt;
  fieldFires = [];
  // ---- the ground itself
  const X0 = -76,
    NX = W + 152,
    NZ = 46;
  const pos = new Float32Array((NX + 1) * (NZ + 1) * 3),
    col = new Float32Array((NX + 1) * (NZ + 1) * 3),
    index = [];
  for (let j = 0; j <= NZ; j++) {
    const z = T + Math.pow(j / NZ, 1.5) * 128;
    for (let i = 0; i <= NX; i++) {
      const x = X0 + i,
        o = (j * (NX + 1) + i) * 3,
        y = hgt(x, z);
      pos[o] = x;
      pos[o + 1] = -y;
      pos[o + 2] = -z;
      // churned mud, with a little grass left near the trench and pale chalk thrown up round the craters
      const n = fbm(x * 0.11, z * 0.11, seed + 77, 2),
        grass = Math.max(0, 1 - (z - T) / 26) * (n > 0.45 ? 1 : 0.35),
        flat = SKY - 1 + (fbm(x * 0.035, z * 0.045, seed + 801, 3) - 0.5) * 9 - (z > 40 ? (z - 40) * 0.1 : 0),
        dug = Math.max(0, Math.min(1, (y - flat) * 0.5)),
        chalk = Math.max(0, Math.min(1, (flat - y) * 1.6)) * (z > T + 6 ? 1 : 0);
      let cr = 0.27 + n * 0.1,
        cg = 0.19 + n * 0.07,
        cb = 0.13 + n * 0.05;
      cr += (0.27 - cr) * grass * 0.8;
      cg += (0.3 - cg) * grass * 0.8;
      cb += (0.14 - cb) * grass * 0.8;
      cr *= 1 - dug * 0.55;
      cg *= 1 - dug * 0.55;
      cb *= 1 - dug * 0.5;
      cr += chalk * 0.2;
      cg += chalk * 0.18;
      cb += chalk * 0.14;
      col[o] = cr;
      col[o + 1] = cg;
      col[o + 2] = cb;
      if (i < NX && j < NZ) {
        const a = j * (NX + 1) + i,
          b = a + 1,
          c = a + NX + 1,
          d = c + 1;
        index.push(a, b, c, b, d, c);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  G.setTerrain(geo);

  // ---- dressing
  const WOOD = 0x1e1712,
    WIRE = 0x30261f,
    IRON = 0x24231f;
  // water standing in the bigger shell holes, holding the colour of the sky
  for (const c of craters) {
    if (c.rad < 4.2 || c.z < 14) continue;
    const y = hgt(c.x, c.z) - c.rad * 0.12;
    SB(c.x - c.rad * 0.5, y, c.z - c.rad * 0.45, c.rad, 0.12, c.rad * 0.9, 0x7a3c1c, 0.55);
    SB(c.x - c.rad * 0.3, y - 0.02, c.z - c.rad * 0.3, c.rad * 0.6, 0.12, c.rad * 0.6, 0x9a5524, 0.7);
  }
  // wire: belts of leaning pickets with sagging, crossing strands
  const wire = (z0, step, x0, x1) => {
    let px0 = null,
      py0 = 0;
    for (let x = x0; x < x1; x += step * (0.75 + r() * 0.5)) {
      const z = z0 + (r() - 0.5) * 2.4,
        y = hgt(x, z),
        hh = 2.5 + r() * 0.8,
        lean = (r() - 0.5) * 0.5;
      if (r() < 0.12) {
        px0 = null;
        continue; // a gap blown in the belt
      }
      SB(x - 0.14, y - hh, z, 0.28, hh + 0.3, 0.28, WOOD, 0, lean);
      SB(x - 0.5, y - hh + 0.35, z, 1, 0.2, 0.2, WOOD, 0, lean + 0.5);
      const tx = x + Math.sin(lean) * hh * 0.5;
      if (px0 !== null) {
        const dx = tx - px0,
          dy = y - py0,
          len = Math.hypot(dx, dy),
          ang = Math.atan2(dy, dx),
          mx = (tx + px0) / 2,
          my = (y + py0) / 2;
        for (const [o0, o1] of [
          [0.5, 0.5],
          [1.3, 1.3],
          [2.1, 2.1],
          [0.4, 2.2],
          [2.2, 0.4],
        ]) {
          const a2 = ang + Math.atan2(o0 - o1, len);
          SB(mx - len / 2, my - (o0 + o1) / 2 - 0.07 + 0.25, z + 0.05, len * 1.02, 0.14, 0.1, WIRE, 0, a2);
        }
      }
      px0 = tx;
      py0 = y;
    }
  };
  wire(T + 3.4, 5.5, -30, W + 30);
  wire(T + 13, 6, -40, W + 40);
  wire(T + 30, 6.5, -50, W + 50);
  wire(T + 52, 7, -60, W + 60);
  // shell-stripped trees
  const tree = (x, z, hh) => {
    const y = hgt(x, z),
      lean = (r() - 0.5) * 0.3,
      w = 0.7 + hh * 0.05;
    SB(x - w / 2, y - hh, z, w, hh + 0.6, w, 0x17120f, 0, lean);
    SB(x - w * 0.8, y - 1.2, z - 0.1, w * 1.6, 1.6, w * 1.3, 0x17120f, 0, lean);
    SB(x - w * 0.2 + Math.sin(lean) * hh * 0.5, y - hh - 1.1, z + 0.1, w * 0.4, 1.4, w * 0.4, 0x17120f, 0, lean + 0.3); // splintered top
    for (let b = 0; b < 3; b++) {
      const by = y - hh * (0.45 + r() * 0.5),
        dd = r() < 0.5 ? -1 : 1,
        bl = 1.5 + r() * 3,
        ba = dd * (0.5 + r() * 0.6);
      SB(x + dd * bl * 0.45 - bl / 2 + Math.sin(lean) * (y - by) * 0.5, by - 0.5, z + 0.1, bl, 0.3, 0.3, 0x17120f, 0, -ba);
    }
  };
  for (let k = 0; k < 20; k++) tree(-40 + r() * (W + 80), T + 6 + r() * 84, 5 + r() * 9);
  // a line of telegraph poles marching off towards the ridge
  {
    const bx = 20 + r() * (W - 60),
      sl = (r() - 0.5) * 1.2;
    for (let k = 0; k < 6; k++) {
      const z = T + 10 + k * 15,
        x = bx + k * 15 * sl + (r() - 0.5),
        y = hgt(x, z),
        lean = (r() - 0.5) * (k % 3 === 1 ? 0.9 : 0.2);
      SB(x - 0.25, y - 11, z, 0.5, 11.5, 0.5, WOOD, 0, lean);
      SB(x - 1.6 + Math.sin(lean) * 4.6, y - 10.2, z, 3.2, 0.35, 0.35, WOOD, 0, lean);
      SB(x - 1.2 + Math.sin(lean) * 4, y - 9.1, z, 2.4, 0.3, 0.3, WOOD, 0, lean);
    }
  }
  // sandbagged posts just behind the line
  for (let k = 0; k < 7; k++) {
    const x0 = -20 + r() * (W + 40),
      z = T + 1.2 + r() * 5,
      n = 4 + ((r() * 5) | 0);
    for (let row = 0; row < 3; row++)
      for (let b = 0; b < n - row; b++) {
        const x = x0 + b * 1.55 + row * 0.75,
          y = hgt(x + 0.7, z);
        SB(x, y - 0.8 * (row + 1) + 0.1, z, 1.45, 0.72, 1.1, (b + row) & 1 ? 0x6e6144 : 0x7c6e4e);
      }
  }
  // graves: rough crosses, a rifle stuck in the ground with a helmet on it
  {
    const gx = -10 + r() * (W - 10),
      gz = T + 7 + r() * 6;
    for (let k = 0; k < 7; k++) {
      const x = gx + (k % 4) * 2.6 + r(),
        z = gz + ((k / 4) | 0) * 3,
        y = hgt(x, z),
        lean = (r() - 0.5) * 0.3;
      SB(x - 0.12, y - 2.3, z, 0.24, 2.5, 0.24, 0x3a2e22, 0, lean);
      SB(x - 0.6, y - 1.9, z, 1.2, 0.24, 0.24, 0x3a2e22, 0, lean);
    }
    const x = gx - 3,
      y = hgt(x, gz);
    SB(x - 0.08, y - 2.6, gz, 0.16, 2.8, 0.16, 0x2a221a, 0, 0.08);
    SB(x - 0.55, y - 3.0, gz - 0.3, 1.1, 0.45, 0.9, 0x3c4030);
  }
  // a tank, knocked out and burning
  {
    const x = 16 + r() * (W - 60),
      z = T + 20 + r() * 12,
      y = hgt(x + 5, z + 2) + 0.4,
      tl = (r() - 0.5) * 0.24,
      HULL = 0x2b2a22;
    SB(x, y - 3.4, z, 11, 3.2, 4.6, HULL, 0, tl);
    SB(x + 0.6, y - 4.4, z + 0.5, 6, 1.1, 3.6, 0x24231c, 0, tl);
    SB(x - 1.6, y - 4.3, z - 0.3, 4.2, 1.3, 1.1, IRON, 0, tl - 0.62); // the tracks climbing at the nose
    SB(x - 1.6, y - 4.3, z + 3.8, 4.2, 1.3, 1.1, IRON, 0, tl - 0.62);
    SB(x - 0.4, y - 1.2, z - 0.4, 12, 1.2, 1.2, IRON, 0, tl);
    SB(x - 0.4, y - 1.2, z + 3.8, 12, 1.2, 1.2, IRON, 0, tl);
    SB(x + 3.4, y - 3.3, z - 1.3, 3.2, 1.8, 1.2, HULL, 0, tl); // sponson, and its gun
    SB(x + 0.6, y - 2.7, z - 1.1, 3.4, 0.32, 0.32, 0x15140f, 0, tl + 0.12);
    SB(x + 3.6, y - 5.3, z + 1.4, 1.8, 1, 1.8, 0x24231c, 0, tl);
    SB(x + 6, y - 3.7, z + 1, 2.4, 0.5, 2.4, 0xb04a16, 0.9, tl); // the fire inside, through a torn plate
    fieldFires.push({ x: x + 7, y: y - 4.2, z: z + 2, s: 1.3 });
  }
  // a ruined farm: one gable and the chimney still standing
  {
    const x = 10 + r() * (W - 50),
      z = T + 58 + r() * 16,
      y = hgt(x + 7, z) + 0.6,
      BR = 0x2a1f1a;
    SB(x, y - 8, z + 6, 15, 8.5, 0.9, BR);
    SB(x, y - 5, z, 0.9, 5.5, 6.9, BR);
    SB(x + 14.1, y - 9, z, 0.9, 9.5, 6.9, BR);
    for (let k = 0; k < 5; k++) SB(x + 14.1, y - 10 - k * 1.1, z + 0.7 * (k + 1), 0.9, 1.2, 6.9 - 1.4 * (k + 1), BR); // the gable, stepped
    SB(x, y - 3.2, z, 5, 3.6, 0.9, BR);
    SB(x + 7.5, y - 6, z, 2.4, 6.4, 0.9, BR);
    SB(x + 11.8, y - 2.4, z, 2.4, 2.8, 0.9, BR);
    SB(x + 2.2, y - 13.5, z + 5.4, 1.7, 13.8, 1.7, 0x231a16); // chimney
    SB(x + 4, y - 8.4, z + 2, 9, 0.4, 0.4, WOOD, 0, 0.42); // fallen roof timbers
    SB(x + 6, y - 7.2, z + 4, 9, 0.4, 0.4, WOOD, 0, -0.3);
    SB(x + 9, y - 2.2, z + 2.6, 3, 0.6, 2.4, 0x8a3a12, 0.8);
    fieldFires.push({ x: x + 10, y: y - 3, z: z + 3.5, s: 1.6 });
  }
  // a smashed limber and its wheel, an ammunition dump, obstacles
  for (let k = 0; k < 3; k++) {
    const x = -10 + r() * (W + 20),
      z = T + 5 + r() * 26,
      y = hgt(x, z),
      a0 = r() * 3;
    for (let s = 0; s < 4; s++) SB(x - 1.5, y - 1.75, z, 3, 0.22, 0.22, WOOD, 0, a0 + s * 0.785);
    for (let s = 0; s < 8; s++) {
      const a = a0 + s * 0.785 + 0.39;
      SB(x + Math.cos(a) * 1.5 - 0.62, y - 1.64 + Math.sin(a) * 1.5 - 0.14, z - 0.02, 1.24, 0.28, 0.28, IRON, 0, a + 1.571);
    }
    SB(x + 2, y - 1.3, z + 0.6, 4.5, 1.2, 2.4, 0x2a2118, 0, 0.2);
    SB(x + 5.5, y - 2.1, z + 1.4, 4, 0.3, 0.3, WOOD, 0, -0.45);
  }
  for (let k = 0; k < 9; k++) {
    // knife-rests
    const x = -30 + r() * (W + 60),
      z = T + 8 + r() * 44,
      y = hgt(x, z);
    SB(x - 2.2, y - 1.3, z, 4.4, 0.26, 0.26, WOOD);
    for (const e of [-1.9, 1.9]) {
      SB(x + e - 1.1, y - 1.3, z - 0.1, 2.2, 0.24, 0.24, WOOD, 0, 0.9);
      SB(x + e - 1.1, y - 1.3, z + 0.1, 2.2, 0.24, 0.24, WOOD, 0, -0.9);
    }
  }
  for (let k = 0; k < 5; k++) {
    // crates and spent cases
    const x = r() * W,
      z = T + 1.5 + r() * 7,
      y = hgt(x, z);
    SB(x, y - 1.5, z, 2.2, 1.5, 1.6, 0x4a3a22);
    SB(x + 1.9, y - 1.1, z + 0.3, 1.8, 1.1, 1.4, 0x40321e, 0, 0.12);
    SB(x + 0.3, y - 2.5, z + 0.2, 1.7, 1, 1.3, 0x4a3a22, 0, -0.06);
    for (let s = 0; s < 4; s++) SB(x - 1.6 + s * 0.42, y - 1.05, z + 0.4 + (s & 1) * 0.3, 0.3, 1.1, 0.3, 0x7a6426);
  }

  // ---- the ridges beyond: flat silhouettes in the haze
  const ridge = (wpx, hpx, base, rough, sd, deco) => {
    const c = document.createElement('canvas');
    c.width = wpx;
    c.height = hpx;
    const x2 = c.getContext('2d'),
      hill = x => base + (fbm(x * rough, 0, seed + sd, 3) - 0.5) * hpx * 0.34;
    x2.fillStyle = '#fff';
    for (let x = 0; x < wpx; x++) {
      const y = Math.floor(hill(x));
      x2.fillRect(x, y, 1, hpx - y);
    }
    deco(x2, hill);
    return c;
  };
  const stump = (x2, hill, tx, th) => {
    const base = Math.floor(hill(tx));
    x2.fillRect(tx, base - th, 2, th);
    x2.fillRect(tx - 1, base - 5, 4, 5);
    for (let b = 0; b < 4; b++) {
      const by = base - th + 3 + ((r() * (th - 8)) | 0),
        d = r() < 0.5 ? -1 : 1,
        bl = 3 + ((r() * 8) | 0);
      for (let j = 1; j <= bl; j++) x2.fillRect(tx + d * j + (d < 0 ? 0 : 1), by - ((j * (0.5 + r() * 0.3)) | 0), 1, j < 3 ? 2 : 1);
    }
  };
  // near ridge: a village shot to pieces
  G.addRidge(
    ridge(1024, 150, 98, 0.012, 400, (x2, hill) => {
      for (let k = 0; k < 16; k++) stump(x2, hill, 10 + ((r() * 1000) | 0), 14 + ((r() * 30) | 0));
      const vx = 250 + ((r() * 420) | 0);
      for (let k = 0; k < 7; k++) {
        const hx = vx + k * 30 + ((r() * 10) | 0),
          hb = Math.floor(hill(hx + 8)),
          hw = 16 + ((r() * 12) | 0),
          hh = 10 + ((r() * 10) | 0);
        x2.fillRect(hx, hb - hh, hw, hh + 4);
        x2.beginPath();
        x2.moveTo(hx, hb - hh);
        x2.lineTo(hx + hw * 0.3, hb - hh - 9 - r() * 6);
        x2.lineTo(hx + hw * 0.45, hb - hh - 3);
        x2.lineTo(hx + hw * 0.6, hb - hh - 7);
        x2.lineTo(hx + hw * 0.8, hb - hh);
        x2.fill();
        x2.clearRect(hx + 3, hb - hh + 4, 4, 5);
        if (r() < 0.6) x2.clearRect(hx + hw - 7, hb - hh, 7, 3 + ((r() * 6) | 0));
      }
      // the church: tower holed, spire gone
      const cx = vx + 90,
        cb = Math.floor(hill(cx));
      x2.fillRect(cx, cb - 46, 13, 48);
      x2.beginPath();
      x2.moveTo(cx, cb - 46);
      x2.lineTo(cx + 3, cb - 58);
      x2.lineTo(cx + 6, cb - 50);
      x2.lineTo(cx + 9, cb - 54);
      x2.lineTo(cx + 13, cb - 46);
      x2.fill();
      x2.clearRect(cx + 4, cb - 40, 5, 8);
      x2.clearRect(cx + 8, cb - 30, 5, 5);
      x2.fillRect(cx + 13, cb - 20, 30, 22);
      for (let x = 6; x < 1024; ) {
        // pickets and wire along the crest
        const nx = x + 22 + ((r() * 16) | 0),
          b0 = Math.floor(hill(x)),
          b1 = Math.floor(hill(nx));
        x2.fillRect(x, b0 - 8, 1, 8);
        if (r() < 0.75)
          for (let j = 0; j <= nx - x; j++) {
            const u = j / (nx - x),
              y = b0 - 7 + (b1 - b0) * u + Math.sin(u * 3.14) * 2.5;
            if (j % 5 !== 4) x2.fillRect(x + j, y | 0, 1, 1);
          }
        x = nx;
      }
    }),
    -150,
    W + 150,
    SKY - 62,
    SKY + 14,
    146,
    [0.066, 0.04, 0.042]
  );
  // far ridge: a wood reduced to poles, half lost in the smoke
  G.addRidge(
    ridge(1024, 128, 78, 0.007, 430, (x2, hill) => {
      for (let k = 0; k < 60; k++) {
        const tx = (r() * 1024) | 0,
          base = Math.floor(hill(tx)),
          th = 6 + ((r() * 16) | 0);
        x2.fillRect(tx, base - th, 1 + (r() < 0.3 ? 1 : 0), th);
        if (r() < 0.5) x2.fillRect(tx - 2, base - th + 2 + ((r() * 5) | 0), 5, 1);
      }
    }),
    -230,
    W + 230,
    SKY - 78,
    SKY + 16,
    250,
    [0.2, 0.095, 0.075]
  );
}

// ---------- cosmetic effects that live only in the renderer: fireballs, flying earth, trails
const fx3 = [];
let fxView = null;
function fxAdd(k, x, y, z, vx, vy, vz, life, s, c0, c1, c2) {
  if (fx3.length > 900) fx3.shift();
  fx3.push({ k, x, y, z, vx, vy, vz, life, max: life, s, c0, c1, c2, sd: Math.random(), rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.3 });
}
// light the renderer's own fire throws, after the game's flash has gone
function fxLights(seedL) {
  for (const p of fx3)
    if (p.k === 'fire' && p.s > 2.5) {
      const a = p.life / p.max;
      seedL(p.x, p.y, a * 2.6, a * 1.5, a * 0.5);
    }
}
let G3DEPTH = 6;
const DEBRIS = [0x5a4632, 0x6a5440, 0x4a3828, 0x3e3026, 0x74604a, 0x57575c];
function fxBlast(f, mult) {
  const R = f.r / 3.2, // back to the blast's radius in cells
    rnd = Math.random;
  if (f.cold) {
    for (let k = 0; k < 14 * mult; k++) {
      const a = rnd() * 6.28,
        sp = 0.1 + rnd() * 0.35;
      fxAdd('mote', f.x, f.y, 1 + rnd() * 2, Math.cos(a) * sp, Math.sin(a) * sp, (rnd() - 0.5) * 0.1, 50 + rnd() * 40, 0.5 + rnd() * 0.6, 0.35, 1, 0.75);
    }
    fxAdd('ring', f.x, f.y, -0.5, 0, 0, 0, 26, R * 1.2, 0.3, 0.9, 0.7);
    return;
  }
  if (R < 2) return;
  fxAdd('ring', f.x, f.y, -0.6, 0, 0, 0, 16, R * 1.4, 1, 0.8, 0.5);
  fxAdd('flashb', f.x, f.y, -0.8, 0, 0, 0, 9, R * 3.2, 1, 0.7, 0.4);
  // what it leaves: a scorch on the earth, smoke that hangs about, and dust shaken out of every roof below
  let nsc = 0;
  for (const p of fx3) if (p.k === 'scorch') nsc++;
  if (nsc < 30 && f.y > SKY - 4) fxAdd('scorch', f.x, f.y, -0.03, 0, 0, 0, 2400, R * 1.2, 0, 0, 0);
  for (let k = 0; k < 3 * mult; k++) fxAdd('smoke', f.x + (rnd() - 0.5) * R, f.y + (rnd() - 0.5) * R * 0.6, 0.5 + rnd() * 3, (rnd() - 0.5) * 0.02, -0.012 - rnd() * 0.02, 0, 300 + rnd() * 220, R * (0.9 + rnd() * 0.7), 0.13, 0.115, 0.1);
  for (let k = 0; k < 16 * mult; k++) {
    const x = Math.floor(f.x + (rnd() - 0.5) * R * 9);
    if (x < 1 || x >= W - 1) continue;
    for (let y = Math.max(SKY, Math.floor(f.y) + 1), n = 0; n < R * 5 + 12 && y < H - 2; y++, n++)
      if (SOLID[g[y * W + x]] && g[(y + 1) * W + x] === E && bgc[(y + 1) * W + x]) {
        const dl = rnd() * 14;
        for (let j = 0; j < 3; j++) fxAdd('dust', x + rnd(), y + 1.1, 0.6 + rnd() * (G3DEPTH - 1.5), (rnd() - 0.5) * 0.02, 0.03 + rnd() * 0.05, 0, 38 + dl + rnd() * 30, 0.16 + rnd() * 0.2, DEBRIS[(rnd() * 4) | 0], dl, 0);
        fxAdd('smoke', x + 0.5, y + 1.6, 1 + rnd() * 3, 0, 0.012, 0, 60 + rnd() * 40, 0.9 + rnd() * 0.6, 0.26, 0.21, 0.15);
        break;
      }
  }
  const nf = Math.round((4 + R * 0.9) * mult);
  for (let k = 0; k < nf; k++) {
    const a = rnd() * 6.28,
      d = rnd() * R * 0.55,
      sp = 0.03 + rnd() * 0.1;
    fxAdd('fire', f.x + Math.cos(a) * d, f.y + Math.sin(a) * d * 0.8, -0.4 + rnd() * 1.6, Math.cos(a) * sp, Math.sin(a) * sp - 0.05, -0.01, 16 + rnd() * 16 + R, R * (0.6 + rnd() * 0.7), 1, 1, 1);
  }
  const ns = Math.round((3 + R * 0.8) * mult);
  for (let k = 0; k < ns; k++) {
    const a = rnd() * 6.28,
      d = rnd() * R * 0.7;
    fxAdd('smoke', f.x + Math.cos(a) * d, f.y + Math.sin(a) * d * 0.7, 0.3 + rnd() * 2.5, (rnd() - 0.5) * 0.06, -0.04 - rnd() * 0.07, 0, 90 + rnd() * 110, R * (0.7 + rnd() * 0.8), 0.2, 0.17, 0.15);
  }
  const nd = Math.round((6 + R * 2.2) * mult);
  for (let k = 0; k < nd; k++) {
    const a = -Math.PI * rnd(),
      sp = 0.15 + rnd() * (0.35 + R * 0.035);
    fxAdd('debris', f.x + (rnd() - 0.5) * R * 0.5, f.y + (rnd() - 0.5) * R * 0.3, 0.5 + rnd(), Math.cos(a) * sp, Math.sin(a) * sp - 0.12, -0.03 - rnd() * 0.14, 50 + rnd() * 50, 0.3 + rnd() * 0.55, DEBRIS[(rnd() * DEBRIS.length) | 0], 0, 0);
  }
  const ne = Math.round((4 + R * 1.2) * mult);
  for (let k = 0; k < ne; k++) {
    const a = rnd() * 6.28,
      sp = 0.25 + rnd() * 0.7;
    fxAdd('ember', f.x, f.y, 0.5 + rnd(), Math.cos(a) * sp, Math.sin(a) * sp - 0.25, -rnd() * 0.08, 26 + rnd() * 34, 0.28 + rnd() * 0.3, 1.8, 1.1, 0.35);
  }
}
function fxStep(G, dt, mult) {
  const fr = dt * 60,
    vw = net.on ? net.view : 'me';
  if (vw !== fxView) {
    fx3.length = 0; // looking at a different bunker now
    fxView = vw;
  }
  if (fr <= 0) return;
  for (const f of flashes)
    if (!f.fx3) {
      f.fx3 = 1;
      if (f.life > f.max * 0.5) fxBlast(f, mult);
    }
  // trails behind everything that falls
  for (const s of shells) {
    if (s.burrow) continue;
    const met = isMet(s.kind);
    if (met) {
      const big = s.kind === 'giant' ? 2.4 : 1;
      for (let k = 0; k < 2; k++) fxAdd('fire', s.x - s.vx * k * 0.5, s.y - s.vy * k * 0.5, 1.5, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, 0, 14 + Math.random() * 10, (1.3 + Math.random() * 0.8) * big, 1, 1, 1);
      if (Math.random() < 0.6 * mult) fxAdd('smoke', s.x, s.y, 1.6, 0, 0, 0, 80, 1.6 * big, 0.2, 0.16, 0.14);
      if (Math.random() < 0.5 * mult) fxAdd('ember', s.x, s.y, 1.5, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, 0, 30, 0.3, 1.8, 1, 0.3);
    } else if (Math.random() < 0.7 * mult) fxAdd('smoke', s.x, s.y - 1.5, 1.6, 0, 0, 0, 26, s.kind === 'buster' ? 1.1 : 0.6, 0.3, 0.29, 0.28);
  }
  for (const gn of gens)
    if (gn.oc && Math.random() < 0.5) {
      const a = Math.random() * 6.28;
      fxAdd('ember', gn.x + 9, gn.y + 4, 1.5, Math.cos(a) * 0.3, Math.sin(a) * 0.3 - 0.1, -0.03, 14 + Math.random() * 10, 0.22, 1.2, 1.5, 2.2);
    }
  for (let k = fx3.length - 1; k >= 0; k--) {
    const p = fx3[k];
    p.life -= fr;
    if (p.life <= 0) {
      fx3[k] = fx3[fx3.length - 1];
      fx3.pop();
      continue;
    }
    p.x += p.vx * fr;
    p.y += p.vy * fr;
    p.z += p.vz * fr;
    p.rot += p.vr * fr;
    if (p.k === 'debris' || p.k === 'ember') p.vy += 0.018 * fr;
    else if (p.k === 'dust') p.vy += 0.006 * fr;
    else if (p.k === 'smoke') {
      p.vy -= 0.0004 * fr;
      p.vx *= 0.985;
    } else if (p.k === 'fire') {
      p.vx *= 0.93;
      p.vy = p.vy * 0.93 - 0.004 * fr;
    } else if (p.k === 'mote') {
      p.vx *= 0.96;
      p.vy = p.vy * 0.96 - 0.002 * fr;
    }
  }
}
function fxDraw(G) {
  const S = G.spr,
    B = G.box;
  for (const p of fx3) {
    const a = p.life / p.max;
    if (p.k === 'fire') {
      // white-hot, then orange, then it goes out into smoke
      const sz = p.s * (0.7 + (1 - a) * 1.3),
        h = a * a;
      S(0, p.x, p.y, p.z, sz * 2.2, sz * 2.2, 1.7 * h + 0.5 * a, 0.8 * h * a + 0.12 * a, 0.2 * h * h, 0.25 * (1 - a) * a * 4);
    } else if (p.k === 'smoke') {
      const sz = p.s * (1 + (1 - a) * 1.8),
        al = Math.min(1, (1 - a) * 6) * a * 0.62;
      S(1, p.x, p.y, p.z, sz * 2, sz * 2, p.c0 * al, p.c1 * al, p.c2 * al, al, p.rot, p.sd);
    } else if (p.k === 'debris') B(p.x, p.y, p.z, p.s, p.s, p.s, p.c0, 0, p.rot);
    else if (p.k === 'ember') S(0, p.x, p.y, p.z, p.s * 2.4, p.s * 2.4, p.c0 * a, p.c1 * a * a, p.c2 * a * a, 0);
    else if (p.k === 'ring') {
      const sz = p.s * (0.6 + (1 - a) * 3.4);
      S(3, p.x, p.y, p.z, sz * 2, sz * 2, p.c0 * a * 0.5, p.c1 * a * 0.5, p.c2 * a * 0.5, 0);
    } else if (p.k === 'flashb') S(4, p.x, p.y, p.z, p.s * 2, p.s * 2, p.c0 * a * 1.3, p.c1 * a * 1.3, p.c2 * a * 1.3, 0);
    else if (p.k === 'mote') S(0, p.x, p.y, p.z, p.s * 2, p.s * 2, p.c0 * a, p.c1 * a, p.c2 * a, 0);
    else if (p.k === 'dust') B(p.x, p.y, p.z, p.s, p.s * 1.6, p.s, p.c0);
    else if (p.k === 'scorch') {
      const al = Math.min(1, a * 5) * 0.42;
      S(0, p.x, p.y, p.z, p.s * 2.6, p.s * 2, 0, 0, 0, al);
    }
  }
}

// ---------- everything that moves, every frame
function draw3D(G, dt, flat) {
  const B = G.box,
    S = G.spr,
    T = G.DEPTH,
    V = G.view,
    tk = tick,
    time = G.time(),
    mult = [0.4, 0.65, 1][G.fx],
    zl = scale / (cv.width / VIEWW),
    wide = 1 + 0.45 * Math.max(0, Math.min(1, 1.9 - zl)); // people are drawn broader when the camera is pulled back, so they still read
  G3DEPTH = T;
  const seen = (y, m) => y > V.y0 - (m || 14) && y < V.y0 + V.h + (m || 14);
  // a round glow of light
  const glow = (x, y, z, s, r, gg, b) => S(0, x, y, z, s, s, r, gg, b, 0);
  // a bar pivoting about one end: limbs, barrels, spokes
  const limb = (x, y, z, len, th, d, ang, col, em) => B(x + (Math.sin(ang) * len) / 2 - th / 2, y + (Math.cos(ang) * len) / 2 - len / 2, z, th, len, d, col, em, -ang);
  // a wheel on the cut-face side of a machine: hub, spokes and a rim of short bars
  const wheel = (cx, cy, z, rad, a, col, rimc, n) => {
    for (let k = 0; k < 2; k++) B(cx - rad, cy - 0.16, z, rad * 2, 0.32, 0.3, col, 0, a + k * 1.571);
    const seg = (6.283 * rad) / n;
    for (let k = 0; k < n; k++) {
      const an = a + (k * 6.283) / n;
      B(cx + Math.cos(an) * rad - seg * 0.56, cy + Math.sin(an) * rad - 0.2, z - 0.04, seg * 1.12, 0.4, 0.38, rimc, 0, an + 1.571);
    }
    B(cx - 0.34, cy - 0.34, z - 0.1, 0.68, 0.68, 0.5, rimc);
  };
  // a lantern on a wire, and the light it throws
  const lantern = (x, y, z, on, k) => {
    B(x - 0.06, y - 1, z + 0.24, 0.12, 1.1, 0.12, 0x1a1612);
    B(x - 0.36, y, z, 0.72, 0.2, 0.72, 0x2a2420);
    B(x - 0.26, y + 0.2, z + 0.1, 0.52, 0.6, 0.52, on ? 0xffe6a8 : 0x9a8250, on ? 2.2 * k : 0.3);
    B(x - 0.36, y + 0.8, z, 0.72, 0.16, 0.72, 0x2a2420);
    if (on) {
      glow(x, y + 0.5, z + 0.3, 3.4, 1.3 * k, 0.86 * k, 0.36 * k);
      glow(x, y + 1.2, z + 0.3, 11, 0.2 * k, 0.12 * k, 0.045 * k);
    }
  };
  // a soft shadow on the floor under something
  const shadow = (x, y, z, w) => S(0, x, y - 0.05, z, w, 0.9, 0, 0, 0, 0.5);
  // a person: feet at (x .. x+1.3, y). o: coat, legs, skin, hat colours; st step 0/1; kind of hat; scale
  const figure = (x, y, z, f, o) => {
    const s = o.s || 1,
      cx = x + 0.65,
      st = o.st || 0,
      sx = s * (o.wide || 1),
      L = (dx, dy, dz, w, h, d, c, em) => B(cx + dx * sx, y + dy * s, z + dz, w * sx, h * s, d, c, em === undefined ? o.em || 0.12 : em);
    shadow(cx, y, z + 0.4, 2.6 * sx);
    shadow(cx, y, z + 0.4, 1.5 * sx);
    if (o.climb) {
      const c = o.c2 ? 0.4 : 0;
      L(-0.85, -3.7 + c, 0.1, 0.32, 1.1, 0.4, o.coat);
      L(0.53, -3.2 - c, 0.1, 0.32, 1.1, 0.4, o.coat);
      L(-0.5, -1.8, 0.1, 0.45, 1.8 - c, 0.5, o.legs);
      L(0.05, -1.8, 0.1, 0.45, 1.4 + c, 0.5, o.legs2 || o.legs);
    } else {
      L(-0.5 + st * 0.28, -1.8, 0.08, 0.46, 1.8, 0.5, o.legs);
      L(0.04 - st * 0.28, -1.8, 0.36, 0.46, 1.8, 0.5, o.legs2 || o.legs);
      L(f > 0 ? -0.78 : 0.5, -3.55, 0.3, 0.3, 1.5, 0.42, o.coat2 || o.coat); // the far arm
    }
    L(-0.55, -3.7, 0, 1.1, 1.95, 0.8, o.coat);
    if (o.belt) L(-0.58, -2.15, -0.03, 1.16, 0.3, 0.86, o.belt);
    L(-0.45, -4.5, 0.06, 0.9, 0.82, 0.7, o.skin);
    if (!o.climb) L(f > 0 ? 0.3 : -0.52, -4.26, 0.02, 0.22, 0.24, 0.1, 0x2a2018); // eye
    if (o.hat === 'tin') {
      L(-0.82, -4.95, -0.16, 1.64, 0.3, 1.14, o.hatc);
      L(-0.46, -5.28, 0.05, 0.92, 0.36, 0.72, o.hatc);
    } else if (o.hat === 'coal') {
      L(-0.62, -5.0, -0.06, 1.24, 0.55, 0.94, o.hatc);
      L(-0.4, -5.3, 0.1, 0.8, 0.32, 0.62, o.hatc);
      L(f > 0 ? 0.56 : -0.86, -4.74, -0.06, 0.3, 0.3, 0.94, o.hatc);
    } else if (o.hat === 'cap') L(-0.5, -4.98, 0, 1, 0.5, 0.8, o.hatc);
  };
  const MINER = { em: 0.34, coat: 0xa08a52, _c: 0x8a7848, coat2: 0x74643c, legs: 0x4f4229, legs2: 0x40351f, belt: 0x3a2e1c, skin: 0xd0a47c, hat: 'tin', hatc: 0x6a6840 },
    MEDIC = { coat: 0xe8e2d0, coat2: 0xcfc8b4, legs: 0x4a4a48, legs2: 0x3a3a38, skin: 0xd0a47c, hat: 'cap', hatc: 0xe8e2d0 },
    HUN = { coat: 0x5c6650, coat2: 0x4c5644, legs: 0x3a4232, legs2: 0x2c3226, belt: 0x23261c, skin: 0xb8906a, hat: 'coal', hatc: 0x3d4436, s: 0.84 };

  // ---- generators: an engine, its flywheel and a dynamo in a timber bay
  for (const gn of gens) {
    genExtras(gn);
    const { x, y, w, h } = gn,
      yf = y + h,
      hurt = gn.hit > 0;
    if (!seen(y)) continue;
    const dead = gn.hp / gn.max < 0.35,
      a = tk * (gn.oc ? 0.3 : gn.choked ? 0.05 : 0.15);
    B(x + 1.2, yf - 0.45, 0.7, 11.6, 0.45, 3.2, 0x2a2622); // skid
    B(x + 1.8, yf - 3.5, 1.3, 5, 3.05, 2.3, hurt ? 0x8a3a2a : 0x46523f); // engine block
    for (let k = 0; k < 3; k++) {
      B(x + 2.2 + k * 1.55, yf - 4.4, 1.6, 1.1, 0.95, 1.7, 0x5c6850);
      B(x + 2.5 + k * 1.55, yf - 4.75 - (((tk >> 2) + k) % 3 === 0 ? 0.18 : 0), 2.0, 0.5, 0.4, 0.9, 0x8a8f80); // rockers ticking
    }
    wheel(x + 4.3, yf - 2.3, 0.75, 1.75, a, 0xb9c2a8, 0x2a2e26, 10);
    B(x + 7.7, yf - 3.3, 1.2, 3.1, 2.85, 2.2, 0x50525a); // dynamo
    for (let k = 0; k < 3; k++) B(x + 8 + k * 0.95, yf - 3.42, 1.1, 0.45, 3.0, 2.4, 0xc07a36, gn.oc ? 0.8 + rand() * 0.8 : 0.08);
    B(x + 6.1, yf - 2.42, 0.9, 1.7, 0.2, 0.3, 0x15130f, 0, 0.08); // belt
    B(x + 6.1, yf - 2.0, 0.9, 1.7, 0.2, 0.3, 0x15130f, 0, -0.08);
    B(x + 11.1, yf - 5.2, 3.5, 2.5, 2.9, 0.6, 0x2e2a26); // switchboard
    for (let k = 0; k < 3; k++) {
      const on = (tk >> 4) % 3 === k;
      B(x + 11.35 + k * 0.72, yf - 4.85, 3.38, 0.46, 0.46, 0.14, on ? 0xffe9a8 : 0x7a6a3a, on ? 1.6 : 0.1);
    }
    const sc = gn.oc ? ((tk >> 2) & 1 ? 0xffb040 : 0xff6020) : dead ? ((tk >> 3) & 1 ? 0xe04a30 : 0x5a1a10) : 0x7fa050;
    B(x + 11.35, yf - 3.85, 3.38, 1.9, 0.5, 0.14, sc, gn.oc || (dead && (tk >> 3) & 1) ? 2 : 0.7);
    B(x + 11.5, yf - 2.2, 1.1, 1.3, 2.2, 1.3, 0x4f5058); // fuel drum
    B(x + 11.45, yf - 1.7, 1.05, 1.4, 0.22, 1.4, 0xc8a040);
    B(x + w - 3.1, y - 3, 3.5, 0.75, yf - 4.1 - (y - 3), 0.75, 0x3a3630); // exhaust up through the beam
    B(x + 6.4, yf - 4.9, 3.5, w - 3.1 - 6.4 + 0.75, 0.6, 0.6, 0x3a3630);
    lantern(x + w / 2, y + 1.1, 1.4, (tk >> 5) % 9 !== 0, 1);
    if (gn.oc) {
      const fl = 0.6 + rand() * 0.6;
      glow(x + 9, yf - 2, 0.9, 7, 0.5 * fl, 0.7 * fl, 1.1 * fl);
      S(4, x + 8 + rand() * 2.6, yf - 3.4 + rand() * 2.6, 0.9, 2.2, 2.2, 1.2, 1.6, 2.4, 0);
    }
    if (hurt) glow(x + w / 2, y + h / 2, 0.5, 12, 0.9, 0.12, 0.05);
    if (dead && (tk >> 2) % 3 === 0) S(1, x + 4 + rand() * 4, yf - 4.6 - rand(), 1.6, 1.6, 1.6, 0.05, 0.05, 0.05, 0.35, rand() * 6, rand());
  }
  // ---- rooms: dug-outs with people at work in them
  for (const r of rooms) {
    const { x, y, w, h } = r,
      yf = y + h;
    const people = r.kind === 'miners' ? null : roomPeople(r);
    if (!seen(y)) continue;
    lantern(x + w / 2 + 0.5, y + 1.1, 1.5, (tk >> 5) % 9 !== 0, r.kind === 'hospital' ? 0.9 : 1);
    if (r.kind === 'miners') {
      // bunks, a stove, picks on the rack, a tally board of who's still with us
      for (const px0 of [x + 1.2, x + 6.4]) B(px0, y + 1.1, 2.3, 0.3, h - 1.1, 0.3, 0x5a4226);
      for (let k = 0; k < 2; k++) {
        B(x + 1.2, y + 2.5 + k * 2.2, 2.3, 5.5, 0.3, 2, 0x6a5032);
        B(x + 1.5, y + 2.15 + k * 2.2, 2.4, 4.9, 0.36, 1.8, k ? 0x7f8468 : 0xa89a78);
        B(x + 1.5, y + 2.0 + k * 2.2, 2.5, 1.1, 0.4, 1.4, 0xd8d0bc);
      }
      B(x + 8.2, yf - 1.7, 2.4, 1.7, 1.7, 1.6, 0x34343a); // stove
      B(x + 8.5, yf - 1.1, 2.34, 1.1, 0.4, 0.1, 0xff8a28, 2.2);
      B(x + 8.8, y, 2.9, 0.5, h - 1.7, 0.5, 0x2c2c30);
      glow(x + 9, yf - 0.9, 2.2, 4.5, 0.8, 0.34, 0.08);
      B(x + w - 5.4, y + 1.6, 4.0, 4.6, 0.3, 0.3, 0x5a4226); // rack
      for (let k = 0; k < 3; k++) {
        limb(x + w - 4.6 + k * 1.5, y + 1.7, 3.6, 3.6, 0.26, 0.26, 0.12, 0x6a5030);
        B(x + w - 5.4 + k * 1.5, y + 1.7, 3.5, 1.7, 0.36, 0.3, 0xb8bcc2, 0, 0.25);
      }
      const crew = diggers.filter(d => d.hut === r).length;
      B(x + 7.6, y + 1.1, T - 0.5, 7.2, 2.2, 0.2, 0x2a2118);
      for (let k = 0; k < crewSize(); k++) B(x + 8 + (k % 6) * 1.1, y + 1.4 + ((k / 6) | 0) * 0.9, T - 0.6, 0.7, 0.7, 0.14, k < crew ? 0x9fd07a : 0x5a2a20, k < crew ? 0.9 : 0);
      continue;
    }
    if (r.kind === 'listen') {
      B(x + 1.8, yf - 2.1, 1.6, 6.4, 0.4, 1.9, 0x6a5032); // desk
      for (const lx of [x + 2, x + 7.6]) B(lx, yf - 1.7, 1.8, 0.4, 1.7, 0.4, 0x4a3a26);
      B(x + 3.8, yf - 3.2, 1.9, 2.2, 1.1, 1.3, 0x3a3834); // the geophone set
      B(x + 4.3, yf - 3.75, 2.2, 1.1, 0.55, 0.7, 0x9a8a60);
      limb(x + 6.4, yf - 2.6, 2.2, 2.2, 0.5, 0.5, 2.5, 0xa08840); // listening horn
      figure(x + 8.6, yf, 1.9, -1, { coat: 0x6b6a3e, legs: 0x3a3226, skin: 0xc8a07a, hat: 'cap', hatc: 0x2a2826 });
      B(x + 11.6, y + 2.3, T - 1.2, 4, 3.3, 1, 0x262a26); // oscilloscope
      B(x + 11.9, y + 2.6, T - 1.28, 3.4, 2.3, 0.1, 0x0c160e, 0.2);
      for (let k = 0; k < 7; k++) {
        const v = Math.abs(Math.sin(time * 5 + k * 1.3)) * (soldiers.some(s2 => s2.tun) ? 1 : 0.35);
        B(x + 12.05 + k * 0.45, y + 3.75 - v * 1.0, T - 1.34, 0.3, 0.15 + v * 2, 0.1, 0x7ee06a, 1.8);
      }
      if (soldiers.some(s2 => s2.tun && s2.revealed)) {
        const on = (tk >> 3) & 1;
        B(x + w - 2.6, y + 1.2, T - 1, 0.8, 0.8, 0.8, on ? 0xff4030 : 0x601410, on ? 2.5 : 0.2);
        if (on) glow(x + w - 2.2, y + 1.6, T - 1.2, 6, 1.2, 0.15, 0.08);
      }
    } else if (r.kind === 'hospital') {
      B(x + 1.8, y + 1.3, T - 0.5, 3.6, 2.3, 0.16, 0xe4dcc8, 0.25); // red cross flag
      B(x + 3.25, y + 1.55, T - 0.58, 0.7, 1.8, 0.1, 0xc0302a, 0.3);
      B(x + 2.7, y + 2.1, T - 0.58, 1.8, 0.7, 0.1, 0xc0302a, 0.3);
      for (let k = 0; k < 3; k++) {
        const bx = x + 5.8 + k * 3.5;
        B(bx, yf - 1.25, 1.6, 3, 0.35, 2.2, 0x6f6a60);
        for (const lx of [bx, bx + 2.7]) B(lx, yf - 0.95, 1.6, 0.3, 0.95, 2.2, 0x4f4a40);
        B(bx + 0.9, yf - 1.75, 1.75, 2.1, 0.55, 1.9, 0xd8d0bc);
        B(bx + 0.1, yf - 1.85, 2.0, 0.85, 0.65, 0.9, 0xc8a07a);
        B(bx + 1.4, yf - 1.8, 1.7, 0.5, 0.2, 2, 0xb04038);
      }
      B(x + 1.6, yf - 3, T - 1.3, 2.2, 3, 1, 0xcfc8b4); // dressings cupboard
      B(x + 2.4, yf - 2.4, T - 1.36, 0.6, 0.6, 0.1, 0xc0302a);
    } else if (r.kind === 'mine') {
      for (const rz of [1.3, 2.7]) B(x + 0.6, yf - 0.22, rz, w - 1.2, 0.22, 0.2, 0x7a7a82); // rails and sleepers
      for (let k = 0; k < 7; k++) B(x + 1 + k * 2.3, yf - 0.1, 1.0, 0.5, 0.1, 2.3, 0x4a3a26);
      B(x + 1.4, y + 0.6, 3.0, 0.4, h - 0.6, 0.4, 0x5a4226); // headframe and winding wheel
      B(x + 5.2, y + 0.6, 3.0, 0.4, h - 0.6, 0.4, 0x5a4226);
      B(x + 1.2, y + 2.3, 2.9, 4.6, 0.4, 0.5, 0x5a4226);
      wheel(x + 3.5, y + 2.5, 2.3, 1.5, tk * 0.08, 0xc9cdd2, 0x3a3028, 8);
      B(x + 3.44, y + 3.8, 2.4, 0.1, h - 4.6, 0.1, 0x1a1612);
      B(x + 2.9, yf - 1.1, 2.1, 1.3, 0.7, 0.9, 0x3e3a36); // the kibble on its rope
      for (let k = 0; k < 7; k++) B(x + w - 4 + (k % 4) * 0.75 + (k > 3 ? 0.4 : 0), yf - 0.8 - (k > 3 ? 0.7 : 0), 2.2 + (k % 3) * 0.5, 0.8, 0.8, 0.8, k % 3 ? 0xd4a62a : 0x8a7030, k % 3 ? 0.3 : 0);
    } else if (r.kind === 'magazine') {
      for (let k = 0; k < 5; k++) {
        const cx2 = x + w - 3.2 - (k % 3) * 2.3 - (k > 2 ? 1.1 : 0),
          cy2 = yf - 2 - (k > 2 ? 2 : 0);
        B(cx2, cy2, 2.2, 2.1, 2, 1.9, 0x6f5a36);
        B(cx2 - 0.05, cy2, 2.15, 2.2, 0.3, 2, 0x3a2e1c);
        B(cx2 + 0.7, cy2 + 0.85, 2.14, 0.7, 0.6, 0.1, 0xb8302a);
      }
      for (let k = 0; k < 5; k++) {
        B(x + 1.7 + k * 1.15, yf - 2.3, 2.0 + (k & 1) * 0.9, 0.85, 2.3, 0.85, 0x8a8a90);
        B(x + 1.7 + k * 1.15, yf - 2.75, 2.0 + (k & 1) * 0.9, 0.85, 0.5, 0.85, 0xc8a040);
        B(x + 1.87 + k * 1.15, yf - 3.1, 2.17 + (k & 1) * 0.9, 0.5, 0.4, 0.5, 0xc8a040);
      }
      B(x + 1.4, yf - 0.3, 1.8, 6.4, 0.3, 2.2, 0x4a3a26);
      B(x + 7.2, y + 1.3, T - 0.5, 2.2, 1.5, 0.14, 0xc8a040, 0.2); // DANGER board
      B(x + 7.5, y + 1.75, T - 0.56, 1.6, 0.5, 0.1, 0x1a1410);
    }
    for (const p of people) {
      const wx = x + p.x,
        step = (tk >> 3) & 1 && !p.wait ? 1 : 0;
      const o =
        r.kind === 'hospital'
          ? { coat: 0xe8e2d0, legs: 0x3a3226, legs2: 0x2a241c, skin: 0xc8a07a, hat: 'cap', hatc: 0xe8e2d0, st: step, s: 0.72 }
          : r.kind === 'mine'
            ? { coat: 0x5a5040, legs: 0x3a3226, legs2: 0x2a241c, skin: 0x8a7460, hat: 'tin', hatc: 0x3a3a3a, st: step, s: 0.72 }
            : { coat: 0x6b6a3e, legs: 0x3a3226, legs2: 0x2a241c, skin: 0xc8a07a, hat: 'cap', hatc: 0x5c5a36, st: step, s: 0.72 };
      figure(wx - 0.3, yf, 0.6 + (p.dir > 0 ? 0 : 0.5), p.dir, o);
      if (r.kind === 'hospital') B(wx + 0.1, yf - 2.4, 0.56, 0.5, 0.5, 0.1, 0xb8302a);
      if (r.kind === 'mine') B(wx + (p.dir > 0 ? 0.6 : -0.2), yf - 3.5, 0.6, 0.4, 0.3, 0.3, 0xffe060, 1.5);
      if (p.carry && r.kind === 'magazine') B(wx + (p.dir > 0 ? 0.8 : -1), yf - 2.6, 0.5, 1.1, 1, 1, 0x6f5a36);
      if (p.carry && r.kind === 'mine') {
        B(wx + (p.dir > 0 ? 1.2 : -2.2), yf - 1.3, 0.6, 1.8, 1, 1.2, 0x4a4a50);
        B(wx + (p.dir > 0 ? 1.4 : -2), yf - 1.6, 0.7, 1.4, 0.4, 1, 0xd4a62a, 0.3);
      }
    }
  }
  // ---- lamps hung from the props
  const lm = G.lamps;
  for (let k = 0; k < lm.length; k += 2) {
    const fl = 0.92 + 0.08 * Math.sin(time * 9 + lm[k] * 1.7);
    const lx = lm[k] + 0.5,
      ly = lm[k + 1];
    if (!seen(ly)) continue;
    lantern(lx, ly - 0.1, T * 0.42, true, fl);
    // the pool it throws on the wall behind, and dust turning in its light
    S(0, lx, ly + 1.6, T - 0.25, 13, 9, 0.2 * fl, 0.115 * fl, 0.035 * fl, 0);
    if (G.fx > 0)
      for (let j = 0; j < 5; j++) {
        const hh = hash2(lm[k], ly, j + 3),
          ph = time * (0.12 + hh * 0.2) + hh * 30,
          a = 0.5 + 0.5 * Math.sin(ph * 3 + j);
        S(5, lx + Math.sin(ph + j * 1.3) * 2.6, ly + 1.2 + ((ph * 0.35 + hh * 5) % 3.4), T * 0.42 + Math.cos(ph * 1.7 + j) * 1.6, 0.2, 0.2, 1.1 * a, 0.8 * a, 0.4 * a, 0);
      }
  }
  // ---- relics: something from the last war, breathing light through the earth
  for (const rl of relics) {
    if (!seen(rl.y)) continue;
    const p = 0.7 + 0.3 * Math.sin(time * 2.4 + rl.x);
    glow(rl.x + 1, rl.y + 1, -0.3, 8 * p, 0.2, 0.3, 0.25);
    S(4, rl.x + 1, rl.y + 1, -0.4, 4.6, 4.6, 0.37 * p, 0.55 * p, 0.47 * p, 0, time * 0.3);
    // the thing itself, dark against its own light: a helmet from the last war
    B(rl.x + 0.1, rl.y + 1.15, -0.62, 1.8, 0.3, 0.5, 0x10201a);
    B(rl.x + 0.4, rl.y + 0.55, -0.62, 1.2, 0.62, 0.5, 0x14261f);
    B(rl.x + 0.85, rl.y + 0.2, -0.62, 0.3, 0.4, 0.5, 0x14261f);
    for (let k = 0; k < 3; k++) {
      const a = time * 0.9 + k * 2.09;
      B(rl.x + 1 + Math.cos(a) * 1.9 - 0.15, rl.y + 1 + Math.sin(a) * 0.7 - 0.3, -0.5 - Math.sin(a) * 0.4, 0.3, 0.6, 0.3, 0x9fe8c8, 1.5, a);
    }
  }
  // ---- enemy batteries
  for (const b of batteries) {
    batteryLabel(b);
    if (!seen(b.y)) continue;
    const yf = b.y + 1,
      gx = b.side < 0 ? b.x + 1 : b.x + b.w - 7,
      dir = -b.side;
    if (b.done) {
      B(gx, yf - 0.9, 1.4, 6, 0.9, 2, 0x1a1612);
      B(gx + 2, yf - 1.6, 1.8, 2.4, 0.8, 1.2, 0x2a2420, 0, 0.4);
      continue;
    }
    const rec = b.fire > 0 ? 0.6 : 0;
    B(gx + 0.8, yf - 1.4, 1.5, 4.4, 0.8, 1.8, 0x343a2e); // trail and carriage
    wheel(gx + 1.2, yf - 1.1, 1.2, 1.05, 0, 0x4a4030, 0x18160f, 8);
    wheel(gx + 4.8, yf - 1.1, 3.4, 1.05, 0.4, 0x4a4030, 0x18160f, 8);
    B(gx + 2, yf - 2.7, 1.7, 2.1, 1.4, 1.4, 0x4f5644); // breech
    B(gx + 2.2, yf - 3.3, 1.2, 1.6, 2, 0.3, 0x3f4636); // shield
    limb(gx + 3 - dir * rec * 0.6, yf - 2.2 + rec * 0.4, 2.1, 5, 0.6, 0.6, dir > 0 ? 2.45 : -2.45, 0x444b3c);
    for (let k = 0; k < 3; k++) B(gx + (b.side < 0 ? 5.6 : -0.6) + (k % 2) * 0.5, yf - 0.9 - ((k / 2) | 0) * 0.9, 1 + k * 0.5, 0.5, 0.9, 0.5, 0xc8a040, 0.1);
    const sx0 = b.side < 0 ? b.x + 6 : b.x + 0.4;
    for (let k = 0; k < 2; k++) figure(sx0 + k * 1.7, yf - (((tk >> 4) + k) & 1 ? 0 : 0.15), 1.6 + k * 1.2, dir, Object.assign({}, HUN, { s: 0.74 }));
    // the lamp: steady red; it flickers when they have heard you, and beats when the fuse is lit. A sap burns amber
    const on = b.fuse ? (tk >> 2) & 1 : b.alert ? (tk >> 3) & 1 : 1,
      amber = b.sap && !b.alert && !b.fuse;
    B(b.x + b.w / 2 - 0.35, b.y - b.h + 1.8, 2.2, 0.7, 0.7, 0.7, on ? (amber ? 0xffa030 : 0xff4030) : 0x601010, on ? 1.6 : 0.2);
    if (on) glow(b.x + b.w / 2, b.y - b.h + 2.2, 2, b.fuse || b.alert ? 5 : 3, 0.6, amber ? 0.3 : 0.08, 0.05);
    if (b.sap) for (let k = 0; k < 3; k++) B(b.x + (b.side < 0 ? 0.6 : b.w - 2.2), yf - 1 - k * 0.95, 2.6 + (k & 1) * 0.3, 1.6, 0.9, 1.2, k & 1 ? 0x5a4630 : 0x6a5236); // their charge, boxed and waiting
    if (b.fire > 0) S(4, gx + 3 + dir * 4, yf - 5.6, 2.1, 6, 6, 2.4, 1.8, 0.9, 0);
  }
  // ---- miners: tin hats, picks, a lamp on the helmet
  for (const d of diggers)
    if (d.down && !d.carried && !d.healing && seen(d.fy)) {
      const x = d.fx - 0.6,
        y = d.fy + 1;
      shadow(x + 1.5, y, 1.5, 4);
      B(x, y - 0.75, 1.2, 2.6, 0.75, 1, 0x7a6a42);
      B(x + 2.5, y - 0.95, 1.3, 0.9, 0.9, 0.8, 0xc8a07a);
      B(x + 2.7, y - 1.2, 1.2, 1, 0.45, 1, 0x5c5a36);
      // a man down is never hard to find
      const bt = 0.6 + 0.4 * Math.sin(time * 6);
      B(x + 1.05, y - 3.6, 0.9, 0.5, 1.7, 0.2, 0xff4a40, 1.2 + bt);
      B(x + 0.45, y - 3.0, 0.9, 1.7, 0.5, 0.2, 0xff4a40, 1.2 + bt);
      glow(x + 1.3, y - 1.4, 0.8, 5.5, 0.5 * bt, 0.06, 0.04);
    }
  for (const m of medics) {
    if (g[m.y * W + m.x] === ROOM && !m.path.length && !m.body) continue; // resting inside the hospital
    if (!seen(m.fy)) continue;
    const y = m.fy + 1;
    figure(m.fx, y, 1.2, 1, Object.assign({ st: m.path.length ? (m.anim | 0) & 1 : 0, wide }, MEDIC));
    B(m.fx + 0.42, y - 3.4, 1.14, 0.42, 1.1, 0.1, 0xc03030);
    B(m.fx + 0.2, y - 3.05, 1.14, 0.9, 0.42, 0.1, 0xc03030);
    if (m.carrying) {
      B(m.fx - 0.8, y - 6.1, 1.2, 3, 0.8, 0.9, 0x7a6a42);
      B(m.fx + 2, y - 6.3, 1.25, 0.8, 0.8, 0.8, 0xc8a07a);
    }
  }
  for (const d of diggers) {
    if (d.down) continue;
    const inHut = g[d.y * W + d.x] === ROOM;
    if (inHut && !d.digging && !d.path.length) continue; // resting inside
    if (!seen(d.fy)) continue;
    const climbing = !d.digging && d.path.length && Math.abs(d.fy - d.y) > 0.05 && Math.abs(d.fx - d.x) < 0.2;
    const x = d.fx,
      y = d.fy + 1,
      f = d.dir > 0 ? 1 : -1,
      z = climbing ? T * 0.3 - 0.9 : 1.1,
      cx = x + 0.65;
    figure(x, y, z, f, Object.assign({ st: !d.digging && d.path.length ? (d.anim | 0) & 1 : 0, climb: climbing, c2: (d.anim | 0) & 1, wide }, MINER));
    // helmet lamp and its beam, a cone of lit dust ahead of him
    B(cx + f * 0.55 * wide - 0.22, y - 5.05, z + 0.2, 0.44, 0.44, 0.3, 0xfff0c0, 3);
    glow(cx + f * 0.8 * wide, y - 4.85, z, 3.4, 1.1, 0.85, 0.42);
    glow(cx, y - 2.6, z + 1.2, 6.5, 0.2, 0.15, 0.07); // his own light on the wall behind him, so he never melts into it
    if (!climbing) for (let j = 1; j <= 4; j++) S(0, cx + f * (0.8 + j * 1.5), y - 4.75 + j * 0.3, z, 1.2 + j * 1.1, 1 + j * 0.8, 0.3 / j, 0.23 / j, 0.1 / j, 0);
    if (!climbing) {
      // near arm and pick: swung when digging, carried at the slope otherwise
      const sw = d.digging ? Math.sin(tk * 0.5) * 0.9 + 0.4 : 0.25,
        sx0 = cx + f * 0.5,
        sy0 = y - 3.5;
      limb(sx0, sy0, z - 0.25, 1.3, 0.3, 0.4, -f * (1.2 + sw * 0.6), 0x8a7848);
      const hx = sx0 + f * Math.sin(1.2 + sw * 0.6) * 1.2,
        hy = sy0 + Math.cos(1.2 + sw * 0.6) * 1.2,
        pa = -f * (2.6 - sw * 0.9);
      limb(hx - Math.sin(pa) * 0.6, hy - Math.cos(pa) * 0.6, z - 0.3, 2.6, 0.22, 0.22, pa, 0x6a5030);
      B(hx + Math.sin(pa) * 2 - 0.75, hy + Math.cos(pa) * 2 - 0.18, z - 0.34, 1.5, 0.36, 0.3, 0xc4c8ce, 0, -pa);
    }
  }
  // ---- hatches standing open, drills, pumps, MG nests
  for (const dr of doors)
    if (dr.open && seen(dr.y)) {
      B(dr.x, dr.y - 1.5, 0.4, 0.5, 2.5, T - 0.8, 0x7a7e84);
      B(dr.x + dr.w - 0.5, dr.y - 1.5, 0.4, 0.5, 2.5, T - 0.8, 0x7a7e84);
    }
  for (const gn of gens)
    if (gn.choked && seen(gn.y)) {
      // choking on gas: the engine labours in a yellow fug
      const bt = 0.6 + 0.4 * Math.sin(time * 3 + gn.x);
      glow(gn.x + 5, gn.y + gn.h - 2.5, 0.6, 12, 0.3 * bt, 0.38 * bt, 0.04);
      if (tk % 5 === 0) S(1, gn.x + 3 + Math.random() * 6, gn.y + gn.h - 3 - Math.random() * 2, 0.5, 2.2, 2.2, 0.16, 0.2, 0.03, 0.4, Math.random() * 6, Math.random());
    }
  for (const d of drills) {
    drillLabel(d);
    if (!seen(d.y)) continue;
    if (d.slow && d.rem) {
      // hard ground: the bit runs hot
      glow(d.x + DRILL_W / 2, d.y + 4.4, 1.2, 4, 1.1, 0.3, 0.05);
      if (Math.random() < 0.5) S(5, d.x + Math.random() * DRILL_W, d.y + 4 + Math.random(), 0.8, 0.22, 0.22, 2.4, 0.9, 0.2, 0);
    }
    const on = !!d.rem,
      sp = on ? d.spin || tk : 0;
    for (const lx of [d.x + 0.3, d.x + DRILL_W - 1]) {
      B(lx, d.y - 3, 0.5, 0.7, 7, 0.7, 0x3a3c40); // the rig's legs, front and back
      B(lx, d.y - 3, T - 1.4, 0.7, 7, 0.7, 0x34363a);
    }
    B(d.x, d.y - 3.2, 0.4, DRILL_W, 0.8, T - 1, 0x5c5e64);
    B(d.x + 0.9, d.y - 0.2, 0.9, DRILL_W - 1.8, 3, T - 1.9, 0x54565e); // motor housing
    for (let k = 0; k < 4; k++) B(d.x + 1 + k * 1.1, d.y + 0.3 + (k & 1) * 0.3, 0.84, 0.55, 1.1, 0.1, 0xc8a22a);
    B(d.x + 1.2, d.y - 1.2, 1.4, DRILL_W - 2.4, 1, 1.8, 0x3e4046);
    B(d.x + DRILL_W - 1.9, d.y + 0.2, 0.82, 0.5, 0.5, 0.12, on ? 0x9fd07a : 0x5a5a40, on ? 2 : 0.2);
    // the bit: a stepped cone with teeth that jump as it turns
    B(d.x + 1.2, d.y + 2.8, 1, DRILL_W - 2.4, 0.9, T - 2.1, 0x8a8e96);
    B(d.x + 1.9, d.y + 3.7, 1.4, DRILL_W - 3.8, 0.8, T - 2.9, 0x9a9ea6);
    for (let c = 0; c < DRILL_W - 1; c += 1) B(d.x + 0.6 + c + (((sp >> 1) + c) & 1) * 0.3, d.y + 4.3 + ((c + (sp >> 1)) & 1) * 0.25, 1.1 + (c % 3) * 0.7, 0.55, 0.6, 0.55, 0xd4d8de, on ? 0.3 : 0);
    if (on) {
      glow(d.x + DRILL_W / 2, d.y + 4.6, 1.5, 5, 0.7, 0.45, 0.15);
      if (rand() < 0.6) S(0, d.x + rand() * DRILL_W, d.y + 4.6 + rand(), 1 + rand() * 2, 0.7, 0.7, 2, 1.3, 0.4, 0);
    }
  }
  for (const p of pumps) {
    if (!seen(p.y)) continue;
    B(p.x, p.y + 2.5, 0.9, 4, 0.5, 2.8, 0x23282e);
    B(p.x + 0.8, p.y + 0.5, 1.3, 2.2, 2.1, 2, 0x3c4c5c);
    B(p.x + 1.2, p.y - 0.1, 1.6, 1.4, 0.7, 1.4, 0x56687a);
    B(p.x + 1.6, p.y - 1.1 + Math.sin(p.spin * 1.0) * 0.45, 1.9, 0.6, 1.3, 0.6, 0xb8c4cc); // the piston rod, pumping
    wheel(p.x + 3.1, p.y + 1.5, 1.0, 0.95, p.spin, 0x9fb7c8, 0x2a3440, 8);
    B(p.x + 0.2, p.y - 2.2, 3.2, 0.6, 4.8, 0.6, 0x2a3440); // riser pipe up the back wall
    B(p.x + 0.2, p.y + 2, 3.2, 1.2, 0.6, 0.6, 0x2a3440);
  }
  for (const m of mgs) {
    if (!seen(m.y)) continue;
    const mx = m.x + 2.5,
      my = m.y - 0.2;
    for (let k = 0; k < 4; k++) {
      B(m.x - 0.4 + k * 1.5, m.y + 0.9, 0.2, 1.45, 0.75, 1, k & 1 ? 0x847454 : 0x8e7e5c); // a low wall of bags
      B(m.x - 0.4 + k * 1.5, m.y + 0.9, T - 1.4, 1.45, 0.75, 1, k & 1 ? 0x7a6c4e : 0x847454);
    }
    for (let k = 0; k < 3; k++) B(m.x + 0.35 + k * 1.5, m.y + 0.25, 0.25, 1.45, 0.7, 1, k & 1 ? 0x8e7e5c : 0x847454);
    limb(mx, my, 1.9, 1.7, 0.2, 0.2, 0.5, 0x23261f); // tripod
    limb(mx, my, 1.9, 1.7, 0.2, 0.2, -0.5, 0x23261f);
    limb(mx, my, 2.6, 1.7, 0.2, 0.2, 0, 0x23261f);
    const ca = Math.cos(m.ang),
      sa = Math.sin(m.ang);
    B(mx + ca * 2 - 2.3, my + sa * 2 - 0.22, 1.9, 4.6, 0.44, 0.44, 0x2a2f27, 0, m.ang); // water jacket and barrel
    B(mx - ca * 0.6 - 0.8, my - sa * 0.6 - 0.45, 1.75, 1.6, 0.9, 0.75, 0x1d211b, 0, m.ang);
    B(mx - 0.6, my + 0.3, 2.5, 1, 0.8, 0.7, 0x4a4030); // ammunition box
    if (m.flash) {
      S(4, mx + ca * 5, my + sa * 5, 1.9, 4.5, 4.5, 2.6, 2, 0.9, 0, m.ang);
      glow(mx + ca * 4.6, my + sa * 4.6, 1.9, 7, 0.9, 0.6, 0.22);
    }
  }
  // ---- the enemy: raiders in field grey, and tunnellers under your feet
  for (const sd of soldiers) {
    if (sd.tun && !sd.revealed) continue;
    if (!seen(sd.y)) continue;
    const x = Math.floor(sd.x) - 0.1,
      y = sd.y + 1;
    if (sd.tun) {
      const sw = ((sd.anim * 4) | 0) & 1;
      figure(x, y, 1.4, sd.dir, { coat: 0x45463c, legs: 0x26251f, skin: 0x8a7460, hat: 'cap', hatc: 0x2c2a26, s: 0.8, st: sw });
      limb(x + 0.65 + sd.dir * 0.5, y - 2.6, 1.2, 1.7, 0.22, 0.22, -sd.dir * (1.9 + sw * 0.6), 0x9a9a9a);
      if (sd.fuse) {
        const on = (tk >> 3) & 1;
        B(x + (sd.dir > 0 ? -2 : 2.6), y - 1, 1.4, 1, 1, 1, 0x4a3a2a);
        B(x + (sd.dir > 0 ? -1.7 : 2.9), y - 1.5, 1.6, 0.4, 0.5, 0.4, on ? 0xff3020 : 0x601010, on ? 3 : 0);
        if (on) glow(x + (sd.dir > 0 ? -1.5 : 3.1), y - 1.3, 1.4, 6, 1.2, 0.15, 0.08);
      }
      continue;
    }
    figure(x, y, 1 + ((sd.anim * 7) % 1) * 1.4, sd.dir, Object.assign({ st: (sd.anim | 0) & 1 }, HUN));
    limb(x + 0.65 + sd.dir * 0.4, y - 3 + (sd.atk ? 0.5 : 0), 0.9, 2.6, 0.16, 0.16, -sd.dir * (sd.atk ? 1.57 : 2.5), 0x3a2e22); // rifle
  }
  // ---- shells, bombs and meteors
  for (const s of shells) {
    const ang = Math.atan2(s.vy || 1, s.vx || 0) - 1.571;
    if (!s.burrow && s.kind !== 'driller' && s.vy > 0.05 && !flat) {
      // where it is going to land: a mark on the ground that tightens as it comes
      let gy = Math.max(SKY - 12, Math.floor(s.y));
      const lx0 = s.x + (s.vx * Math.max(0, SKY - s.y)) / s.vy,
        lxi = Math.max(0, Math.min(W - 1, Math.round(lx0)));
      while (gy < H - 1 && !SOLID[g[gy * W + lxi]]) gy++;
      if (gy - s.y > 2 && seen(gy, 4)) {
        const lx = s.x + (s.vx * (gy - s.y)) / s.vy,
          near = Math.max(0, Math.min(1, 1 - (gy - s.y) / 150)),
          big = isMet(s.kind) ? 2 : s.kind === 'gas' ? 0.8 : 1,
          gas = s.kind === 'gas',
          rr = (2.2 + (1 - near) * 5) * big,
          k = 0.35 + 0.65 * near;
        S(3, lx, gy - 0.2, -0.4, rr * 2, rr * 0.9, gas ? 0.7 * k : 1.5 * k, gas ? 1.3 * k : 0.22 * k, 0.08 * k, 0);
        S(2, lx, gy - 5, -0.4, 0.5, 10, gas ? 0.3 * k : 0.7 * k, gas ? 0.6 * k : 0.1 * k, 0.04 * k, 0);
        B(lx - 0.5, gy - 1.6 - ((tk >> 2) & 1) * 0.5, -0.5, 1, 0.5, 0.3, gas ? 0xc8e040 : 0xff5030, 1.5 * k, 0.6);
        B(lx - 0.5, gy - 1.6 - ((tk >> 2) & 1) * 0.5, -0.5, 1, 0.5, 0.3, gas ? 0xc8e040 : 0xff5030, 1.5 * k, -0.6);
      }
    }
    if (s.kind === 'gas') {
      B(s.x - 0.4, s.y - 1.8, 1.3, 0.8, 1.9, 0.8, 0x8a9a20, 0.5, ang);
      B(s.x - 0.42, s.y - 1.0, 1.28, 0.84, 0.3, 0.84, 0xe8f060, 1.2, ang);
      glow(s.x, s.y - 1, 1.2, 4, 0.35, 0.5, 0.06);
      if ((tk & 1) === 0) S(1, s.x, s.y - 2.5 - Math.random() * 3, 1.4, 1.6, 1.6, 0.2, 0.26, 0.04, 0.3, Math.random() * 6, Math.random());
      continue;
    }
    if (s.kind === 'giant') {
      B(s.x - 3, s.y - 3, 0, 6, 6, 4, 0x6a3018, 0.5, time * 2);
      B(s.x - 2.2, s.y - 2.2, -0.3, 4.4, 4.4, 4.4, 0xffb050, 2.4, -time * 3);
      glow(s.x, s.y, 0, 26, 1.6, 0.8, 0.25);
      S(4, s.x, s.y, -0.5, 16, 16, 2.4, 1.6, 0.7, 0, time);
    } else if (isMet(s.kind)) {
      B(s.x - 1.1, s.y - 1.1, 0.9, 2.2, 2.2, 2.2, 0x7a3a1c, 0.6, time * 3);
      B(s.x - 0.7, s.y - 0.7, 0.7, 1.4, 1.4, 1.6, 0xffd27a, 2.6, -time * 4);
      glow(s.x, s.y, 0.8, 11, 1.5, 0.8, 0.25);
    } else if (s.kind === 'driller') {
      B(s.x - 1, s.y - 3.4, 1, 2, 3.2, 2, 0x50535a);
      B(s.x - 1.1, s.y - 2.4, 0.95, 2.2, 0.4, 2.1, 0xb8962a);
      B(s.x - 0.7 + (((s.spin || 0) >> 1) & 1) * 0.4, s.y - 0.2, 1.3, 1.4, 0.8, 1.4, 0xe6bf4a, 0.6);
      B(s.x - 0.3, s.y + 0.6, 1.7, 0.6, 0.6, 0.6, 0xf0d070, 0.9);
      if (s.burrow) glow(s.x, s.y + 0.6, 1.5, 5, 1.2, 0.7, 0.2);
    } else if (s.kind === 'buster') {
      B(s.x - 0.9, s.y - 3.6, 1, 1.8, 3.6, 1.8, 0x23211f, 0, ang);
      B(s.x - 0.6, s.y, 1.3, 1.2, 1, 1.2, 0xc0402a, 0.5, ang);
      B(s.x - 1.4, s.y - 4.2, 1.7, 2.8, 0.9, 0.3, 0x3a3836, 0, ang);
      B(s.x - 0.15, s.y - 4.2, 0.5, 0.3, 0.9, 2.8, 0x3a3836, 0, ang);
    } else {
      B(s.x - 0.32, s.y - 1.6, 1.3, 0.64, 1.7, 0.64, 0x35302b, 0, ang);
      B(s.x - 0.34, s.y - 0.9, 1.28, 0.68, 0.22, 0.68, 0xb07a30, 0, ang);
      B(s.x - 0.2, s.y + 0.05, 1.42, 0.4, 0.4, 0.4, 0x4a443c, 0, ang);
    }
  }
  for (const t of tracers) {
    const dx = t.x2 - t.x1,
      dy = t.y2 - t.y1;
    S(2, (t.x1 + t.x2) / 2, (t.y1 + t.y2) / 2, 1.8, Math.hypot(dx, dy), 0.5, 2.2, 1.7, 0.7, 0, Math.atan2(dy, dx));
  }
  // ---- the game's own particles
  let pk = 0;
  for (const p of particles) {
    const a = p.life / p.max,
      hz = (pk++ * 0.618) % 1;
    if (p.k === 'smoke') {
      const sz = 1.2 + (1 - a) * 3.4,
        al = a * 0.5;
      S(1, p.x, p.y, 1.2 + hz * 2.2, sz, sz, 0.17 * al, 0.15 * al, 0.135 * al, al, hz * 6.28, hz);
    } else if (p.k === 'spark') {
      if (p.dirt) B(p.x, p.y, 0.6 + hz * 2, 0.6, 0.6, 0.6, 0x5a4632);
      else S(0, p.x + 0.5, p.y + 0.5, 0.8 + hz * 2, 1.7, 1.7, a > 0.5 ? 2.4 : 1.8, a > 0.5 ? 1.7 : 0.7, a > 0.5 ? 0.6 : 0.2, 0);
    } else if (p.k === 'rain') S(2, p.x, p.y + 0.8, hz * 12 - 1, 0.16, 2.1, 0.17, 0.2, 0.25, 0.3, 1.571 + 0.08);
    else if (p.k === 'gib') B(p.x, p.y, 0.8 + hz * 1.5, 0.7, 0.7, 0.7, 0x5c6650, 0, hz * 6);
    else if (p.k === 'glow') S(0, p.x + 0.3, p.y + 0.3, 0.6 + hz * 3, 1.6, 1.6, 0.4 * a, 1.1 * a, 0.36 * a, 0);
    else B(p.x, p.y, 0.5 + hz * 2.5, 0.8, 0.8, 0.8, p.t === SAND ? 0xa88a58 : 0x6a5440, 0, hz * 6 + tk * 0.1);
  }
  // ---- flares hanging over the lines
  for (const f of flares) {
    const fl = 0.8 + 0.2 * Math.sin(time * 23 + f.x);
    S(4, f.x, f.y, 26, 14, 14, 2.6 * fl, 2.5 * fl, 2.1 * fl, 0, 0.4);
    glow(f.x, f.y, 26, 44, 0.3 * fl, 0.28 * fl, 0.22 * fl);
    for (let k = 1; k < 6; k++) S(1, f.x - (f.vx || 0) * k * 40 + Math.sin(k * 2.1 + time) * 0.6, f.y - k * 2.2, 26.5, 2 + k, 2 + k, 0.09, 0.085, 0.08, 0.16 - k * 0.02, k, k * 0.37);
  }
  // ---- renderer-only effects
  if (!flat) fxStep(G, dt, mult);
  fxDraw(G);
  if (flat) return;
  // ---- atmosphere over the battlefield: banks of smoke crossing no-man's-land, fires that never quite go out
  if (cam.y < SKY + 30 && fieldH) {
    const n = G.fx > 1 ? 16 : 8;
    for (let k = 0; k < n; k++) {
      const z = 10 + ((k * 37) % 100),
        sp = 0.6 + ((k * 13) % 7) * 0.22,
        x = ((k * 71.3 + time * sp) % (W + 160)) - 80,
        s = 16 + ((k * 29) % 22);
      S(1, x, SKY - 6 - ((k * 17) % 9), z, s * 1.9, s * 0.62, 0.05, 0.036, 0.034, 0.2, 0, k * 0.37);
    }
    for (const f of fieldFires) {
      const fl = 0.7 + 0.3 * Math.sin(time * 11 + f.x) * Math.sin(time * 7.3);
      glow(f.x, f.y, f.z - 0.5, 9 * f.s, 1.1 * fl, 0.45 * fl, 0.1 * fl);
      S(0, f.x, f.y - 0.6 - fl, f.z - 0.6, 2.4 * f.s, 3.6 * f.s, 2.2 * fl, 1.2 * fl, 0.3, 0);
      for (let k = 0; k < 9; k++) {
        const u = (time * 0.12 + k / 9) % 1,
          s = (2 + u * 9) * f.s;
        S(1, f.x + u * u * 16 + Math.sin(k * 3 + u * 6) * 1.2, f.y - 1 - u * 26, f.z + 0.3, s, s, 0.05, 0.042, 0.04, 0.42 * (1 - u) * Math.min(1, u * 8), k + u, k * 0.21);
      }
    }
  }
  // ---- the Glow: motes drifting in the deep galleries
  const gk = Math.max(0, Math.min(1, (V.y0 + V.h - SKY - 90) / 200));
  if (gk > 0 && G.fx > 0) {
    const stp = G.fx > 1 ? 6 : 9,
      x0 = Math.floor(V.x0 / stp) * stp,
      y0 = Math.max(SKY + 80, Math.floor(V.y0 / stp) * stp);
    for (let gy = y0; gy < V.y0 + V.h && gy < H - 4; gy += stp)
      for (let gx = x0; gx < V.x0 + V.w; gx += stp) {
        const hh = hash2(gx, gy, 7),
          x = gx + hh * stp,
          y = gy + ((hh * 57) % 1) * stp,
          i = (y | 0) * W + (x | 0);
        if (x < 0 || x >= W || g[i] !== E || !bgc[i] || secret[i]) continue;
        const dk = Math.min(1, (gy - SKY - 80) / 200),
          ph = time * (0.3 + hh * 0.4) + hh * 40,
          a = dk * (0.35 + 0.65 * Math.abs(Math.sin(ph * 0.7)));
        S(0, x + Math.sin(ph) * 1.2, y + Math.cos(ph * 0.8) * 0.9, 0.6 + hh * 3, 1 + hh, 1 + hh, 0.18 * a, 0.75 * a, 0.2 * a, 0);
      }
  }
}

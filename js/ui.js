// SAPPER — ui.js
// Synthesised sound, HUD and tray, touch/mouse input.
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

// ---------- sound (WebAudio, synthesized)
const sfx = {
  ctx: null,
  master: null,
  noise: null,
  on: localStorage.getItem('sapper.mute') !== '1',
  raining: false,
  rainNode: null,
  lastMg: 0,
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    const comp = c.createDynamicsCompressor();
    comp.connect(c.destination);
    this.master = c.createGain();
    this.master.gain.value = this.on ? 0.7 : 0;
    this.master.connect(comp);
    const len = c.sampleRate * 2,
      b = c.createBuffer(1, len, c.sampleRate),
      d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = w * 0.6 + last * 3;
    }
    this.noise = b;
    const drone = c.createBufferSource();
    drone.buffer = b;
    drone.loop = true;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 90;
    const gd = c.createGain();
    gd.gain.value = 0.25;
    drone.connect(lp);
    lp.connect(gd);
    gd.connect(this.master);
    drone.start();
  },
  setOn(v) {
    this.on = v;
    localStorage.setItem('sapper.mute', v ? '0' : '1');
    if (this.master) this.master.gain.value = v ? 0.7 : 0;
  },
  nz(dur, type, freq, vol, q = 1) {
    const c = this.ctx;
    if (!c) return;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const gn = c.createGain();
    const t = c.currentTime;
    gn.gain.setValueAtTime(vol, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f);
    f.connect(gn);
    gn.connect(this.master);
    s.start(t, Math.random());
    s.stop(t + dur + 0.05);
    return f;
  },
  boom(r, vol) {
    const c = this.ctx;
    if (!c) return;
    const f = this.nz(0.4 + r * 0.06, 'lowpass', 300 + r * 40, Math.min(1, 0.25 + r * 0.05) * vol);
    if (f) f.frequency.exponentialRampToValueAtTime(60, c.currentTime + 0.5 + r * 0.05);
    const o = c.createOscillator(),
      gn = c.createGain(),
      t = c.currentTime;
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    gn.gain.setValueAtTime(0.5 * vol, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(gn);
    gn.connect(this.master);
    o.start(t);
    o.stop(t + 0.7);
  },
  whistle(low) {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator(),
      gn = c.createGain(),
      t = c.currentTime;
    o.type = 'sine';
    o.frequency.setValueAtTime(low ? 700 : 1500 + Math.random() * 300, t);
    o.frequency.exponentialRampToValueAtTime(low ? 160 : 420, t + 1.1);
    gn.gain.setValueAtTime(0.0001, t);
    gn.gain.linearRampToValueAtTime(0.035, t + 0.3);
    gn.gain.linearRampToValueAtTime(0.0001, t + 1.15);
    o.connect(gn);
    gn.connect(this.master);
    o.start(t);
    o.stop(t + 1.2);
  },
  mg() {
    if (!this.ctx || this.ctx.currentTime - this.lastMg < 0.07) return;
    this.lastMg = this.ctx.currentTime;
    this.nz(0.06, 'highpass', 900, 0.18);
  },
  dig() {
    this.nz(0.05, 'bandpass', 500 + Math.random() * 400, 0.08, 2);
  },
  coin() {
    const c = this.ctx;
    if (!c || Math.random() < 0.6) return;
    const o = c.createOscillator(),
      gn = c.createGain(),
      t = c.currentTime;
    o.type = 'square';
    o.frequency.setValueAtTime(880, t);
    o.frequency.setValueAtTime(1320, t + 0.05);
    gn.gain.setValueAtTime(0.03, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(gn);
    gn.connect(this.master);
    o.start(t);
    o.stop(t + 0.16);
  },
  crumble() {
    if (!this.ctx || this.ctx.currentTime - (this.lastCr || 0) < 0.25) return;
    this.lastCr = this.ctx.currentTime;
    this.nz(0.35, 'lowpass', 220, 0.25);
  },
  tick() {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator(),
      gn = c.createGain(),
      t = c.currentTime;
    o.type = 'square';
    o.frequency.value = 1800;
    gn.gain.setValueAtTime(0.04, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    o.connect(gn);
    gn.connect(this.master);
    o.start(t);
    o.stop(t + 0.05);
  },
  thunk() {
    this.nz(0.12, 'lowpass', 400, 0.35);
  },
  deny() {
    const c = this.ctx;
    if (!c) return;
    const o = c.createOscillator(),
      gn = c.createGain(),
      t = c.currentTime;
    o.type = 'square';
    o.frequency.value = 110;
    gn.gain.setValueAtTime(0.05, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(gn);
    gn.connect(this.master);
    o.start(t);
    o.stop(t + 0.2);
  },
  rain(on) {
    const c = this.ctx;
    this.raining = on;
    if (!c) return;
    if (on && !this.rainNode) {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 2500;
      f.Q.value = 0.4;
      const gn = c.createGain();
      gn.gain.value = 0.12;
      s.connect(f);
      f.connect(gn);
      gn.connect(this.master);
      s.start();
      this.rainNode = { s, gn };
    }
    if (!on && this.rainNode) {
      const n = this.rainNode;
      n.gn.gain.linearRampToValueAtTime(0, c.currentTime + 1);
      setTimeout(() => n.s.stop(), 1100);
      this.rainNode = null;
    }
  },
};
function haptic(kind) {
  try {
    window.webkit.messageHandlers.haptic.postMessage(kind);
  } catch (e) {}
}

// ---------- UI
// Toasts are field telegrams: a strip of paper that slides up above the tray.
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.style.opacity = '';
  t.classList.remove('show');
  void t.offsetWidth; // restart the slide-in
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 1900 + Math.min(2600, msg.length * 24));
}
function hideNotes() {
  $('toast').classList.remove('show');
  $('banner').classList.remove('show');
}
// ---------- icons: small inline drawings shared by the tray, the menus and the cards
const shellIc = (x, y) =>
  `<path d="M${x} ${y}h5v7c0 3.500-2.500 6-2.500 6s-2.500-2.500-2.500-6z" fill="#d2aa4e"/><path d="M${x + 2.5} ${y - 2}v-5" stroke="#eadfbd" stroke-width="1.400" opacity=".55"/>`;
const IC = {
  prop: '<rect x="3" y="5" width="26" height="6" rx="1" fill="#a87440"/><rect x="5" y="11" width="5" height="18" fill="#8a5a2e"/><rect x="22" y="11" width="5" height="18" fill="#8a5a2e"/><path d="M3 8h26M7.500 11v18M24.500 11v18" stroke="#3b2513" opacity=".7"/><path d="M16 11v4" stroke="#171613" stroke-width="1.500"/><circle cx="16" cy="19" r="7" fill="#ffd87a" opacity=".22"/><circle cx="16" cy="18.500" r="3.200" fill="#ffe29a"/>',
  concrete:
    '<g fill="#a7aaa0"><rect x="3" y="6" width="12" height="6"/><rect x="17" y="6" width="12" height="6"/><rect x="3" y="14" width="5" height="6"/><rect x="10" y="14" width="12" height="6"/><rect x="24" y="14" width="5" height="6"/><rect x="3" y="22" width="12" height="6"/><rect x="17" y="22" width="12" height="6"/></g><path d="M3 6.600h12M17 6.600h12M3 14.600h5M10 14.600h12M24 14.600h5M3 22.600h12M17 22.600h12" stroke="#dfe2d8" stroke-width="1.200"/>',
  mg: '<path d="M17 19 9 29M21 19l5 10M19 19v9" stroke="#6d7848" stroke-width="2.400" stroke-linecap="round"/><rect x="1" y="13.200" width="5" height="2.600" fill="#777b73"/><rect x="5" y="11.500" width="15" height="6" rx="2.500" fill="#aeb3a9"/><path d="M8.500 11.500v6M11.500 11.500v6M14.500 11.500v6" stroke="#5c605a"/><rect x="19" y="9.500" width="8" height="9" rx="1" fill="#6c716a"/><rect x="27" y="10.500" width="3" height="7" rx="1" fill="#8a5a2e"/><path d="M21 18.500v4M23.200 18.500v6M25.400 18.500v8" stroke="#d2aa4e" stroke-width="1.600"/>',
  room: '<path d="M3 29V13L16 3l13 10v16z" fill="#8a5a2e"/><path d="M3 13 16 3l13 10" fill="none" stroke="#c9945a" stroke-width="2.600" stroke-linejoin="round"/><rect x="11" y="16" width="10" height="13" fill="#171613"/><circle cx="16" cy="20.500" r="2.200" fill="#ffe29a"/><path d="M7 29V15.500M25 29V15.500" stroke="#5b3a1c" stroke-width="1.200"/>',
  upg: '<path d="M6 17 16 7l10 10M6 27 16 17l10 10" fill="none" stroke="#e0b958" stroke-width="4.500"/>',
  gen: '<rect x="4" y="12" width="24" height="13" rx="2" fill="#6d7848"/><rect x="6" y="25" width="5" height="3" fill="#3d4429"/><rect x="21" y="25" width="5" height="3" fill="#3d4429"/><circle cx="11.500" cy="18.500" r="4.600" fill="#171613"/><circle cx="11.500" cy="18.500" r="2" fill="#aeb3a9"/><path d="M24 3l-6.500 11h4.500l-2 9 7.500-12.500H23z" fill="#ffd24a" stroke="#171613" stroke-linejoin="round"/>',
  pump: '<rect x="9" y="11" width="11" height="16" rx="1.500" fill="#aeb3a9"/><rect x="7" y="26" width="15" height="3" fill="#5c605a"/><rect x="20" y="14" width="8" height="3.400" fill="#777b73"/><path d="M14.500 11V6h8" fill="none" stroke="#8a5a2e" stroke-width="2.600" stroke-linecap="round"/><path d="M26 19.500c3.200 4.200 2.400 7.500 0 7.500s-3.200-3.300 0-7.500z" fill="#6fb0d8"/><path d="M11.500 14v10" stroke="#dfe2d8" stroke-width="1.200"/>',
  miners:
    '<path d="M9 28.500 21 9" stroke="#8a5a2e" stroke-width="3.400" stroke-linecap="round"/><path d="M11 4Q24 3 29.500 15.500" fill="none" stroke="#c4c9bf" stroke-width="3.800" stroke-linecap="round"/>',
  hospital:
    '<rect x="4" y="6" width="24" height="20" rx="2.500" fill="#eadfbd"/><path d="M13 9h6v4.500h5v6h-5V24h-6v-4.500H8v-6h5z" fill="#c8452e"/>',
  mine: '<path d="M6 29 14 9M26 29 18 9M9.500 22h13M12 15.500h8" stroke="#8a5a2e" stroke-width="2.400" stroke-linecap="round"/><circle cx="16" cy="7.500" r="4.500" fill="none" stroke="#c4c9bf" stroke-width="2.200"/><path d="M16 12v11" stroke="#c4c9bf" stroke-width="1.200"/><rect x="13" y="23" width="6" height="5" fill="#e0b958"/>',
  magazine: [5, 13, 21]
    .map(
      x =>
        `<path d="M${x} 28V13c0-5 3-8.500 3-8.500s3 3.500 3 8.500v15z" fill="#d2aa4e"/><path d="M${x} 13c0-5 3-8.500 3-8.500s3 3.500 3 8.500z" fill="#8d9189"/><rect x="${x}" y="22" width="6" height="2" fill="#9a6a2a"/>`
    )
    .join(''),
  listen:
    '<circle cx="9" cy="23" r="4.500" fill="#eadfbd"/><path d="M15 23a6 6 0 0 0-6-6M21 23A12 12 0 0 0 9 11M27 23A18 18 0 0 0 9 5" fill="none" stroke="#e0b958" stroke-width="2.600" stroke-linecap="round"/>',
  shovel:
    '<path d="M24.500 5.500 14 17.500M21 3.500l6 4.500" stroke="#8a5a2e" stroke-width="3" stroke-linecap="round"/><path d="M10 14l8 8-4.500 5.500Q7 29.500 4.500 19.500z" fill="#c4c9bf"/><path d="M10 14l8 8" stroke="#5c605a" stroke-width="1.500"/>',
  drill: '<rect x="10" y="3" width="12" height="6" rx="1" fill="#6c716a"/><path d="M9 9h14l-7 21z" fill="#c4c9bf"/><path d="M10.500 13.500 21 11.500M12 18.500l7.500-2M14 23.500l4-1.200" stroke="#171613" stroke-width="1.800"/>',
  bolt: '<circle cx="16" cy="16" r="12" fill="none" stroke="#d2aa4e" stroke-width="2.500"/><path d="M18.500 5l-8 13h5l-2 9 8.500-13h-5z" fill="#ffd24a"/>',
  armour:
    '<rect x="5" y="5" width="22" height="22" rx="2" fill="#aeb3a9"/><path d="M5.500 6h21" stroke="#e6e9df" stroke-width="1.500"/><g fill="#3b3d3a"><circle cx="9" cy="9.500" r="1.600"/><circle cx="23" cy="9.500" r="1.600"/><circle cx="9" cy="23" r="1.600"/><circle cx="23" cy="23" r="1.600"/></g><path d="M10 19.500l6-6 6 6" fill="none" stroke="#3b3d3a" stroke-width="2.600"/>',
  belt:
    '<rect x="1" y="15.500" width="30" height="5" fill="#6d7848"/>' +
    [0, 1, 2, 3, 4]
      .map(
        i =>
          `<rect x="${4 + i * 5.2}" y="11" width="3.600" height="14" fill="#e0b958"/><path d="M${4 + i * 5.2} 11l1.800-5.500 1.800 5.500z" fill="#c4c9bf"/>`
      )
      .join(''),
  burst:
    '<path d="M16 2 18.300 10.500 25.900 6.100 21.500 13.700 30 16 21.500 18.300 25.900 25.900 18.300 21.500 16 30 13.700 21.500 6.100 25.900 10.500 18.300 2 16 10.500 13.700 6.100 6.100 13.700 10.500Z" fill="#d9523a"/><circle cx="16" cy="16" r="4.500" fill="#ffd24a"/>',
  barrage: `<g transform="rotate(24 16 16)">${shellIc(4.5, 10)}${shellIc(13.5, 14)}${shellIc(22.5, 9)}</g>`,
  raid: '<path d="M6 20C6 11 10 6 17 6s10 5 10 12v2l3 4H14l-2-2.500H6z" fill="#7d8872"/><path d="M9 17c1-6 4-8.500 8-8.500" fill="none" stroke="#aab59c" stroke-width="1.600" stroke-linecap="round"/><path d="M2 30l13-3.500" stroke="#c4c9bf" stroke-width="2.200" stroke-linecap="round"/>',
  brodie:
    '<ellipse cx="16" cy="20.500" rx="14" ry="4.200" fill="#5d6840"/><path d="M7 19.500c0-7.500 4-11.500 9-11.500s9 4 9 11.500z" fill="#8a9460"/><path d="M10 17c.5-4 2.500-6.500 6-6.500" fill="none" stroke="#b6c08c" stroke-width="1.600" stroke-linecap="round"/>',
  tunnel:
    '<circle cx="14.500" cy="19.500" r="9" fill="#6c716a"/><circle cx="11.500" cy="16.500" r="2.500" fill="#c4c9bf" opacity=".55"/><path d="M19 11.500c2-5 5-5.500 7-4.500" fill="none" stroke="#a87440" stroke-width="2"/><path d="M27 2.500l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#ffd24a"/>',
  heavy:
    '<path d="M10 3h12v12c0 7-6 14-6 14s-6-7-6-14z" fill="#d2aa4e"/><rect x="10" y="7" width="12" height="3" fill="#9a6a2a"/><path d="M10 15c0 7 6 14 6 14s6-7 6-14z" fill="#8d9189"/>',
  driller:
    '<path d="M10 2h12l-2.500 5h-7z" fill="#6c716a"/><rect x="11" y="7" width="10" height="10" rx="1" fill="#d9523a"/><path d="M10 17h12l-6 13z" fill="#c4c9bf"/><path d="M11.500 20.500l8.500-1.500M13.200 24.500l5.500-1" stroke="#171613" stroke-width="1.600"/>',
  meteor:
    '<path d="M3 3 23 14l-9 9z" fill="#d9523a"/><path d="M8 8l13 8-5 5z" fill="#ffd24a"/><circle cx="21" cy="21" r="7.500" fill="#7a5644"/><circle cx="19" cy="19" r="2" fill="#3a2a22"/><circle cx="24" cy="23.500" r="1.500" fill="#3a2a22"/>',
  ore: '<path d="M16 3l7 8.500-7 8.500-7-8.500z" fill="#ffd24a"/><path d="M16 3l7 8.500H9z" fill="#fff0b0"/><path d="M7 17l4.500 5.500L7 28l-4.500-5.500zM25 17l4.500 5.500L25 28l-4.500-5.500z" fill="#d2aa4e"/>',
  lucky:
    '<path d="M8 27V15a8 8 0 0 1 16 0v12h-5V15a3 3 0 0 0-6 0v12z" fill="#e0b958"/><g fill="#171613"><circle cx="10.500" cy="23" r="1"/><circle cx="21.500" cy="23" r="1"/><circle cx="10.800" cy="16" r="1"/><circle cx="21.200" cy="16" r="1"/></g>',
  snow: '<path d="M16 3v26M4.700 9.500l22.600 13M27.300 9.500 4.700 22.500" stroke="#9fd0ea" stroke-width="2.600" stroke-linecap="round"/><circle cx="16" cy="16" r="3.200" fill="#eadfbd"/>',
  crate:
    '<rect x="4" y="8" width="24" height="18" fill="#8a5a2e"/><path d="M4 14h24M4 20h24M4 8l24 18M28 8 4 26" stroke="#5b3a1c" stroke-width="1.600"/><rect x="4" y="8" width="24" height="18" fill="none" stroke="#c9945a" stroke-width="2"/>',
  tin: '<rect x="7" y="9" width="18" height="18" rx="2" fill="#aeb3a9"/><ellipse cx="16" cy="9" rx="9" ry="3" fill="#e6e9df"/><rect x="7" y="15" width="18" height="7" fill="#c8452e"/>',
  flak: '<circle cx="12" cy="23" r="6" fill="none" stroke="#a87440" stroke-width="2.600"/><path d="M12 23 28.500 8" stroke="#aeb3a9" stroke-width="4" stroke-linecap="round"/><path d="M12 23 3 28" stroke="#6d7848" stroke-width="2.600" stroke-linecap="round"/><circle cx="12" cy="23" r="1.800" fill="#eadfbd"/>',
  daily:
    '<rect x="5" y="7" width="22" height="20" rx="2" fill="#eadfbd"/><path d="M5 9a2 2 0 0 1 2-2h18a2 2 0 0 1 2 2v4H5z" fill="#c8452e"/><path d="M10.500 4v6M21.500 4v6" stroke="#171613" stroke-width="2.400" stroke-linecap="round"/><path d="M9.500 18h3M14.500 18h3M19.500 18h3M9.500 22.500h3M14.500 22.500h3" stroke="#171613" stroke-width="2.400"/>',
  depth: '<path d="M16 4v20M7 16l9 10 9-10" fill="none" stroke="currentColor" stroke-width="4.500"/>',
  mask:
    '<path d="M6 14c0-7 4-10 10-10s10 3 10 10v5c0 4-3 6-6 7h-8c-3-1-6-3-6-7z" fill="#5d6650" stroke="#171613" stroke-width="1.5"/><circle cx="11.500" cy="14" r="3.600" fill="#1b1d19" stroke="#cdb98a" stroke-width="1.4"/><circle cx="20.500" cy="14" r="3.600" fill="#1b1d19" stroke="#cdb98a" stroke-width="1.4"/><rect x="11.500" y="21" width="9" height="8" rx="2" fill="#8a8d82" stroke="#171613" stroke-width="1.4"/><path d="M13 24h6M13 26.500h6" stroke="#171613"/>',
  gas: '<g fill="#b9c44a"><circle cx="11" cy="16" r="6.500"/><circle cx="19" cy="12" r="7.500"/><circle cx="23" cy="19" r="5.500"/><circle cx="15" cy="21" r="5.500"/></g><path d="M9 28h3M15 29h4M22 28h2" stroke="#b9c44a" stroke-width="2" stroke-linecap="round"/><path d="M13 14a3 3 0 0 1 4-2M19 18a3 3 0 0 0 3-2" fill="none" stroke="#5f6a1c" stroke-width="1.5" stroke-linecap="round"/>',
  lode: '<path d="M16 4l9 9-9 15-9-15z" fill="#e8c35a"/><path d="M16 4l9 9H7z" fill="#fff0b0"/><path d="M16 13v15" stroke="#8a6a1c"/><path d="M4 8l2 2M28 8l-2 2M3 18h3M26 18h3" stroke="#9fe8a0" stroke-width="2" stroke-linecap="round"/>',
  ledger:
    '<rect x="6" y="5" width="20" height="23" rx="1.500" fill="#e9dfc2" stroke="#171613" stroke-width="1.5"/><rect x="11" y="3" width="10" height="5" rx="1.500" fill="#8a8d82" stroke="#171613"/><path d="M10 13h12M10 17h12M10 21h6" stroke="#5c4a2c" stroke-width="1.8"/><path d="M18 22l2 2 4-5" fill="none" stroke="#b3261a" stroke-width="2"/>',
  bottle:
    '<rect x="10" y="9" width="12" height="20" rx="4" fill="#b9c44a" stroke="#171613" stroke-width="1.5"/><rect x="13.500" y="4" width="5" height="5" fill="#8a8d82" stroke="#171613"/><path d="M11 3h10" stroke="#8a8d82" stroke-width="2.500" stroke-linecap="round"/><path d="M10 16h12" stroke="#171613" stroke-width="1.5"/><path d="M16 18.500l3 3.500-3 3.500-3-3.500z" fill="#e8c35a"/>',
  plunger:
    '<rect x="6" y="15" width="18" height="13" rx="1.500" fill="#8a5a2e" stroke="#171613" stroke-width="1.5"/><path d="M15 15V6M9 6h12" stroke="#cdb98a" stroke-width="3" stroke-linecap="round"/><path d="M24 22c4 0 3-6 6-6" fill="none" stroke="#d4472d" stroke-width="1.8"/><circle cx="11" cy="21.500" r="1.500" fill="#e8c35a"/><circle cx="19" cy="21.500" r="1.500" fill="#e8c35a"/>',
};
// which drawing goes with which upgrade / boon / attack
const IC_FOR = {
  shovel: 'shovel', drill: 'drill', armour: 'armour', atk: 'burst', // upgrades (gen, mg, pump read as upgrades below)
  crew: 'shovel', shift: 'brodie', rich: 'ore', deep: 'bolt', plate: 'armour', shelter: 'room', cool: 'snow', timber: 'prop', salvage: 'crate', rations: 'tin',
  masks: 'mask', sappers: 'plunger', lode: 'lode', quarter: 'ledger', gasworks: 'bottle',
  fam_dig: 'shovel', fam_ore: 'ore', fam_iron: 'armour', // boon families
};
const icon = id => `<svg class="ic" viewBox="0 0 32 32" aria-hidden="true">${IC[IC_FOR[id] || id] || IC.upg}</svg>`;
const upIcon = id => icon({ gen: 'bolt', mg: 'belt' }[id] || id);
for (const el of document.querySelectorAll('[data-ic]')) el.innerHTML = icon(el.dataset.ic);

function buildTray() {
  const tray = $('tray');
  tray.innerHTML = '';
  for (const it of ITEMS) {
    const el = document.createElement('div');
    el.className = 'item';
    el.dataset.id = it.id;
    const sub = it.kind === 'draw' ? 'DRAW' : it.id === 'upg' ? 'SHOP' : it.id === 'room' ? 'BUILD' : it.cost ? '◆' + it.cost : 'FREE';
    el.innerHTML = `${icon(it.id)}<b>${it.name}</b><i${it.kind === 'stamp' ? ' class="cost"' : ''}>${sub}</i>`;
    tray.append(el);
  }
  goldShown = Math.floor(gold);
  hudCache = {};
  minersDownSeen = 0;
}
function refreshTray() {
  for (const el of $('tray').children) {
    const it = ITEM[el.dataset.id];
    el.classList.toggle('poor', it.cost > gold);
    if (it.kind === 'draw') {
      el.classList.toggle('sel', drawMode);
      setText(el.lastChild, drawMode ? 'ON' : 'DRAW');
    } else if (it.id === 'room') {
      el.classList.toggle('sel', !!roomPending);
      setText(el.lastChild, roomPending ? 'CANCEL' : 'BUILD');
    }
  }
}
// the HUD is touched every frame, so only write to the page when a value has actually changed
let hudCache = {},
  goldShown = 0,
  goldBumpAt = 0;
function setText(el, v) {
  if (el.textContent !== v) el.textContent = v;
}
function hudSet(id, v) {
  if (hudCache[id] === v) return;
  hudCache[id] = v;
  $(id).textContent = v;
}
function hudClass(id, cls, on) {
  const k = id + '.' + cls;
  if (hudCache[k] === on) return;
  hudCache[k] = on;
  $(id).classList.toggle(cls, on);
}
function updateHUD() {
  const t = Math.floor(game.t);
  hudSet('timeTxt', String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'));
  // the label over the clock: the wave count, or the Big Push while it is close or under way
  const toPush = game.pushAt && !tut.on && !game.war ? game.pushAt - game.t : 1e9,
    inPush = game.pushes && game.pushAt - game.t > PUSH_EVERY - 17;
  hudSet('waveTxt', inPush ? 'PUSH ' + game.pushes : toPush <= 30 ? 'PUSH ' + Math.ceil(toPush) + 's' : game.events ? 'WAVE ' + game.events : '');
  hudClass('timeStat', 'push', toPush <= PUSH_WARN);
  // under fire: shells in the air, raiders you can see, or a storm overhead
  hudClass('timeStat', 'alert', toPush <= PUSH_WARN || shells.length > 0 || rainUntil > game.t || soldiers.some(s => !s.tun || s.revealed));
  // gold rolls toward its real value so income and spending read as movement
  const gNow = Math.floor(gold);
  if (goldShown !== gNow) {
    const d = gNow - goldShown,
      now = performance.now();
    if (Math.abs(d) >= 5 && now - goldBumpAt > 420) {
      goldBumpAt = now;
      const gs = $('goldStat');
      gs.classList.remove('up', 'down');
      void gs.offsetWidth;
      gs.classList.add(d > 0 ? 'up' : 'down');
    }
    goldShown += Math.abs(d) > 600 ? d : Math.sign(d) * Math.max(1, Math.ceil(Math.abs(d) * 0.16));
    hudSet('goldTxt', String(goldShown));
  }
  const tot = gens.reduce((a, gn) => a + Math.max(0, gn.hp), 0),
    mx = gens.reduce((a, gn) => a + gn.max, 0) || 1,
    weak = gens.reduce((a, gn) => Math.min(a, gn.hp / gn.max), 1);
  const w = Math.round((tot / mx) * 100) + '%';
  if (hudCache.hqW !== w) {
    hudCache.hqW = w;
    $('hqFill').style.transform = `scaleX(${tot / mx})`;
  }
  hudClass('hqBar', 'hurt', weak < 0.35);
  hudClass('hqBar', 'last', gens.length === 1 && !tut.on && game.t > 30);
  const rate = gens.reduce((a, gn) => a + genEff(gn), 0) * 60;
  hudSet('hqText', `GEN ${gens.length} · ${Math.round(rate)}◆/m`);
  refreshTray();
  if (tick % 15 === 0) updateSide();
  if (net.on && net.started && !$('atkTray').hidden) refreshAtkTray();
}
// the row beside the minimap: countdowns first (counter-mine, Big Push), then depth and stratum, miners,
// enemy batteries (tap to look), relics
const STRATUM_SHORT = ['SOIL', 'CLAY', 'MARL', 'OLD FRONT', 'GLOW'];
let minersDownSeen = 0,
  minerHitUntil = 0;
const alertBattery = () => batteries.filter(b => !b.done && b.alert).sort((a, b) => a.cm - b.cm)[0];
function updateSide() {
  const up2 = diggers.reduce((a, d) => a + (d.down ? 0 : 1), 0),
    down = diggers.length - up2,
    left = batteries.filter(b => !b.done).length,
    now = performance.now();
  // a miner just went down: flash the chip and say so (the chip alone is easy to miss)
  if (down > minersDownSeen && state === 'play' && game.t > 1) {
    if (now > minerHitUntil + 4000) {
      toast(rooms.some(r => r.kind === 'hospital') ? 'Miner down — the medic is on his way' : 'Miner down! A Field Hospital (ROOM) would save him');
      haptic('medium');
    }
    minerHitUntil = now + 1600;
  }
  minersDownSeen = down;
  const ab = alertBattery(),
    toPush = game.pushAt && !tut.on && !game.war ? game.pushAt - game.t : 1e9,
    tr = Math.round(tierAt((game.deep || 0) + SKY));
  const html =
    (ab ? `<span class="oc cd bt" data-cm="1">${icon('plunger')}${Math.ceil(ab.cm / 4)}s</span>` : '') +
    (toPush <= PUSH_WARN && toPush > 0 ? `<span class="oc cd">PUSH ${Math.ceil(toPush)}s</span>` : '') +
    `<span class="oc">${icon('depth')}${game.deep || 0}<em class="s${tr}">${STRATUM_SHORT[tr] || ''}</em></span>` +
    `<span class="oc${down ? ' bad' : ''}${now < minerHitUntil ? ' hit' : ''}">${icon('miners')}${up2}${down ? '<u>-' + down + '</u>' : ''}</span>` +
    (batteries.length ? `<span class="oc bt">⚑ ${batteries.length - left}/${batteries.length}</span>` : '') +
    (game.relics ? `<span class="oc rl">★ ${game.relics}</span>` : '');
  if (hudCache.side !== html) {
    hudCache.side = html;
    $('objStat').innerHTML = html;
  }
  // ring the battery's mark on the minimap while its counter-mine is counting down
  const ping = $('miniPing');
  if (ab && !$('mini').hidden) {
    const r = $('mini').getBoundingClientRect(),
      key = ab.side + ':' + ab.y + ':' + r.top;
    if (hudCache.ping !== key) {
      hudCache.ping = key;
      ping.style.transform = `translate(${Math.round(ab.side < 0 ? r.left + 3 : r.right - 3)}px,${Math.round(r.top + ((ab.y / 4 - 0.5) / 110) * r.height)}px)`;
      ping.hidden = false;
    }
  } else if (hudCache.ping) {
    hudCache.ping = '';
    ping.hidden = true;
  }
}
function refreshAtkTray() {
  const cool = (sendAttack.cool || 0) > performance.now();
  for (const el of $('atkTray').children) {
    if (!el.dataset.atk) continue;
    const a = ATTACKS.find(x => x.id === el.dataset.atk);
    el.classList.toggle('poor', a.cost > gold);
    el.classList.toggle('cool', cool);
  }
  $('rivalBar').classList.toggle('cool', cool);
}
// roll a number up to its value (game-over score)
function tickNumber(el, to, ms = 900) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || to <= 0) {
    el.textContent = to.toLocaleString();
    return;
  }
  const t0 = performance.now();
  (function step(now) {
    const k = Math.min(1, (now - t0) / ms),
      e = 1 - (1 - k) ** 3;
    el.textContent = Math.round(to * e).toLocaleString();
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  })(t0);
}
// a light tick under the thumb for every button
document.addEventListener('pointerdown', e => {
  if (e.target.closest && e.target.closest('button')) haptic('light');
});

// ---------- input
const pointers = new Map();
let roomGhost = null,
  drillTap = null,
  pendingAt = 0,
  gesture = null,
  ghostPos = null,
  dragItem = null,
  lastPan = 0,
  pinch = null;
function pinchState() {
  const ps = [...pointers.values()],
    a = ps[0],
    b = ps[1] || ps[0];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
}
function toWorld(cx, cy) {
  return { x: cam.x + (cx * dpr) / scale, y: cam.y + (cy * dpr) / scale };
}
const PAINT_R = 1.6,
  PAINT_COST = 0.5; // ◆ per cell of drawn concrete
let drawMode = false,
  drawAt = null,
  paintLast = null,
  paintAcc = 0,
  paintN = 0;
function paintConcrete(p) {
  const from = paintLast || p,
    n = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 0.7));
  for (let k = 0; k <= n; k++) {
    const cx = from.x + ((p.x - from.x) * k) / n,
      cy = from.y + ((p.y - from.y) * k) / n;
    for (let y = Math.floor(cy - PAINT_R); y <= cy + PAINT_R; y++)
      for (let x = Math.floor(cx - PAINT_R); x <= cx + PAINT_R; x++) {
        if (!free(x, y) || (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > PAINT_R * PAINT_R) continue;
        if (paintAcc + PAINT_COST >= 1 && gold < 1) {
          if (!paintConcrete.warned) {
            paintConcrete.warned = true;
            toast('Out of gold');
            sfx.deny();
          }
          paintLast = p;
          return;
        }
        paintAcc += PAINT_COST;
        if (paintAcc >= 1) {
          paintAcc -= 1;
          gold -= 1;
        }
        setCell(x, y, CONC);
        game.concrete++;
        if (++paintN % 8 === 0) sfx.dig();
      }
  }
  paintLast = p;
}
function ghost() {
  if (state !== 'play' || !ghostPos || !dragItem || !dragItem.active || dragItem.id === 'concrete')
    return null;
  return stampFor(dragItem.id, ghostPos.x, ghostPos.y);
}
function canDigNear(w) {
  const R = 3.2;
  for (let y = Math.floor(w.y - R); y <= w.y + R; y++)
    for (let x = Math.floor(w.x - R); x <= w.x + R; x++) {
      if (!inB(x, y) || (x + 0.5 - w.x) ** 2 + (y + 0.5 - w.y) ** 2 > R * R) continue;
      const i = y * W + x;
      if (!DIGT[g[i]]) continue;
      if (
        (x > 0 && !SOLID[g[i - 1]]) ||
        (x < W - 1 && !SOLID[g[i + 1]]) ||
        (y > 0 && !SOLID[g[i - W]]) ||
        (y < H - 1 && !SOLID[g[i + W]])
      )
        return true;
    }
  return false;
}
const trayTop = () => innerHeight - $('tray').offsetHeight;
const roomGhostFrom = e => toWorld(e.clientX, e.clientY - (e.pointerType === 'touch' ? 80 : 0)); // rooms are big: float the preview well above the finger
function ghostFrom(e) {
  const off = e.pointerType === 'touch' ? 44 : 0;
  return toWorld(e.clientX, e.clientY - off);
}
const rivalView = () => net.on && net.started && net.view !== 'me';
let swipe = null;
cv.addEventListener('pointerdown', e => {
  if (
    rivalView() ||
    (net.on && net.started && (e.clientX < 26 || e.clientX > innerWidth - 26) && state === 'play')
  ) {
    swipe = {
      x: e.clientX,
      y: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      t: performance.now(),
      id: e.pointerId,
      edge: !rivalView(),
    };
    return;
  }
  if (state !== 'play') return;
  sfx.init();
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  cam.vy = 0;
  cam.vx = 0;
  if (pointers.size >= 2) {
    gesture = 'pan2';
    digAt = null;
    drawAt = null;
    paintLast = null;
    pinch = pinchState();
    return;
  }
  const w = toWorld(e.clientX, e.clientY);
  if (roomPending) {
    gesture = 'room';
    roomGhost = roomGhostFrom(e);
    drillTap = { sx: e.clientX, sy: e.clientY };
    return;
  }
  const dr = drillAt(w);
  if (dr) {
    gesture = 'drill';
    drillTap = { d: dr, sx: e.clientX, sy: e.clientY };
    return;
  }
  const gt = genAt(Math.floor(w.x), Math.floor(w.y));
  if (gt) {
    gesture = 'gen';
    drillTap = { gn: gt, sx: e.clientX, sy: e.clientY };
    return;
  }
  gesture = 'pending';
  pendingAt = performance.now(); // becomes a dig unless a second finger lands quickly
});
addEventListener('pointermove', e => {
  if (swipe && e.pointerId === swipe.id) {
    if (!swipe.edge) {
      const dy = ((e.clientY - swipe.ly) * dpr) / (cv.width / VIEWW);
      net.rv.y -= dy;
      net.rv.vy = -dy;
    }
    swipe.lx = e.clientX;
    swipe.ly = e.clientY;
    return;
  }
  if (dragItem) {
    if (dragItem.noDrag || e.pointerId !== dragItem.pid) return;
    if (!dragItem.active && Math.hypot(e.clientX - dragItem.sx, e.clientY - dragItem.sy) > 5)
      dragItem.active = true;
    if (dragItem.active) {
      ghostPos = e.clientY < trayTop() - 4 ? ghostFrom(e) : null;
      if (dragItem.id === 'concrete') {
        if (ghostPos) paintConcrete(ghostPos);
        else paintLast = null;
      }
    }
    return;
  }
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = ((e.clientX - p.x) * dpr) / scale,
    dy = ((e.clientY - p.y) * dpr) / scale;
  p.x = e.clientX;
  p.y = e.clientY;
  if (gesture === 'pan') {
    cam.x -= dx;
    cam.y -= dy;
    cam.vx = -dx;
    cam.vy = -dy;
    lastPan = performance.now();
    clampCam();
  } else if (gesture === 'pan2') {
    if (pointers.size < 2) {
      pinch = null;
      return;
    }
    const n = pinchState();
    if (pinch) {
      tut.moved += Math.abs(n.x - pinch.x) + Math.abs(n.y - pinch.y) + Math.abs(n.d - pinch.d);
      const wx = cam.x + (pinch.x * dpr) / scale,
        wy = cam.y + (pinch.y * dpr) / scale;
      cam.zoom = Math.max(ZMIN, Math.min(3.5, (cam.zoom * n.d) / pinch.d));
      scale = (cv.width / VIEWW) * cam.zoom;
      cam.x = wx - (n.x * dpr) / scale;
      cam.y = wy - (n.y * dpr) / scale;
      clampCam();
    }
    pinch = n;
  } else if (gesture === 'dig') digAt = toWorld(e.clientX, e.clientY);
  else if (gesture === 'room') roomGhost = roomGhostFrom(e);
});
function endPointer(e) {
  if (swipe && e.pointerId === swipe.id) {
    const dx = e.clientX - swipe.x,
      dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) pageStep(dx < 0 ? 1 : -1);
    swipe = null;
    return;
  }
  if (dragItem) {
    if (e.pointerId !== dragItem.pid) return;
    if (dragItem.active) {
      if (dragItem.id === 'concrete') {
        paintLast = null;
        paintConcrete.warned = false;
        if (paintN) haptic('light');
        paintN = 0;
      } else if (e.type === 'pointerup' && ghostPos) place(dragItem.id, ghostPos.x, ghostPos.y);
    } else if (e.type === 'pointerup') {
      const it = ITEM[dragItem.id];
      if (it.kind === 'action') doAction(it.id);
      else if (it.kind === 'draw') {
        drawMode = !drawMode;
        refreshTray();
        toast(
          drawMode
            ? 'CONCRETE ON — one finger draws walls. Tap it again to dig.'
            : 'CONCRETE OFF — one finger digs.'
        );
      } else toast(`Drag ${it.name} out of the tray and drop it`);
    }
    if (dragItem.el) dragItem.el.classList.remove('down');
    dragItem = null;
    ghostPos = null;
    return;
  }
  if (!pointers.has(e.pointerId)) return;
  if (
    (gesture === 'drill' || gesture === 'gen') &&
    pointers.size === 1 &&
    e.type === 'pointerup' &&
    drillTap
  ) {
    const p = pointers.get(e.pointerId);
    if (Math.hypot(p.x - drillTap.sx, p.y - drillTap.sy) < 16) {
      if (drillTap.d) pressDrill(drillTap.d);
      else overcharge(drillTap.gn);
    }
  }
  if (gesture === 'room' && pointers.size === 1 && e.type === 'pointerup' && roomGhost) {
    if (place(roomPending, roomGhost.x, roomGhost.y)) roomPending = null;
  }
  pointers.delete(e.pointerId);
  pinch = null;
  if (gesture === 'draw') {
    paintLast = null;
    paintConcrete.warned = false;
    drawAt = null;
    if (paintN) haptic('light');
    paintN = 0;
  }
  if (pointers.size === 0) {
    if (performance.now() - lastPan > 80) {
      cam.vy = 0;
      cam.vx = 0;
    }
    gesture = null;
    digAt = null;
  }
}
addEventListener('pointerup', endPointer);
addEventListener('pointercancel', endPointer);
$('tray').addEventListener('pointerdown', e => {
  const el = e.target.closest('.item');
  if (!el || state !== 'play') return;
  e.preventDefault();
  if (el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
  sfx.init();
  dragItem = { id: el.dataset.id, pid: e.pointerId, sx: e.clientX, sy: e.clientY, active: false, el };
  el.classList.add('down');
  haptic('light');
  if (ITEM[el.dataset.id].kind === 'action') dragItem.noDrag = true;
});
// A tap on ROOM or UPGRADE opens a sheet under the finger. Without this the click that follows the touch
// lands on whatever button the sheet put there (it used to hit Cancel and shut the sheet again).
$('tray').addEventListener('touchend', e => e.preventDefault(), { passive: false });
cv.addEventListener(
  'wheel',
  e => {
    if (state !== 'play') return;
    e.preventDefault();
    tut.moved += Math.abs(e.deltaY) / 4;
    if (e.ctrlKey) zoomAt(cam.zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    else {
      cam.x += ((e.deltaX * dpr) / scale) * 0.5;
      cam.y += ((e.deltaY * dpr) / scale) * 0.5;
      clampCam();
    }
  },
  { passive: false }
);
document.addEventListener(
  'touchmove',
  e => {
    if (!e.target.closest('.card, .scroll')) e.preventDefault();
  },
  { passive: false }
);
document.addEventListener('gesturestart', e => e.preventDefault());
mini.addEventListener('pointerdown', e => {
  const r = mini.getBoundingClientRect();
  const jump = ev => {
    cam.y = ((ev.clientY - r.top) / r.height) * H - viewRows() / 2;
    cam.vy = 0;
    clampCam();
  };
  jump(e);
  const mv = ev => jump(ev),
    up = () => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
    };
  addEventListener('pointermove', mv);
  addEventListener('pointerup', up);
  e.stopPropagation();
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && state === 'play') pause();
  if (e.key === 'Escape' && state === 'paused') resume();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'play') pause();
});

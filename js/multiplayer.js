// SAPPER — multiplayer.js
// Trench War: lobby, peer-to-peer messages, rival pages, attacks.
// Loaded as a plain <script> in the order listed in index.html; all files share one global scope.
'use strict';

// ---------- TRENCH WAR: 2-4 players on their own phones (PeerJS / WebRTC; the host relays)
// Each phone runs its own bunker on the same map. Phones swap status, a low-res snapshot of each bunker (so you can
// swipe over and watch the damage) and attacks bought with gold.
const netFresh = () => ({
  on: false,
  host: false,
  peer: null,
  conns: [],
  code: '', // set once you're in: the host's code
  want: '', // the code a joiner is trying to reach
  key: '', // a joiner's secret for this war: lets the host recognise them when they reconnect
  keys: new Map(), // host: key -> player id
  myId: '',
  started: false,
  seed: 0,
  view: 'me',
  players: Object.create(null),
  order: [],
  alive: true,
  link: 'ok', // joiner: 'ok' | 'lost' (reconnecting) | 'gone' (the war has moved on without this phone)
  joinAt: 0,
  hostSeen: 0,
  lostAt: 0,
  rejoinAt: 0,
  brokerAt: 0,
  beat: 0,
  beatAt: 0,
  seq: 0, // snapshot counter
  snapTick: -1e9,
  last: null, // the cells as last sent, for sending only the rows that changed
  wantFull: true,
  fullAt: -1e9,
  eid: 0,
  atkN: 0,
  pending: [], // attacks sent but not yet acknowledged by their target
  inbox: [], // attacks that arrived while the game was paused
  inboxAt: -1e9,
});
const net = Object.assign(netFresh(), {
  rv: { x: 0, y: 0, vy: 0 },
  cfg: { quiet: 7000, grace: 60000 }, // ms of silence before a player shows NO SIGNAL; ms away before they're out
  perf: {
    snaps: 0,
    snapMs: 0,
    snapMax: 0,
    bytes: 0,
    fulls: 0,
    skipped: 0,
    rxMax: 0,
    rxSnapMax: 0,
    rxSnapMs: 0,
    rxSnaps: 0,
    needs: 0,
    resent: 0,
  },
});
const ATTACKS = [
  { id: 'barrage', name: 'BARRAGE', cost: 60, label: 'AN ARTILLERY BARRAGE' },
  { id: 'gas', name: 'GAS', cost: 70, label: 'GAS SHELLS' },
  { id: 'raid', name: 'RAID', cost: 80, label: 'A RAIDING PARTY' },
  { id: 'tunnel', name: 'TUNNEL', cost: 90, label: 'TUNNELLERS' },
  { id: 'heavy', name: 'HEAVY', cost: 130, label: 'THE HEAVY GUNS' },
  { id: 'driller', name: 'DRILL BOMB', cost: 150, label: 'A DRILLER BOMB' },
  { id: 'meteor', name: 'METEOR', cost: 220, label: 'A METEOR' },
  { id: 'mine', name: 'MINE', cost: 0, label: 'A MINE UNDER YOUR LINE', hidden: true }, // not bought: earned by blowing an enemy sap (deep.js)
];
// anything a peer sends is untrusted: names are reduced to plain letters/digits before they're shown anywhere
const validId = id =>
  typeof id === 'string' &&
  id.length > 0 &&
  id.length <= 64 &&
  !['__proto__', 'constructor', 'prototype'].includes(id);
const hasPlayer = id => validId(id) && Object.prototype.hasOwnProperty.call(net.players, id);
// a bunker snapshot's entity lists: arrays of small number tuples, capped, or the whole snapshot is dropped
function cleanEnt(e) {
  if (!e || typeof e !== 'object') return null;
  const out = {};
  const spec = {
    gens: 7,
    rooms: 6,
    diggers: 6,
    medics: 5,
    soldiers: 5,
    shells: 4,
    flashes: 5,
    pumps: 2,
    mgs: 3,
    drills: 3,
    doors: 4,
  };
  for (const k in spec) {
    const arr = Array.isArray(e[k]) ? e[k] : [];
    out[k] = arr.slice(0, 256).map(t => {
      const a = Array.isArray(t) ? t.slice(0, spec[k]).map(v => Number(v) | 0) : [];
      while (a.length < spec[k]) a.push(0);
      return a;
    });
  }
  for (const f of out.flashes) {
    f[2] = Math.max(0, Math.min(f[2], 60));
  }
  for (const gn of out.gens) {
    gn[2] = Math.max(1, Math.min(gn[2], 40));
    gn[3] = Math.max(1, Math.min(gn[3], 40));
    gn[5] = Math.max(1, gn[5]);
  }
  for (const r of out.rooms) {
    r[3] = Math.max(1, Math.min(r[3], 40));
    r[4] = Math.max(1, Math.min(r[4], 40));
  }
  for (const d of out.doors) d[2] = Math.max(1, Math.min(d[2], 12));
  return out;
}
// the network serializer needs a plain object, not the null-prototype map
const rosterOut = () =>
  Object.fromEntries(
    Object.entries(net.players).map(([id, p]) => [
      id,
      { name: cleanName(p.name), alive: p.alive !== false, away: !!p.away, left: !!p.left },
    ])
  );
const cleanName = n =>
  String(n || '?')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim()
    .slice(0, 10) || '?';
const myName = () =>
  ($('warName').value || localStorage.getItem('sapper.name') || 'SAPPER').toUpperCase().slice(0, 10);
// ---- sending. Snapshots are droppable: if a link is backed up they are skipped (the receiver notices the gap and
// asks for a fresh full one) so attacks and status never queue behind stale pictures of a bunker.
const connBusy = c => (c.dataChannel && c.dataChannel.bufferedAmount > 65536) || c.bufferSize > 0;
function netSend(msg, except, only) {
  if (!msg.from) msg.from = net.myId; // relayed messages keep their original sender
  let n = 0;
  for (const c of net.conns) {
    if (!c.open || c === except || (net.host && !c.pid) || (only && c.pid !== only)) continue;
    if (msg.t === 'snap' && connBusy(c)) {
      net.perf.skipped++;
      continue;
    }
    try {
      c.send(msg);
      n++;
    } catch (e) {}
  }
  return n;
}
function warStatus(t) {
  $('warStatus').textContent = t;
}
function warLobby() {
  const box = $('warPlayers');
  box.textContent = '';
  const ids = Object.keys(net.players);
  if (net.code) {
    const c = document.createElement('div');
    c.className = 'code';
    c.textContent = net.code;
    const l = document.createElement('div');
    l.className = 'codelabel';
    l.textContent = net.host ? 'GAME CODE — TELL YOUR MATES' : 'GAME CODE';
    box.append(l, c);
  }
  ids.forEach((id, k) => {
    const d = document.createElement('div');
    d.className = 'slot' + (id === net.myId ? ' me' : '');
    d.textContent = (id === net.myId ? '★ ' : '') + cleanName(net.players[id].name);
    d.dataset.n = k + 1;
    box.append(d);
  });
  if (net.code)
    for (let k = ids.length; k < 4; k++) {
      const d = document.createElement('div');
      d.className = 'slot open';
      d.textContent = 'OPEN';
      d.dataset.n = k + 1;
      box.append(d);
    }
  $('warStart').hidden = !(net.host && ids.length >= 2 && !net.started);
  $('warScr').classList.toggle('inlobby', !!net.code);
}
function netReset() {
  const peer = net.peer;
  if (peer) {
    if (net.code) netSend({ t: 'bye' }); // tell the others straight away instead of leaving them to time out
    setTimeout(() => {
      try {
        peer.destroy();
      } catch (e) {}
    }, 250);
  }
  clearInterval(net.beat);
  Object.assign(net, netFresh());
  show('warTabs', false);
  show('atkTray', false);
  show('spectBtn', false);
  show('netNote', false);
  show('rivalWait', false);
  document.body.classList.remove('war', 'rival');
}
// a failed host/join attempt: clear everything so the Host and Join buttons work again, and say why
function netFail(msg) {
  netReset();
  warStatus(msg);
  warLobby();
}
const netErr = e =>
  ({
    network: 'No connection to the game server — check your signal',
    'server-error': 'The game server is not answering — try again',
    'socket-error': 'No connection to the game server — check your signal',
    'socket-closed': 'Lost the game server — try again',
    'browser-incompatible': "This browser can't do multiplayer",
    webrtc: "Couldn't link the phones — try again, or try another network",
    'unavailable-id': 'Code clash — try again',
  })[e && e.type] || 'Network problem: ' + (e && e.type);
function newPeer(id) {
  // PeerJS's own servers plus two more public STUN servers, for phones on awkward networks
  const base = window.peerjs && peerjs.util && peerjs.util.defaultConfig;
  const opts = base
    ? {
        config: Object.assign({}, base, {
          iceServers: [
            ...(base.iceServers || []),
            { urls: 'stun:stun.cloudflare.com:3478' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
        }),
      }
    : {};
  return id ? new Peer(id, opts) : new Peer(opts);
}
function beatStart() {
  clearInterval(net.beat);
  net.beatAt = performance.now();
  net.beat = setInterval(netBeat, 1000);
}
function brokerLost(peer) {
  setTimeout(() => {
    if (net.peer !== peer || peer.destroyed || !peer.disconnected) return;
    net.brokerAt = performance.now();
    try {
      peer.reconnect();
    } catch (e) {}
  }, 800);
}
function netHost() {
  if (net.on && net.host) {
    warStatus(net.code ? "You're already hosting — share this code:" : 'Setting up…');
    return;
  }
  if (net.on && !net.host) {
    warStatus("You've already joined a game");
    return;
  }
  if (!window.Peer) {
    warStatus('Multiplayer needs a connection the first time — open the game online once.');
    return;
  }
  netReset();
  net.on = true;
  net.host = true;
  warStatus('Setting up…');
  hostOpen(0, '');
  beatStart();
}
function hostOpen(tries, keep) {
  const code =
    keep || Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[(Math.random() * 24) | 0]).join('');
  const peer = (net.peer = newPeer('sapper-war-' + code));
  peer.on('open', id => {
    if (net.peer !== peer || net.code) return; // (it fires again after a reconnect to the server)
    net.myId = id;
    net.code = code;
    net.players[id] = { name: myName(), alive: true };
    warStatus('Tell your mates this code:');
    warLobby();
  });
  peer.on('connection', c => {
    if (net.peer !== peer) return;
    c.seen = performance.now();
    net.conns.push(c);
    c.on('data', m => {
      c.seen = performance.now();
      onNet(m, c);
    });
    c.on('close', () => connLost(c));
    c.on('error', () => {});
  });
  peer.on('disconnected', () => brokerLost(peer));
  peer.on('error', e => {
    if (net.peer !== peer || e.type === 'peer-unavailable') return;
    if (e.type === 'unavailable-id' && !net.code && tries < 4) {
      try {
        peer.destroy();
      } catch (e2) {}
      hostOpen(tries + 1, '');
      return;
    }
    if (net.started) return; // mid-war: the heartbeat keeps trying to get back
    if (!net.code) netFail(netErr(e));
    else warStatus(netErr(e) + ' — retrying…');
  });
}
// host: a connection closed. In the lobby the player is simply gone; in a war they get a minute to come back.
function connLost(c) {
  if (!net.conns.includes(c)) return;
  net.conns = net.conns.filter(x => x !== c);
  const id = c.pid;
  if (!id || !hasPlayer(id) || net.conns.some(x => x.pid === id)) return;
  if (!net.started) playerLeft(id);
  else markAway(id, true);
}
function markAway(id, away) {
  const p = net.players[id];
  if (!p || p.left || !!p.away === away) return;
  p.away = away;
  p.awayAt = performance.now();
  if (net.host) netSend({ t: 'away', id, on: away });
  if (net.started) toast(away ? `${p.name} lost signal` : `${p.name} is back`);
  refreshTabs();
}
function hostHello(m, c) {
  const reject = why => {
    try {
      c.send({ t: 'busy', why, from: net.myId });
    } catch (e) {}
    connLost(c); // the one place a connection is dropped from the list (it isn't a player, so nobody is marked away)
    setTimeout(() => {
      try {
        c.close();
      } catch (e) {}
    }, 800);
  };
  const key = typeof m.key === 'string' && m.key.length >= 8 && m.key.length <= 40 ? m.key : '';
  if (c.pid) {
    // already let in on this connection: a repeat hello can't change who it is. Same key = just say welcome again.
    if (key && net.keys.get(key) === c.pid)
      try {
        c.send({ t: 'welcome', from: net.myId, started: net.started, seed: net.seed, players: rosterOut() });
      } catch (e) {}
    return;
  }
  if (!net.conns.includes(c)) return; // already turned away
  if (!key || !net.code) return reject('old');
  const known = net.keys.get(key);
  let id;
  if (known && hasPlayer(known) && !net.players[known].left) {
    // someone we know, back on a fresh connection: carry on as the same player
    id = known;
    for (const o of net.conns)
      if (o !== c && o.pid === id) {
        o.pid = null;
        connLost(o);
        try {
          o.close();
        } catch (e) {}
      }
  } else if (net.started || known) return reject('started');
  else if (Object.keys(net.players).length >= 4) return reject('full');
  else {
    id = c.peer;
    if (!validId(id) || hasPlayer(id)) return reject('old');
    net.keys.set(key, id);
    net.players[id] = { name: '?', alive: true };
  }
  c.pid = id;
  const p = net.players[id];
  if (!net.started) p.name = cleanName(m.name);
  try {
    c.send({ t: 'welcome', from: net.myId, started: net.started, seed: net.seed, players: rosterOut() });
  } catch (e) {}
  if (p.away) markAway(id, false);
  netSend({ t: 'lobby', players: rosterOut(), full: true });
  if (net.started) {
    net.wantFull = true; // they need everyone's whole bunker again
    netSend({ t: 'need', to: '*' });
  }
  warLobby();
}
function netJoin() {
  if (net.on && net.host) {
    warStatus("You're hosting — your mates join you");
    return;
  }
  if (net.on && !net.host) {
    warStatus(net.code ? 'Already in the lobby' : 'Connecting…');
    return;
  }
  if (!window.Peer) {
    warStatus('Multiplayer needs a connection the first time — open the game online once.');
    return;
  }
  const code = $('warCode').value.trim().toUpperCase();
  if (code.length !== 4) {
    warStatus('Enter the 4-letter code');
    return;
  }
  netReset();
  net.on = true;
  net.want = code;
  net.key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  net.joinAt = performance.now();
  warStatus('Connecting…');
  joinOpen();
  beatStart();
}
function joinOpen() {
  const peer = (net.peer = newPeer());
  peer.on('open', id => {
    if (net.peer !== peer) return;
    if (!net.myId) {
      net.myId = id;
      net.players[id] = { name: myName(), alive: true };
    }
    const c = net.conns[0];
    if (!(c && c.open && net.link === 'ok' && net.code)) joinConnect();
  });
  peer.on('disconnected', () => brokerLost(peer));
  peer.on('error', e => {
    if (net.peer !== peer || net.code) return; // once you've been in, the heartbeat does the retrying
    netFail(e.type === 'peer-unavailable' ? 'No game with that code' : netErr(e));
  });
}
function joinConnect() {
  const peer = net.peer;
  if (!peer || peer.destroyed || peer.disconnected) return;
  for (const o of net.conns)
    try {
      o.close();
    } catch (e) {}
  const c = peer.connect('sapper-war-' + net.want, { reliable: true });
  net.conns = [c];
  c.on('open', () => {
    if (net.conns[0] !== c) return;
    try {
      c.send({ t: 'hello', from: net.myId, name: myName(), key: net.key });
    } catch (e) {}
  });
  c.on('data', m => onNet(m, c));
  c.on('close', () => {
    if (net.conns[0] === c) linkLost();
  });
  c.on('error', () => {});
}
// joiner: the line to the host has gone quiet or closed
function linkLost() {
  if (!net.on || net.host || !net.code || net.link !== 'ok') return;
  net.link = 'lost';
  net.lostAt = performance.now();
  net.rejoinAt = 0;
  if (net.started) toast('Signal lost — reconnecting…');
  else warStatus('Lost the host — reconnecting…'); // e.g. the host popped out to text the code to someone
  refreshTabs();
}
function rejoin() {
  const peer = net.peer;
  if (!peer || peer.destroyed) joinOpen();
  else if (!peer.disconnected) joinConnect(); // (a disconnected peer reconnects to the server first, then 'open' fires)
}
// once a second, off the game loop so it also runs while paused: keep-alive, dead-peer detection, reconnecting,
// and re-sending any attack that hasn't been acknowledged. iOS freezes timers in the background, so a long gap
// since the last beat means this phone was asleep — nobody is timed out on the strength of that.
function netBeat() {
  if (!net.on) return;
  const now = performance.now(),
    slept = now - net.beatAt > 4000,
    peer = net.peer;
  net.beatAt = now;
  if (peer && !peer.destroyed && peer.disconnected && now - net.brokerAt > 3000) {
    net.brokerAt = now;
    try {
      peer.reconnect();
    } catch (e) {}
  }
  if (net.host) {
    if (peer && peer.destroyed && net.code && now - net.brokerAt > 3000) {
      net.brokerAt = now;
      hostOpen(0, net.code);
    }
    for (const c of [...net.conns]) {
      if (slept) c.seen = now;
      if (now - c.seen < (!c.pid ? 10000 : net.started ? net.cfg.quiet : 45000)) continue;
      if (c.pid && net.started) markAway(c.pid, true);
      else {
        connLost(c);
        try {
          c.close();
        } catch (e) {}
      }
    }
    for (const id of Object.keys(net.players)) {
      const p = net.players[id];
      if (!p.away || p.left) continue;
      if (slept) p.awayAt = now;
      if (now - p.awayAt > net.cfg.grace) playerLeft(id);
    }
  } else if (!net.code) {
    if (now - net.joinAt > 15000) netFail("Couldn't reach that game — check the code and your signal");
    return;
  } else {
    const c = net.conns[0];
    if (slept) net.hostSeen = Math.max(net.hostSeen, now - 4000);
    if (net.link === 'ok' && (!c || !c.open || now - net.hostSeen > (net.started ? net.cfg.quiet : 45000)))
      linkLost();
    if (!net.on) return;
    if (net.link === 'lost') {
      if (!net.started && now - net.lostAt > 60000) {
        netFail('Lost connection to the host — join again');
        return;
      }
      if (now - net.lostAt > 300000) {
        net.link = 'gone';
        toast('No way back to the war — carry on alone');
      } else if (now - net.rejoinAt > 3000) {
        net.rejoinAt = now;
        rejoin();
      }
    }
  }
  if (net.started) {
    sendStatus();
    for (const a of [...net.pending]) {
      const tp = net.players[a.msg.to];
      if (!tp || tp.left || a.tries > 20) {
        // never arrived: give the gold back
        net.pending = net.pending.filter(x => x !== a);
        if (state === 'play' || state === 'paused') gold += a.cost;
        if (a.cost) toast(`${tp ? tp.name : 'They'} never got your ${a.name} — ◆${a.cost} back`);
      } else if (!tp.alive) net.pending = net.pending.filter(x => x !== a);
      else if (now - a.at > 2500) {
        a.at = now;
        a.tries++;
        net.perf.resent++;
        netSend(a.msg);
      }
    }
    refreshTabs();
  } else netSend({ t: 'ping' });
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && net.on) netBeat(); // straight back to work when the phone wakes
});
function sendStatus() {
  netSend({
    t: 'status',
    gens: net.alive ? gens.length : 0,
    gold,
    hp: Math.round(gens.reduce((a, gn) => a + Math.max(0, gn.hp), 0)),
    time: Math.floor(game.t),
    w: net.view === 'me' ? '' : net.view, // whose bunker this phone is looking at
    z: net.alive && state === 'paused' ? 1 : 0,
    dead: net.alive ? 0 : 1,
  });
}
function playerLeft(id) {
  const p = net.players[id];
  if (!p || p.left) return;
  if (net.host) {
    for (const c of net.conns.filter(x => x.pid === id)) {
      c.pid = null;
      setTimeout(() => {
        try {
          c.close();
        } catch (e) {}
      }, 800);
    }
    net.conns = net.conns.filter(c => c.pid !== null);
  }
  if (!net.started) {
    delete net.players[id];
    for (const [k, v] of net.keys) if (v === id) net.keys.delete(k);
    if (net.host) netSend({ t: 'lobby', players: rosterOut(), full: true });
    warLobby();
    return;
  }
  p.alive = false;
  p.left = true;
  p.away = false;
  toast(`${p.name} left the war`);
  checkWinner();
  warLobby();
  refreshTabs();
  if (net.host) netSend({ t: 'left', id });
}
function applyRoster(players, full) {
  if (!players || typeof players !== 'object') return;
  if (full)
    for (const id of Object.keys(net.players))
      if (id !== net.myId && !Object.prototype.hasOwnProperty.call(players, id)) delete net.players[id];
  for (const id of Object.keys(players)) {
    if (!validId(id)) continue;
    const q = players[id] || {};
    if (id === net.myId) {
      if (!hasPlayer(id)) net.players[id] = { name: cleanName(q.name), alive: true };
      continue;
    }
    net.players[id] = Object.assign(net.players[id] || {}, {
      name: cleanName(q.name),
      alive: q.alive !== false,
      away: !!q.away,
      left: !!q.left,
    });
  }
}
const asBytes = b =>
  b instanceof ArrayBuffer
    ? new Uint8Array(b)
    : ArrayBuffer.isView(b)
      ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
      : null;
// a per-sender allowance: `cap` in hand at most, refilled at `perSec`. False = over the limit, drop it.
function netAllow(p, key, cap, perSec, now) {
  const b = p[key] || (p[key] = { n: cap, at: now });
  b.n = Math.min(cap, b.n + ((now - b.at) / 1000) * perSec);
  b.at = now;
  if (b.n < 1) return false;
  b.n--;
  return true;
}
// A mine is free, so the sender's word can't be taken for it: each rival has only as many as there are saps on the map.
// `seen` holds the attack numbers already let through for one target, so a re-send isn't counted twice.
const MINES_EACH = 2;
function mineAllow(p, key, to, n) {
  const all = p[key] || (p[key] = {}),
    id = String(to).slice(0, 64),
    seen = all[id] || (all[id] = []);
  if (seen.includes(n)) return true;
  if (!n || seen.length >= MINES_EACH) return false;
  seen.push(n);
  return true;
}
// remember the last 64 attack tags from a sender (to ignore repeats) without growing for ever
function atkMark(p, tag) {
  if (!p.atkSeen) p.atkSeen = new Set();
  p.atkSeen.add(tag);
  if (p.atkSeen.size > 64) p.atkSeen.delete(p.atkSeen.values().next().value);
}
// snapshots: 12 a second per sender at most (they send 6), with room for 2 s worth arriving at once after a stall
const SNAP_BURST = 24,
  INBOX_EACH = 3,
  INBOX_ALL = 8,
  INBOX_GAP = 2000; // ms between queued attacks landing
function onNet(m, conn) {
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
  const t0 = performance.now();
  try {
    onNetMsg(m, conn);
  } finally {
    const dt = performance.now() - t0;
    net.perf.rxMax = Math.max(net.perf.rxMax, dt);
    if (m.t === 'snap') {
      net.perf.rxSnapMax = Math.max(net.perf.rxSnapMax, dt);
      net.perf.rxSnapMs += dt;
      net.perf.rxSnaps++;
    }
  }
}
function onNetMsg(m, conn) {
  const now = performance.now();
  if (net.host) {
    if (conn) {
      if (m.t === 'hello') return hostHello(m, conn);
      if (!conn.pid || !net.conns.includes(conn)) return; // not let in (yet)
      m.from = conn.pid; // a joiner can't pretend to be someone else
    }
    if (['hello', 'lobby', 'start', 'left', 'welcome', 'busy', 'away'].includes(m.t)) return; // only the host announces these
    if (!hasPlayer(m.from)) return;
    if (net.players[m.from].away) markAway(m.from, false);
    if (m.t === 'ping') return;
    if (m.t === 'bye') return playerLeft(m.from);
    if (conn) {
      // the same limits a receiver applies, enforced before anything is passed on
      const pf = net.players[m.from];
      if (m.t === 'snap' && !netAllow(pf, 'snapLim', SNAP_BURST, 12, now)) return;
      if (m.t === 'attack' && (!ATTACKS.some(a => a.id === m.kind) || !netAllow(pf, 'relayLim', 4, 1, now)))
        return;
      // nobody gets more mines passed on than there are saps to blow (aimed at the host: counted where it lands)
      if (m.t === 'attack' && m.kind === 'mine' && m.to !== net.myId && !mineAllow(pf, 'mineRelay', m.to, Number(m.n) | 0))
        return;
      // relay: replies go only to the player they're for, everything else to everyone
      if ((m.t === 'ack' || m.t === 'need') && m.to !== '*') {
        if (m.to !== net.myId) {
          if (hasPlayer(m.to)) netSend(m, conn, m.to);
          return;
        }
      } else netSend(m, conn);
    }
  } else {
    if (conn && (conn !== net.conns[0] || conn.peer !== 'sapper-war-' + net.want)) return; // joiners only listen to the host
    net.hostSeen = now;
    if (m.t === 'ping' || m.t === 'hello') return;
    if (m.t === 'welcome') {
      net.code = net.want;
      applyRoster(m.players, true);
      if (net.link === 'lost' && net.started) {
        net.wantFull = true;
        for (const a of net.pending) a.at = 0; // re-send anything unacknowledged on the next beat
        toast('Back in touch');
      }
      net.link = 'ok';
      if (!net.started && !m.started) warStatus('In the lobby — waiting for the host to start');
      if (m.started && !net.started) beginWar(Number(m.seed) | 0); // the war began while this phone was away
      warLobby();
      refreshTabs();
      return;
    }
    if (m.t === 'busy') {
      if (!net.code || !net.started)
        netFail(
          m.why === 'full'
            ? 'That game is full (4 players)'
            : m.why === 'started'
              ? 'That war has already started'
              : "Couldn't join — make sure everyone has the latest version"
        );
      else if (net.link !== 'gone') {
        net.link = 'gone';
        toast('The war went on without you');
      }
      return;
    }
    if (m.t === 'lobby') {
      applyRoster(m.players, !!m.full);
      warLobby();
      refreshTabs();
      return;
    }
    if (m.t === 'start') {
      if (net.started) return;
      applyRoster(m.players, false);
      beginWar(Number(m.seed) | 0);
      return;
    }
    if (m.t === 'left') {
      if (m.id === net.myId) {
        if (net.link !== 'gone') toast('The war went on without you');
        net.link = 'gone';
      } else if (hasPlayer(m.id)) playerLeft(m.id);
      return;
    }
    if (m.t === 'away') {
      if (m.id !== net.myId && hasPlayer(m.id)) markAway(m.id, !!m.on);
      return;
    }
    if (m.t === 'bye' && conn && m.from === conn.peer) {
      // the host went back to the menu: nobody is left to carry messages
      net.link = 'gone';
      toast('The host ended the war');
      for (const id of Object.keys(net.players))
        if (id !== net.myId) Object.assign(net.players[id], { alive: false, left: true, away: false });
      refreshTabs();
      return;
    }
  }
  if (!hasPlayer(m.from) || m.from === net.myId) return;
  const p = net.players[m.from];
  switch (m.t) {
    case 'bye':
      playerLeft(m.from);
      break;
    case 'status':
      Object.assign(p, {
        gens: Number(m.gens) | 0,
        gold: Number(m.gold) | 0,
        hp: Number(m.hp) | 0,
        t: Number(m.time) | 0,
        w: validId(m.w) ? m.w : '',
        z: !!m.z,
      });
      if (m.dead && p.alive) fallen(p); // (in case their 'dead' message was lost with a connection)
      refreshTabs();
      break;
    case 'need':
      if (m.to === net.myId || m.to === '*') net.wantFull = true;
      break;
    case 'snap': {
      if (!net.host && !netAllow(p, 'snapLim', SNAP_BURST, 12, now)) break; // senders manage 6 a second; more is a flood
      const n = Number(m.n) | 0,
        ent = cleanEnt(m.ent),
        bytes = asBytes(m.rle);
      if (!ent || !bytes || bytes.length > 2 * W * H + 8 * H) break;
      const inOrder = m.full ? true : !!p.grid && n === p.sn + 1;
      if (inOrder && applyBands(p, bytes)) p.sn = n;
      else if (now - (p.needAt || -1e9) > 3000) {
        // missed one (or it was dropped on a slow link): rows may be stale until a whole bunker arrives
        p.needAt = now;
        p.sn = -1;
        net.perf.needs++;
        netSend({ t: 'need', to: m.from }, null, net.host ? m.from : undefined);
      }
      p.view = viewFromEnt(ent, p.view, now);
      p.snap = { rows: H, at: now, n };
      break;
    }
    case 'ack':
      if (m.to === net.myId) {
        const n = Number(m.n) | 0;
        net.pending = net.pending.filter(a => !(a.msg.n === n && a.msg.to === m.from));
      }
      break;
    case 'attack': {
      const a = ATTACKS.find(x => x.id === m.kind),
        n = Number(m.n) | 0;
      if (!a) break;
      if (!p.atkSeen) p.atkSeen = new Set();
      const tag = (m.to === net.myId ? '' : String(m.to).slice(0, 64) + ':') + n;
      if (m.to !== net.myId) {
        // someone else's fight: just a notice, and no more of those than a real gun could fire
        if (p.atkSeen.has(tag) || !hasPlayer(m.to) || !netAllow(p, 'noteLim', 3, 0.5, now)) break;
        atkMark(p, tag);
        if (state === 'play') toast(`${p.name} sent ${a.name} at ${net.players[m.to].name}`);
        break;
      }
      const ack = () => netSend({ t: 'ack', to: m.from, n }, null, net.host ? m.from : undefined);
      if (n && p.atkSeen.has(tag)) {
        ack(); // a re-send of one that already landed: say so again, don't fire it twice
        break;
      }
      // the sender's guns reload every 2.5 s; allow a few to arrive bunched up after a network stall, but no more
      if (!netAllow(p, 'atkLim', 3, 0.5, now)) break;
      const live = net.alive && (state === 'play' || state === 'paused');
      // only so many can wait for a paused player. One that doesn't fit isn't acknowledged, so its sender is refunded.
      if (
        live &&
        (net.inbox.length >= INBOX_ALL || net.inbox.filter(q => q.id === m.from).length >= INBOX_EACH)
      )
        break;
      // a mine beyond the saps this sender could have blown: dropped, never acknowledged
      if (a.id === 'mine' && !mineAllow(p, 'mineGot', net.myId, n)) break;
      if (n) atkMark(p, tag);
      ack();
      if (live) {
        net.inbox.push({
          id: m.from,
          kind: a.id,
          from: p.name,
          lv: Math.max(0, Math.min(3, Number(m.lv) | 0)),
        });
        drainInbox();
      }
      break;
    }
    case 'dead':
      if (p.alive) fallen(p);
      break;
  }
}
function fallen(p) {
  p.alive = false;
  p.gens = 0;
  toast(`${p.name}'s line has fallen!`);
  refreshTabs();
  checkWinner();
}
// attacks that arrive while you're paused or in a menu wait here and land when play resumes — the first at once,
// the rest one every couple of seconds, so a queue can't all go off in the same instant
function drainInbox() {
  const now = performance.now();
  if (state !== 'play' || !net.inbox.length || now - net.inboxAt < INBOX_GAP) return;
  net.inboxAt = now;
  const a = net.inbox.shift();
  incomingAttack(a.kind, a.from, a.lv);
}
function netStartWar() {
  if (!net.host || net.started) return;
  const seed = (Math.random() * 1e9) | 0;
  net.started = true;
  netSend({ t: 'start', seed, players: rosterOut() });
  beginWar(seed);
}
function beginWar(seed) {
  net.started = true;
  net.seed = seed;
  net.alive = true;
  net.last = null;
  net.wantFull = true;
  net.snapTick = -1e9;
  net.pending = [];
  net.inbox = [];
  for (const id of Object.keys(net.players)) net.players[id].mineGot = net.players[id].mineRelay = null;
  net.order = [net.myId, ...Object.keys(net.players).filter(id => id !== net.myId)];
  show('warScr', false);
  startGame({ war: true, seed });
  show('warTabs', true);
  document.body.classList.add('war');
  buildAtkTray();
  setView('me');
  banner('PROTECT YOUR GENERATORS', 'LAST GENERATOR STANDING WINS');
  schedule(3.5, () => banner('TRENCH WAR', 'SWIPE LEFT & RIGHT TO VISIT YOUR RIVALS'));
}
// ---- pages: your bunker plus one page per rival
function setView(id) {
  net.view = id;
  const mine = id === 'me';
  show('tray', mine && state === 'play');
  show('mini', mine && state === 'play');
  show('atkTray', !mine && net.alive && state === 'play');
  document.body.classList.toggle('rival', !mine);
  if (!mine) {
    const p = net.players[id],
      vg = p && p.view ? p.view.gens : [];
    const gx = vg.length ? vg.reduce((a, gn) => a + gn.x + gn.w / 2, 0) / vg.length : W / 2,
      gy = vg.length ? vg[0].y : 60;
    net.rv.x = Math.max(0, Math.min(W - VIEWW, gx - VIEWW / 2));
    net.rv.y = gy - 54; // the bunker starts clear of the rival tabs
    net.rv.vy = 0;
  }
  resize();
  refreshTabs();
  if (net.started) sendStatus(); // tells the bunker you're now watching to send its picture more often
}
function pageStep(dir) {
  const pages = ['me', ...net.order.filter(id => id !== net.myId)];
  let i = pages.indexOf(net.view);
  i = (i + dir + pages.length) % pages.length;
  if (state === 'spectate' && pages[i] === 'me') i = (i + dir + pages.length) % pages.length;
  setView(pages[i]);
}
function refreshTabs() {
  if (!net.on || !net.started) return;
  const pages = ['me', ...net.order.filter(id => id !== net.myId)];
  // update the tab buttons in place: rebuilding them a few times a second ate taps that landed mid-rebuild
  const tabs = $('warTabs');
  for (const b of [...tabs.children]) if (!pages.includes(b.dataset.page)) b.remove();
  for (const id of pages) {
    const p = id === 'me' ? null : net.players[id];
    if (id !== 'me' && !p) continue;
    const name = id === 'me' ? 'YOU' : cleanName(p.name),
      dead = id === 'me' ? !net.alive : !p.alive;
    const info =
      id === 'me'
        ? net.link === 'lost'
          ? 'NO SIGNAL'
          : `${gens.length}⚙`
        : dead
          ? '☠'
          : p.away
            ? 'NO SIGNAL'
            : p.z
              ? 'PAUSED'
              : `${p.gens ?? '?'}⚙ ◆${p.gold ?? '?'}`;
    let b = [...tabs.children].find(x => x.dataset.page === id);
    if (!b) {
      b = document.createElement('button');
      b.dataset.page = id;
      b.append(document.createElement('span'), document.createElement('br'), document.createElement('span'));
      tabs.append(b);
    }
    const cls = (net.view === id ? 'on ' : '') + (dead ? 'dead' : info === 'NO SIGNAL' ? 'away' : info === 'PAUSED' ? 'held' : '');
    if (b.className !== cls) b.className = cls;
    if (b.children[0].textContent !== name) b.children[0].textContent = name;
    if (b.children[2].textContent !== info) b.children[2].textContent = info;
  }
  const lost = net.link === 'lost';
  if ($('netNote').hidden === lost) show('netNote', lost);
  const rb = $('rivalBar'),
    rp = net.view !== 'me' && net.players[net.view];
  if (rb && rp) {
    const st = !rp.alive ? 'FALLEN' : rp.away ? 'NO SIGNAL' : rp.z ? 'PAUSED' : '';
    const txt = `${cleanName(rp.name)}'S BUNKER · ${rp.gens ?? '?'} GEN · ◆${rp.gold ?? '?'}${st ? ' · ' + st : ''}`;
    if (rb.textContent !== txt) rb.textContent = txt;
    rb.classList.toggle('away', st === 'NO SIGNAL');
    rb.classList.toggle('dead', st === 'FALLEN');
  }
  // a rival's page before their first snapshot lands: a plate over the dark, not text drawn on the canvas
  const vp = net.view !== 'me' && net.players[net.view],
    waiting = net.view !== 'me' && state !== 'over' && (!vp || !vp.grid || !vp.view),
    rw = $('rivalWait');
  if (waiting) {
    const txt = vp ? cleanName(vp.name) : 'RIVAL';
    if (rw.dataset.n !== txt) {
      rw.dataset.n = txt;
      rw.querySelector('b').textContent = `${txt}'S BUNKER`;
    }
  }
  if (rw.hidden === waiting) show('rivalWait', waiting);
}
function buildAtkTray() {
  $('atkTray').innerHTML =
    '<div id="rivalBar"></div>' +
    ATTACKS.filter(a => !a.hidden).map(a => `<div class="item" data-atk="${a.id}">${icon(a.id)}<b>${{ driller: 'DRILLER' }[a.id] || a.name}</b><i class="cost">◆${a.cost}</i></div>`).join('');
}
function sendAttack(kind) {
  const a = ATTACKS.find(x => x.id === kind),
    target = net.view,
    tp = net.players[target];
  if (!tp || !tp.alive || state !== 'play') return;
  if (tp.away || net.link !== 'ok') {
    toast(tp.away ? `${tp.name} has no signal — hold your fire` : 'No signal — reconnecting…');
    sfx.deny();
    return;
  }
  if (gold < a.cost) {
    toast('Not enough gold');
    sfx.deny();
    return;
  }
  if ((sendAttack.cool || 0) > performance.now()) {
    toast('Guns reloading…');
    return;
  }
  gold -= a.cost;
  sendAttack.cool = performance.now() + 2500;
  // numbered so the target can acknowledge it and ignore repeats; re-sent by netBeat() until it's acknowledged
  const msg = { t: 'attack', to: target, kind, lv: up.atk, n: ++net.atkN };
  net.pending.push({ msg, at: performance.now(), tries: 0, cost: a.cost, name: a.name });
  netSend(msg);
  game.sent = (game.sent || 0) + 1;
  sfx.boom(6, 0.5);
  haptic('heavy');
  toast(`${a.name} away — watch ${tp.name}'s bunker`);
}
// you have blown an enemy sap: a mine goes off under every rival still standing. Free, and acknowledged like any attack.
function sapMines() {
  if (!net.on || !net.started) return 0;
  let n = 0;
  for (const id of Object.keys(net.players)) {
    const tp = net.players[id];
    if (id === net.myId || !tp || !tp.alive) continue;
    const msg = { t: 'attack', to: id, kind: 'mine', lv: up.atk, n: ++net.atkN };
    net.pending.push({ msg, at: performance.now(), tries: 0, cost: 0, name: 'MINE' });
    netSend(msg);
    n++;
  }
  game.sent = (game.sent || 0) + n;
  return n;
}
function incomingAttack(kind, from, lv = 0) {
  const a = ATTACKS.find(x => x.id === kind);
  if (!a) return;
  banner(`${from} SENT ${a.label}`, lv ? `INCOMING — WAR FOOTING LEVEL ${lv}!` : 'INCOMING!');
  haptic('heavy');
  game.hitsTaken = (game.hitsTaken || 0) + 1;
  const big = sh2 => {
    sh2.r += lv * 1.5;
    sh2.pen += lv * 2;
  }; // War Footing: each level makes every shell hit harder
  if (kind === 'barrage')
    for (let k = 0; k < 9 + lv * 4; k++)
      schedule(2 + rand() * 5, () => big(spawnShell(rand() < 0.3 ? 'howitzer' : 'light', pickX())));
  if (kind === 'heavy')
    for (let k = 0; k < 4 + lv; k++) schedule(2.5 + k * 1.4, () => big(spawnShell('heavy', pickX())));
  if (kind === 'mine')
    schedule(4, () => {
      const gn = gens[(rand() * gens.length) | 0];
      if (!gn) return;
      const left = rand() < 0.5;
      explode(left ? gn.x - 7 : gn.x + gn.w + 7, gn.y + gn.h - 2, 13 + lv * 1.5, { fire: 0.5 });
      toast('A mine went up under your line!');
    });
  if (kind === 'gas')
    for (let k = 0; k < 6 + lv * 2; k++)
      schedule(2 + rand() * 4, () => {
        const s = spawnShell('gas', pickX());
        s.pen = 0;
        s.gas = 70 + lv * 25;
      });
  if (kind === 'raid') {
    game.raids++;
    for (let k = 0; k < 6 + lv * 3; k++) schedule(1 + k * 1.2, () => spawnSoldier(rand() < 0.5 ? -1 : 1));
  }
  if (kind === 'tunnel')
    for (let k = 0; k < 2 + lv; k++) schedule(1 + k * 4, () => spawnTunneller(rand() < 0.5 ? -1 : 1));
  if (kind === 'driller')
    schedule(2.5, () => {
      const gn = gens[(rand() * gens.length) | 0];
      if (!gn) return;
      const sh2 = spawnShell('light', Math.max(2, Math.min(W - 3, gn.x + gn.w / 2 + (rand() - 0.5) * 24))); // lands somewhere near a generator, not dead on
      sh2.kind = 'driller';
      sh2.vx = 0;
      sh2.r = 13 + lv * 1.5;
      sh2.digTo = gn.y + gn.h / 2 + (rand() - 0.5) * 12; // and stops somewhere around its depth
    });
  if (kind === 'meteor')
    schedule(2.5, () => {
      const m2 = spawnShell('meteor', pickX());
      m2.r += lv * 5;
      m2.pen += lv * 3;
    });
}
function checkWinner() {
  if (!net.started) return;
  const alive = [
    ...(net.alive ? [net.myId] : []),
    ...Object.keys(net.players).filter(id => id !== net.myId && net.players[id].alive),
  ];
  if (alive.length === 1 && !checkWinner.done) {
    checkWinner.done = true;
    const w = alive[0] === net.myId ? 'YOU' : net.players[alive[0]].name;
    banner(
      w === 'YOU' ? 'YOU WIN THE WAR' : `${w} WINS THE WAR`,
      w === 'YOU' ? 'LAST GENERATOR STANDING' : 'BETTER LUCK NEXT TIME'
    );
    if (w === 'YOU') {
      haptic('heavy');
      sfx.coin();
    }
  }
}
// ---- snapshots of your bunker for the others to watch.
// Cells: only the rows that changed since the last snapshot, as bands of [first row, rows, byte length, RLE bytes];
// a "full" snapshot is one band of every row. Entities ride along as small number tuples.
// Sent 6 times a second while a rival has your page open, once a second otherwise.
function rleEncode(a) {
  const out = [];
  let i = 0;
  while (i < a.length) {
    const v = a[i];
    let n = 1;
    while (i + n < a.length && a[i + n] === v && n < 255) n++;
    out.push(v, n);
    i += n;
  }
  return new Uint8Array(out);
}
function rleDecode(r, len) {
  const a = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i + 1 < r.length; i += 2) {
    a.fill(r[i], p, Math.min(len, p + r[i + 1]));
    p += r[i + 1];
  }
  return a;
}
const PROPCODE = 200;
const LADCODE = 201,
  RUNGCODE = 202,
  ROOMKINDS = ['miners', 'hospital', 'mine', 'magazine', 'listen'],
  SHELLKINDS = ['light', 'howitzer', 'heavy', 'meteor', 'giant', 'buster', 'driller'];
const netWatched = () => {
  for (const id in net.players) {
    const p = net.players[id];
    if (id !== net.myId && p.w === net.myId && !p.left && !p.away) return true;
  }
  return false;
};
function netTick() {
  if (!net.on || !net.started) return;
  if (net.inbox.length) drainInbox();
  if (!net.alive) return;
  const every = netWatched() ? 10 : 60;
  if (tick - net.snapTick < every && tick >= net.snapTick) return;
  net.snapTick = tick;
  const t0 = performance.now();
  sendSnap();
  const dt = performance.now() - t0,
    pf = net.perf;
  pf.snapMs += dt;
  pf.snapMax = Math.max(pf.snapMax, dt);
}
function sendSnap() {
  const links = net.conns.filter(c => c.open && (!net.host || c.pid));
  if (!links.length || links.every(connBusy)) return; // nobody can take it right now: keep the changes for next time
  const now = performance.now(),
    full = !net.last || (net.wantFull && now - net.fullAt > 3000) || now - net.fullAt > 30000;
  if (!net.last) net.last = new Uint8Array(W * H);
  const last = net.last,
    dirty = sendSnap.dirty || (sendSnap.dirty = new Uint8Array(H));
  for (let y = 0, i = 0; y < H; y++) {
    let d = full ? 1 : 0;
    for (const end = i + W; i < end; i++) {
      const t = g[i];
      const c =
        t !== E
          ? t
          : secret[i]
            ? SOIL
            : prop[i]
              ? PROPCODE
              : ladder[i] === 1
                ? LADCODE
                : ladder[i] === 2
                  ? RUNGCODE
                  : E;
      if (last[i] !== c) {
        last[i] = c;
        d = 1;
      }
    }
    dirty[y] = d;
  }
  const parts = [];
  let size = 0;
  for (let y = 0; y < H;) {
    if (!dirty[y]) {
      y++;
      continue;
    }
    let n = 1;
    while (y + n < H && dirty[y + n]) n++;
    const r = rleEncode(last.subarray(y * W, (y + n) * W));
    parts.push([y, n, r]);
    size += 8 + r.length;
    y += n;
  }
  const bytes = new Uint8Array(size),
    dv = new DataView(bytes.buffer);
  let o = 0;
  for (const [y, n, r] of parts) {
    dv.setUint16(o, y, true);
    dv.setUint16(o + 2, n, true);
    dv.setUint32(o + 4, r.length, true);
    bytes.set(r, o + 8);
    o += 8 + r.length;
  }
  const nid = e => e.nid || (e.nid = net.eid = (net.eid % 30000) + 1); // lets a watcher follow one thing between snapshots
  const ent = {
    gens: gens.map(gn => [gn.x, gn.y, gn.w, gn.h, Math.round(gn.hp), gn.max, gn.oc ? 1 : 0]),
    rooms: rooms.map(r => [ROOMKINDS.indexOf(r.kind), r.x, r.y, r.w, r.h, r.bay ? 1 : 0]),
    diggers: diggers.map(d => [d.x, d.y, d.dir, d.digging ? 1 : 0, d.down ? 1 : 0, nid(d)]),
    medics: medics.map(m => [m.x, m.y, m.dir, m.carrying ? 1 : 0, nid(m)]),
    soldiers: soldiers
      .filter(s2 => !s2.tun || s2.revealed)
      .map(s2 => [Math.floor(s2.x), s2.y, s2.dir, s2.tun ? 1 : 0, nid(s2)]),
    shells: shells.map(s2 => [Math.round(s2.x), Math.round(s2.y), SHELLKINDS.indexOf(s2.kind), nid(s2)]),
    flashes: flashes.map(f => [Math.round(f.x), Math.round(f.y), Math.round(f.r), f.life, f.max]),
    pumps: pumps.map(q => [q.x, q.y]),
    mgs: mgs.map(m => [m.x, m.y, Math.round(m.ang * 100)]),
    drills: drills.map(d => [d.x, d.y, d.rem]),
    doors: doors.map(d => [d.x, d.y, d.w, d.open ? 1 : 0]),
  };
  if (full) {
    net.fullAt = now;
    net.wantFull = false;
    net.perf.fulls++;
  }
  net.perf.snaps++;
  net.perf.bytes += size;
  netSend({ t: 'snap', n: ++net.seq, full: full ? 1 : 0, rle: bytes.buffer, ent });
}
// a received snapshot's cell bands -> the rival's grid, already split into the layers the renderer reads.
// Checked completely before anything is written; false means it was malformed.
function applyBands(p, bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    bands = [];
  let next = 0; // bands must run top to bottom without overlapping, so one snapshot can never decode more than the map
  for (let o = 0; o < bytes.length;) {
    if (o + 8 > bytes.length) return false;
    const y = dv.getUint16(o, true),
      n = dv.getUint16(o + 2, true),
      len = dv.getUint32(o + 4, true);
    if (n < 1 || y < next || y + n > H || len > 2 * W * n || o + 8 + len > bytes.length) return false;
    next = y + n;
    bands.push([y, n, o + 8, len]);
    o += 8 + len;
  }
  if (!p.grid) {
    p.grid = new Uint8Array(W * H);
    p.g = new Uint8Array(W * H);
    p.prop = new Uint8Array(W * H);
    p.ladder = new Uint8Array(W * H);
  }
  for (const [y, n, at, len] of bands) {
    const cells = rleDecode(bytes.subarray(at, at + len), W * n),
      base = y * W;
    p.grid.set(cells, base);
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k],
        i = base + k;
      if (c === PROPCODE) {
        p.g[i] = E;
        p.prop[i] = 1;
        p.ladder[i] = 0;
      } else if (c === LADCODE || c === RUNGCODE) {
        p.g[i] = E;
        p.prop[i] = 0;
        p.ladder[i] = c === LADCODE ? 1 : 2;
      } else {
        p.g[i] = c < NT ? c : SOIL;
        p.prop[i] = 0;
        p.ladder[i] = 0;
      }
    }
  }
  return true;
}
// turn a received entity list into the same kinds of objects the renderer draws for your own bunker.
// Anything that moves remembers where it was being drawn (sx, sy) and where it is now (tx, ty); smoothView() slides it across.
function viewFromEnt(e, old, now = performance.now()) {
  const v = {
    at: now,
    gap: old ? Math.max(120, Math.min(1100, now - old.at)) : 170,
    drawn: now,
    gens: e.gens.map(a => ({
      x: a[0],
      y: a[1],
      w: a[2] || GEN_W,
      h: a[3] || GEN_H,
      hp: a[4],
      max: a[5],
      oc: a[6] ? 1 : 0,
      cool: 0,
      hit: 0,
    })),
    rooms: e.rooms
      .filter(a => ROOMKINDS[a[0]])
      .map(a => ({ kind: ROOMKINDS[a[0]], x: a[1], y: a[2], w: a[3], h: a[4], bay: !!a[5] })),
    diggers: e.diggers.map(a => ({
      x: a[0],
      y: a[1],
      fx: a[0],
      fy: a[1],
      dir: a[2] >= 0 ? 1 : -1,
      digging: !!a[3],
      down: !!a[4],
      id: a[5],
      path: a[3] ? [] : [0],
      anim: 0,
    })),
    medics: e.medics.map(a => ({
      x: a[0],
      y: a[1],
      fx: a[0],
      fy: a[1],
      dir: a[2] >= 0 ? 1 : -1,
      carrying: !!a[3],
      id: a[4],
      path: [0],
      body: null,
      anim: 0,
    })),
    soldiers: e.soldiers.map(a => ({
      x: a[0] + 0.5,
      y: a[1],
      dir: a[2] >= 0 ? 1 : -1,
      tun: !!a[3],
      id: a[4],
      revealed: true,
      anim: 0,
      atk: 0,
      fuse: 0,
    })),
    shells: e.shells.map(a => ({ x: a[0], y: a[1], kind: SHELLKINDS[a[2]] || 'light', id: a[3] })),
    flashes: e.flashes.map(a => ({
      x: a[0],
      y: a[1],
      r: a[2],
      life: Math.max(1, a[3]),
      life0: Math.max(1, a[3]),
      max: Math.max(1, a[4]),
    })),
    pumps: e.pumps.map(a => ({ x: a[0], y: a[1], spin: 0 })),
    mgs: e.mgs.map(a => ({ x: a[0], y: a[1], ang: a[2] / 100, flash: 0, cool: 0 })),
    drills: e.drills.map(a => ({ x: a[0], y: a[1], rem: a[2], spin: 0 })),
    doors: e.doors.map(a => ({ x: a[0], y: a[1], w: a[2], open: !!a[3] })),
  };
  const was = (list, far) => {
    const m = new Map();
    if (old) for (const o of old[list]) if (o.id) m.set(o.id, o);
    return (o, x, y) => {
      const q = o.id ? m.get(o.id) : null;
      return q && Math.abs(q[x] - o[x]) <= far && Math.abs(q[y] - o[y]) <= far ? q : null; // too far = a different thing reusing the id, or a teleport: don't slide
    };
  };
  for (const list of ['diggers', 'medics']) {
    const find = was(list, 14);
    for (const d of v[list]) {
      const q = find(d, 'x', 'y');
      d.tx = d.x;
      d.ty = d.y;
      d.sx = d.fx = q ? q.fx : d.x;
      d.sy = d.fy = q ? q.fy : d.y;
      if (q) d.anim = q.anim;
    }
  }
  for (const s2 of v.soldiers) {
    s2.tx = s2.x;
    s2.ty = s2.y;
    const q = old && s2.id ? old.soldiers.find(o => o.id === s2.id) : null;
    if (q && Math.abs(q.x - s2.tx) <= 14 && Math.abs(q.y - s2.ty) <= 14) {
      s2.sx = s2.x = q.x;
      s2.sy = s2.y = q.y;
      s2.anim = q.anim;
    } else {
      s2.sx = s2.tx;
      s2.sy = s2.ty;
    }
  }
  // shells fall too fast to slide between positions a snapshot apart: carry on along their path instead
  for (const s2 of v.shells) {
    s2.tx = s2.x;
    s2.ty = s2.y;
    const q = old && s2.id ? old.shells.find(o => o.id === s2.id) : null,
      dt = old ? now - old.at : 0;
    if (q && dt > 30 && dt < 2500) {
      s2.vx = Math.max(-0.2, Math.min(0.2, (s2.tx - q.tx) / dt));
      s2.vy = Math.max(0, Math.min(0.5, (s2.ty - q.ty) / dt));
    } else {
      s2.vx = 0;
      s2.vy = 0.066; // cells per millisecond: a shell's opening speed
    }
  }
  if (old)
    v.rooms.forEach((r, k) => {
      if (old.rooms[k] && old.rooms[k].kind === r.kind) r.people = old.rooms[k].people;
    });
  return v;
}
// move a rival's entities to where they should be drawn right now
function smoothView(v, now) {
  const k = Math.max(0, Math.min(1, (now - v.at) / v.gap)),
    since = Math.min(now - v.at, v.gap * 1.5),
    step = Math.min(6, (now - v.drawn) / 16.7);
  v.drawn = now;
  for (const list of [v.diggers, v.medics])
    for (const d of list) {
      d.fx = d.sx + (d.tx - d.sx) * k;
      d.fy = d.sy + (d.ty - d.sy) * k;
      d.anim += 0.2 * step;
    }
  for (const s2 of v.soldiers) {
    s2.x = s2.sx + (s2.tx - s2.sx) * k;
    s2.y = s2.sy + (s2.ty - s2.sy) * k;
    s2.anim += 0.2 * step;
  }
  for (const s2 of v.shells) {
    s2.x = s2.tx + s2.vx * since;
    s2.y = s2.ty + s2.vy * since;
  }
  for (const f of v.flashes) f.life = Math.max(0.01, f.life0 - (now - v.at) * 0.06); // flashes fade at one step a tick
}
// ---- drawing a rival's bunker from their snapshot (whole map width, scroll up and down)
const stash = {
  g: new Uint8Array(W * H),
  prop: new Uint8Array(W * H),
  ladder: new Uint8Array(W * H),
  secret: new Uint8Array(W * H),
  mark: new Uint8Array(W * H),
};
function renderRival() {
  const p = net.players[net.view];
  if (!p || !p.grid || !p.view) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, cv.width, cv.height);
    return; // the "waiting" plate is DOM (#rivalWait, refreshTabs)
  }
  // borrow the world: park your own cells and entities, load theirs, draw, then put everything back
  stash.g.set(g);
  stash.prop.set(prop);
  stash.ladder.set(ladder);
  stash.secret.set(secret);
  stash.mark.set(mark);
  g.set(p.g); // (already split into layers when the snapshot arrived)
  prop.set(p.prop);
  ladder.set(p.ladder);
  secret.fill(0);
  mark.fill(0);
  const v = p.view;
  smoothView(v, performance.now());
  const sv = {
    gens,
    rooms,
    diggers,
    medics,
    soldiers,
    shells,
    flashes,
    particles,
    popups,
    tracers,
    pumps,
    mgs,
    drills,
    doors,
    sites,
    roomPending,
    digAt,
    drawAt,
    capThis,
    cx: cam.x,
    cy: cam.y,
    cz: cam.zoom,
    scale,
  };
  gens = v.gens;
  rooms = v.rooms;
  diggers = v.diggers;
  medics = v.medics;
  soldiers = v.soldiers;
  shells = v.shells;
  flashes = v.flashes;
  pumps = v.pumps;
  mgs = v.mgs;
  drills = v.drills;
  doors = v.doors;
  particles = [];
  popups = [];
  tracers = [];
  sites = [];
  roomPending = null;
  digAt = null;
  drawAt = null;
  capThis = true;
  const rv = net.rv;
  rv.y += rv.vy;
  rv.vy *= 0.92;
  cam.zoom = 1;
  scale = cv.width / VIEWW;
  cam.x = rv.x;
  cam.y = rv.y;
  clampCam();
  rv.y = cam.y;
  try {
    renderWorld();
  } finally {
    g.set(stash.g);
    prop.set(stash.prop);
    ladder.set(stash.ladder);
    secret.set(stash.secret);
    mark.set(stash.mark);
    ({
      gens,
      rooms,
      diggers,
      medics,
      soldiers,
      shells,
      flashes,
      particles,
      popups,
      tracers,
      pumps,
      mgs,
      drills,
      doors,
      sites,
      roomPending,
      digAt,
      drawAt,
      capThis,
    } = sv);
    cam.x = sv.cx;
    cam.y = sv.cy;
    cam.zoom = sv.cz;
    scale = sv.scale;
  }
  if (state === 'spectate') {
    ctx.fillStyle = '#000a';
    ctx.fillRect(0, cv.height - trayPx - 28 * dpr, cv.width, 28 * dpr);
    ctx.fillStyle = '#f0d68a';
    ctx.font = `bold ${13 * dpr}px ui-monospace,Menlo,monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `${p.name}'S BUNKER  ·  ${p.gens ?? '?'} GENERATORS  ·  ◆${p.gold ?? '?'}${p.alive ? (p.away ? '  ·  NO SIGNAL' : p.z ? '  ·  PAUSED' : '') : '  ·  FALLEN'}`,
      cv.width / 2,
      cv.height - trayPx - 9 * dpr
    );
  }
}

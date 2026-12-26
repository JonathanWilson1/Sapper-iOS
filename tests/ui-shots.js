// Screenshots of every screen and state of the interface, for looking at after a UI change.
// node ui-shots.js [tag] [width] [height] [chromium|webkit] [only,these,shots]  ->  /tmp/sapper-out/ui-redo/<tag>-NN-name.png
// Trench War states are faked locally (no PeerJS), and a notch is simulated on tall screens.
const pw = require('playwright-core');
const serve = require('./serve');
const [,, tag='a', w='390', h='844', eng='chromium', only=''] = process.argv;
(async () => {
  const web = await serve();
  const b = eng==='webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2, hasTouch: true });
  const p = await ctx.newPage();
  const errs=[]; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type()==='error') errs.push('console: '+m.text()); });
  await p.goto(web.url);
  await p.evaluate(()=>{localStorage.setItem('sapper.tut','1');localStorage.setItem('sapper.debug','1');localStorage.setItem('sapper.xp','13800');localStorage.setItem('sapper.bestScore','4210');localStorage.setItem('sapper.best','312');localStorage.setItem('sapper.name','JON')});
  await p.reload(); await p.waitForTimeout(900);
  const safe = +h > 700;
  if (safe) await p.addStyleTag({content:':root{--sat:47px;--sab:34px}'});
  require('fs').mkdirSync('/tmp/sapper-out/ui-redo', { recursive: true });
  const O=`/tmp/sapper-out/ui-redo/${tag}-`;
  const want = n => !only || only.split(',').includes(n);
  const shot = async n => { if (want(n)) { await p.waitForTimeout(700); await p.screenshot({path:O+n+'.png'}); } };
  await shot('01-menu');
  await p.click('#helpBtn'); await shot('02-manual'); await p.click('#helpBack');
  // lobby (faked players)
  await p.click('#warBtn');  await shot('03-war-entry');
  await p.evaluate(()=>{ net.code='KXRT'; net.host=true; net.myId='a'; net.players={a:{name:'JON'},b:{name:'DAVE'},c:{name:'STEVIE'}}; warStatus('Waiting for players — share the code'); warLobby(); });
  await shot('04-war-lobby');
  await p.evaluate(()=>{ Object.assign(net, netFresh()); show('warScr',false); show('menu',true); });
  // play
  await p.click('#startBtn'); await p.waitForTimeout(400);
  await p.evaluate(()=>{ for (const gn of gens) gn.hp=1e6, gn.max=1e6; window.__sapper.fast(400); });
  await shot('05-play-start');
  await p.evaluate(()=>{ hideNotes(); gold=64; game.events=3; game.deep=42; for (let k=0;k<5;k++) spawnShell('light', pickX()); banner('ARTILLERY INBOUND','GET UNDER COVER'); toast('Unbraced ceilings crumble. Drag a PROP from the tray into a tunnel.'); drawMode=true; if (diggers[0]) diggers[0].down=true, diggers[0].downT=9999; });
  await p.waitForTimeout(500);
  await shot('06-play-attack');
  await p.evaluate(()=>{ drawMode=false; gold=420; banner('DEPTH 100','THE RED CLAY — +◆35'); toast('A supply crate from the last war — dig it all out'); game.relics=1; });
  await shot('07-banner-good');
  await p.evaluate(()=>{ banner('PROTECT YOUR GENERATORS','LOSE THEM ALL AND THE LINE FALLS'); for (const gn of gens) gn.hp=gn.max*0.2; });
  await shot('08-banner-plain-hurt');
  await p.evaluate(()=>{ for (const gn of gens) gn.hp=gn.max; hideNotes(); gold=130; openRooms(); });
  await shot('09-rooms');
  await p.evaluate(()=>{ show('roomsScr',false); state='play'; gold=200; up.shovel=1; up.mg=1; openUpgrades(); });
  await shot('10-upgrades');
  await p.evaluate(()=>{ show('upg',false); state='play'; offerPerk(); });
  await p.waitForTimeout(900);
  await shot('11-perk');
  await p.evaluate(()=>{ takePerk(document.querySelector('#perkList button').dataset.perk); });
  await shot('12-perk-taken-banner');
  await p.evaluate(()=>{ hideNotes(); pause(); });
  await shot('13-pause');
  await p.evaluate(()=>{ openDebug(); });
  await shot('14-debug');
  await p.evaluate(()=>{ show('debugScr',false); resume(); });
  // tutorial
  await p.evaluate(()=>{ startGame({tutorial:true}); for (const gn of gens) gn.hp=1e6, gn.max=1e6; window.__sapper.fast(60); });
  await shot('15-tutorial');
  // trench war (faked)
  await p.evaluate(()=>{
    Object.assign(net, netFresh()); net.on=true; net.host=true; net.myId='a'; net.code='KXRT'; net.link='ok';
    net.players={a:{name:'JON',alive:true},b:{name:'DAVE',alive:true,gens:2,gold:180,view:null},c:{name:'STEVIE',alive:true,gens:1,gold:95,away:true},d:{name:'MAGS',alive:false}};
    try { beginWar(12345); } catch(e) { console.error('beginWar '+e.message); }
    for (const gn of gens) gn.hp=1e6, gn.max=1e6; window.__sapper.fast(200); gold=140; refreshTabs();
  });
  await shot('16-war-mine');
  await p.evaluate(()=>{ hideNotes(); try { setView('b'); } catch(e){ console.error('setView '+e.message);} gold=140; refreshTabs(); toast('BARRAGE away — watch DAVE\'s bunker'); });
  await shot('17-war-rival');
  await p.evaluate(()=>{ hideNotes(); setView('me'); net.link='lost'; refreshTabs(); incomingAttack('heavy','DAVE',2); });
  await shot('18-war-nosignal-incoming');
  await p.evaluate(()=>{ net.link='ok'; refreshTabs(); net.players.b.alive=false; net.players.c.alive=false; checkWinner.done=false; checkWinner(); });
  await shot('19-war-win');
  await p.evaluate(()=>{ netReset(); toMenu(); });
  // game over: loss with promotion
  await p.click('#startBtn'); await p.waitForTimeout(300);
  await p.evaluate(()=>{ window.__sapper.fast(600); Object.assign(game,{t:432,events:7,kills:14,mined:860,meteors:2,raids:2,barrages:3,deep:118,relics:2,bat:1}); localStorage.setItem('sapper.xp','13800'); for (const gn of [...gens]) gn.hp=-1; window.__sapper.fast(30); });
  await p.waitForTimeout(4200);
  await shot('20-over-loss');
  await p.evaluate(()=>{ document.querySelector('#over .scroll').scrollTop=9999; });
  await shot('21-over-loss-scrolled'); await p.evaluate(()=>{ document.querySelector('#over .scroll').scrollTop=0; });
  await p.evaluate(()=>toMenu());
  await p.click('#dailyBtn'); await p.waitForTimeout(300);
  await p.evaluate(()=>{ window.__sapper.fast(600); Object.assign(game,{t:1012,events:19,kills:40,mined:3260,meteors:5,raids:6,barrages:8,deep:301,relics:4,bat:3}); const bb=batteries.find(b=>!b.done); for (const b of batteries) if (b!==bb) b.done=true; blowBattery(bb); window.__sapper.fast(200); });
  await p.waitForTimeout(4500);
  await shot('22-over-victory');
  // states that are easy to miss: can't afford, attack reloading, the longest boon text
  await p.evaluate(()=>toMenu());
  await p.click('#startBtn'); await p.waitForTimeout(300);
  await p.evaluate(()=>{ for (const gn of gens) gn.hp=1e6, gn.max=1e6; window.__sapper.fast(120); hideNotes(); gold=45; openRooms(); });
  await shot('23-rooms-poor');
  await p.evaluate(()=>{ show('roomsScr',false); state='play'; gold=20; openUpgrades(); });
  await shot('24-upgrades-poor');
  await p.evaluate(()=>{ show('upg',false); state='play'; for (const k of PERKS) if (!['flak','cool','shift'].includes(k.id)) perks[k.id]=1; offerPerk(); for (const k of PERKS) if (!['flak','cool','shift'].includes(k.id)) delete perks[k.id]; });
  await p.waitForTimeout(900);
  await shot('25-perk-longest');
  await p.evaluate(()=>{ show('perkScr',false); state='play';
    Object.assign(net, netFresh()); net.on=true; net.host=true; net.myId='a'; net.code='KXRT'; net.link='ok';
    net.players={a:{name:'JON',alive:true},b:{name:'DAVE',alive:true,gens:2,gold:180,view:null},c:{name:'STEVIE',alive:true,gens:1,gold:95}};
    beginWar(12345); for (const gn of gens) gn.hp=1e6, gn.max=1e6; window.__sapper.fast(100); hideNotes(); setView('b'); gold=45; sendAttack.cool=performance.now()+2500; refreshTabs(); refreshAtkTray(); });
  await p.waitForTimeout(900);
  if (want('26-atk-reload')) await p.screenshot({path:O+'26-atk-reload.png'});
  await p.evaluate(()=>{ netReset(); toMenu(); });
  console.log('ERRORS', errs);
  await b.close(); web.close();
})().catch(e=>{console.error(e);process.exit(1)});

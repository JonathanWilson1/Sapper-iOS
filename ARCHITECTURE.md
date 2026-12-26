# How SAPPER works

A plain web page: `web/index.html` (the screens), `web/css/style.css`, and 15 scripts in `web/js/`. There's no build step and no framework.

The scripts are ordinary `<script>` tags, loaded in the order `index.html` lists them, and they **share one global scope**. So a `let gens` in `core.js` is the same variable everywhere. Anything a file does at the top level may only use things defined in itself or in an earlier file; function bodies can use anything.

| File | What it owns |
|---|---|
| `core.js` | Build id, cell materials and their property tables, the world arrays, seeded noise, colours, map generation and the starting base |
| `buildings.js` | Generators (income, the Glow, crowding, overcharge), ore value, the drill, bulkhead hatches, upgrades, rooms, construction sites, `place()` / `stampFor()` |
| `physics.js` | Ceiling support map, the cell automaton (sand, rubble, water, soil collapse, fire), falling rock bodies, `explode()` |
| `combat.js` | Shells and meteors (incl. buster and driller), raiders, enemy tunnellers, pumps and MG nests, particles |
| `miners.js` | Dig marks and zones, miners (BFS pathfinding, digging, building), medics, wounded miners |
| `director.js` | Boot Camp tutorial steps; the attack director (`EVENTS`, timing, rain) |
| `deep.js` | Buried finds (crates, duds, relics), relic boons (`PERKS`, `perks`), enemy batteries and the win, depth milestones, rank/XP |
| `render.js` | Camera and zoom, entity sprites (`drawEntities`), unlit overlays (`drawOverlays`, `wlabel`), the dig loupe, the minimap, and the canvas fallback renderer |
| `gfx.js` | The WebGL2 renderer: material shader, flood-fill light map, sky, bloom, shockwaves. Used whenever `gfx.ok` |
| `ui.js` | Synthesised sound (`sfx`), toasts, the icon set (`IC`, `icon()`), tray and HUD, all touch/mouse input |
| `gfx3d.js` | The Three.js renderer (vendored `web/three.min.js`, r159), used first when WebGL2 and Three are there. An off-axis perspective camera whose z=0 plane is exactly the 2D camera, so touch, labels and overlays line up. One quad ray-marches the cell grid as a 4.5-cell-deep slab (front face, floors, walls, back wall, props, water, fire); instanced boxes and billboards on top; HDR bloom and grade. `gfx.flat` gives the flat view for the share GIF. `?gq=1` pins quality; `gfx.info()` reports frame cost |
| `models3d.js` | What the 3D renderer draws each frame: the battlefield above ground (`buildField3D`), buildings, people, shells and effects (`draw3D`) |
| `gfx.js` | The flat WebGL2 renderer, the fallback when `gfx3d` is not ok (or `?gl2d`): material shader, flood-fill light map, sky, bloom, shockwaves. Used whenever `gfx.ok` |
| `ui.js` | Synthesised sound (`sfx`), toasts and banners, tray and HUD, all touch/mouse input |
| `flow.js` | `startGame()`, `gameOver()`, pause/resume, menu |
| `share.js` | Replay capture, the GIF encoder, the share card and Share button |
| `multiplayer.js` | Trench War: lobby, PeerJS messages, bunker snapshots, rival pages, attacks |
| `debug.js` | Debug menu (shown after visiting the page once with `?debug`), plus wiring for every menu button |
| `main.js` | The pixel title for the share card, the main loop (`frame` → `update` / `render`), update check, the `window.__sapper` test hook, start-up |

## One frame
`frame()` runs `update()` at a fixed 60 ticks a second, then `render()` once.

`update()` runs these in order:
1. `stepSim()` (cells)
2. support map
3. rock checks
4. falling bodies
5. shells
6. soldiers
7. machines
8. particles
9. generators
10. drills
11. rooms
12. medics
13. hatches
14. miners
15. network tick

In play it also processes dig marks and runs the director.

## Drawing a frame
- `#gl` (WebGL) sits under `#c` (2D). With `gfx.ok`, `renderWorld()` calls `gfx.render()` and then paints only labels, ghosts and the loupe on `#c`. Without WebGL2 (or with `?nogl`), the old per-cell canvas renderer in `render.js` draws everything on `#c`.
- `gfx.render()` each frame: draws the sprites (`drawEntities`) to an offscreen 2D canvas and uploads it; packs the visible rows of `g/sh/bgc/prop/ladder/mark/hp` into a data texture; computes the light map on the CPU (`computeLight`: seed the sources, then sweep so light floods through open space and dies in solid earth); runs the scene shader, a two-size bloom, and a post pass (shockwaves from `flashes`, grade, vignette, grain).
- Materials are drawn by the shader at 4×4 texels a cell from the cell's id. A new material needs a branch in `FS_SCENE` (it falls back to its flat `PAL` colour otherwise) and, if it glows, a seed in `computeLight`.
- Text drawn with the sprites must go through `wlabel()` so it lands on the top canvas, sharp and unlit.
- Replay (share GIF) frames are drawn with `gfx.flat = true`: plain cell colours, no grain.
- `gfx.q` drops the internal resolution a notch when frames run long.

## The interface
Everything that isn't the dug earth is plain HTML and CSS over the canvases, styled in `css/style.css` as a tunnelling company's kit: stencilled paint (`--f-st`, DIN Condensed and fallbacks), typewriter paper (`--f-ty`), riveted steel, brass plates, enamel signs. System fonts only, so nothing extra to cache.
- **Icons** are inline SVG strings in `IC` (`ui.js`); `icon(id)` returns one for a tray item, room, upgrade, boon or attack (`IC_FOR` maps ids that share a drawing).
- **HUD** (`updateHUD`): values go through `hudSet` / `hudClass`, which only touch the page when something changed. Gold rolls toward its real value. The clock plate turns red while shells, raiders or a storm are about. The chips under the minimap (`updateSide`) show depth, miners, batteries and relics.
- **Banners** (`banner()` in `director.js`) pick red, brass or plain from the title (`BANNER_BAD`, `BANNER_GOOD`). **Toasts** are the paper strip above the tray. Hide both with `hideNotes()`.
- **Sheets** (rooms, upgrades) are lists of `button.rowcard`; the relic chooser is three `button.perk` cards.
- A tap on a tray item opens a sheet under the finger, so the tray cancels the click that follows the touch; the relic chooser and game-over screen ignore taps for their first half second.
- Fonts stay at 14px or more and touch targets at 44px or more. `prefers-reduced-motion` switches the animation off.

## The world
- The grid is `W×H` = 192×440 cells, indexed `i = y*W + x`. Rows 0 to about 44 are sky.
- Per-cell arrays (all `Uint8Array(W*H)`):

  | Array | Holds |
  |---|---|
  | `g` | material id: `E SOIL SAND ROCK WATER TIMBER BAGS CONC GOLD RUBBLE FIRE HQ(generator) PUMP MG BED GRASS LAMP DRILL ROOM DOOR CRATE RELIC DUD` |
  | `hp` | dig progress or fire life |
  | `sh` | colour noise per cell |
  | `st` | "already moved this tick" stamp |
  | `bgc` | back-wall type |
  | `sup` | whether the ceiling here is supported |
  | `prop` | background timber bracing |
  | `ladder` | 1 = rail, 2 = rung |
  | `secret` | hidden enemy tunnel |
  | `mark` | dig order |
  | `zone` | area the player asked to keep dug |

- Material behaviour comes from tables indexed by material id: `SOLID`, `RES` (blast resistance), `HARD` (blast threshold), `DIGT` (dig time; 0 = not diggable), `SUPPORTS`, `PAL` (colour).
- The things that move or act are entity lists: `gens rooms diggers medics soldiers shells flashes particles pumps mgs drills doors sites`.

## Adding things
- **A material:** add an id in `core.js`, extend `NT` and every table, add a colour, and give it behaviour in `stepSim()` if it moves.
- **A room:** add it to `ROOMDEFS` (`buildings.js`), give it an interior in the room drawing in `render.js`, and put its effect in `updateRooms()`.
- **A threat:** add it to `EVENTS` (`director.js`). For Trench War, add an entry to `ATTACKS` and a branch in `incomingAttack()` (`multiplayer.js`).
- **An upgrade:** add it to `UPGRADES` and read `up.<id>` where it applies.
- **A relic boon:** add it to `PERKS` (`deep.js`) and read `perks.<id>` where it applies; one-off effects go in `takePerk()`.

## The dig-deeper loop

- **Strata** (`STRATA`, `tierAt(y)` in core.js): topsoil, red clay, blue marl, the Old Front, the Glow. `tierAt` is a smooth 0..4, never a hard line. Ore value (`ORE_TIER`), miner dig time (`DIG_TIER`) and drill pace (`DRILL_TIER`, bought back with DRILL BITS) all read it.
- **Gas** (material `GAS`, id 23, physics.js): sealed pockets from the marl down and in the old workings (`workings`, deep.js). Heavier than air, downs miners, chokes generators, burns. Pumps vent it; GAS MASKS (upgrade or boon) ignore it. Arrives from above as the `gas` event and the Trench War GAS attack.
- **Boon sets** (`SETS`, `setBonus(fam)`, deep.js): every boon has a family (`dig`, `ore`, `iron`); two of a family switch on its bonus.
- **Batteries** hear miners within `BAT_HEAR` cells and start a counter-mine clock (`b.alert`, `b.cm`); breach first or lose the gallery. The garrison sallies on breach.
- **The Big Push** (`bigPush`, director.js): every `PUSH_EVERY` seconds, warned `PUSH_WARN` seconds ahead, followed by a lull and a small payout. Solo only.
- **Trench War saps**: two batteries with `sap: true`; blowing one calls `sapMines()` (multiplayer.js), a free `mine` attack on every living rival.
- **Shell targeting** (`pickX`): shafts and galleries count only in the top 70 rows, so going deep never draws fire.
- Play-test bots: `node tests/bots/harness.js bots=idle,smart seeds=1,2,3 max=900`. Mechanics tests: `node tests/gameplay-loops.js` (in `npm run smoke`).

## Multiplayer (Trench War)
- **Connection:** PeerJS. The host's id is `sapper-war-<CODE>`; the others connect to the host, and the host relays.
- **Own game, shared seed:** each phone simulates only its own bunker, on the same seed.
- **Who's who:** a joiner sends `hello` with a secret key made for that war; the host answers `welcome`. If the connection drops, the joiner reconnects with the same key and carries on as the same player (`hostHello`, `rejoin`).
- **Heartbeat** (`netBeat`, once a second on a timer, so it also runs while paused): sends `status`, spots silent players (NO SIGNAL after 7 s, out after 60 s away), reconnects to the host or the PeerJS server, and re-sends unacknowledged attacks. A long gap between beats means this phone was asleep, so nobody is timed out for it.
- **Messages:**
  - `status`: once a second (generators, gold, whose page you're watching, paused, dead).
  - `snap`: only the rows of cells that changed (run-length encoded bands) plus entity tuples. Six a second while a rival is watching your page, one a second otherwise. Numbered: a receiver that misses one sends `need` and gets a whole bunker. Skipped, not queued, when a link is backed up.
  - `attack`: numbered; the target answers `ack` and ignores repeats. One that arrives while the target is paused or in a menu waits and lands on resume.
  - `dead`, `left`, `away`, `bye` (someone went back to the menu).
- **Untrusted input:** everything received is cleaned (`cleanName`, `validId`, `cleanEnt`, `applyBands`) before use.
- **Rival pages:** to draw one, `renderRival()` temporarily swaps their cells and entities into the globals, calls the normal renderer, and swaps yours back. `smoothView()` moves their miners, raiders and shells between snapshots first.

## Testing and publishing
- `tests/`: headless Chrome and WebKit scripts (`npm i`, then `node <test>.js`; `trench-war.js` and `lobby-guards.js` serve `web/` themselves and need internet for the PeerJS server). Read the results before publishing.
- `scripts/deploy.sh`: copies `web/` to the `gh-pages` branch and stamps the build id in `js/core.js`. The live site is https://jonathanwilson1.github.io/Sapper-iOS/
- `sw.js`: makes the home-screen app work offline. **Any new file must be added to its `FILES` list.**
- iOS shell: `Sources/SapperApp.swift` + `project.yml` (XcodeGen) bundle the whole `web/` folder into a WKWebView.

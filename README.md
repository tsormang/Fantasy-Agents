# Fantasy Agents

A live battlefield for your coding agents, drawn with the Tiny Swords art pack. Every Claude Code, Codex or Cursor session in a project folder you allowed on a connected PC is a hero: idle heroes rest in the village, working heroes cross the bridge and fight the black army's raiders and lancers until the task is done.

In Connect or Edit, choose a name category for each allowed path: Latin, Gothic, Ancient Greek, Korean, Fantasy, Aristocrat, Norse, or Celtic. Run the generated command on that PC. Each session receives a random name from its category, shared by all viewers and kept across status updates. Changing category assigns a new name on the next event. Older custom aliases continue to work as project labels and default to Fantasy hero names.

Click your own resting hero, on the battlefield or in the Heroes list, to remove it from the village. This does not disconnect its PC or change allowed folders. Repeated idle events do not bring it back; resumed work does. A dismissal record retains its name for up to 12 hours, then expires. Working agents, other people's agents, and spectator views do not offer removal.

The generated commands use the connector's existing alias option with a reserved `@names:<category>` value, so installed connectors can select categories without reinstalling hooks. The server stores assigned hero names and categories alongside session state; paths remain local to the PC.

Choose a PC color (Blue, Red, Yellow, Purple, or Automatic) before generating its connection command. Edit agents also offers a PC color selector for your own machines. Save PC color applies immediately to all its active heroes, ribbons and portraits, for every viewer in full and lite graphics, without a terminal command. Automatic preserves the original ID-based palette; PCs may deliberately share a color.

| Agent | Class | Activity on screen |
| --- | --- | --- |
| Claude Code | Monk (casts bolts) | edit = sparks, command = explosion, search/read = scrying ring, web = arcane ring, sub-agent = familiar |
| Codex | Warrior (sword and shield) | same effects, melee |
| Cursor | Archer (bow) | same effects, arrows |

Faction colour (blue, red, yellow or purple) identifies the PC. In full graphics, five minutes of work draws one enlarged slime mini-boss per hero and work period, with a health bar and 12 HP (normal hits deal 1; activity specials deal 3). Defeating it does not immediately spawn another. A task running longer than 10 minutes still draws a black knight warlord. An agent waiting for your approval shows a "!" bubble while enemies circle. A PC that goes quiet for 10 minutes fades its heroes.

## How it works

```
PC hooks --POST /api/events--> Worker --> Realm Durable Object --WebSocket--> browsers
```

- `worker/` Cloudflare Worker and the `Realm` Durable Object (SQLite state, hibernating WebSockets).
- `web/` Vite + TypeScript + Canvas 2D client. Art is [Tiny Swords by Pixel Frog](https://pixelfrog-assets.itch.io/tiny-swords) (free pack), which you download yourself: see [Get the sprites](#get-the-sprites). Sprite and scene definitions are in `web/src/game/sprites.ts` and `world.ts`.
- `connector/fa.mjs` dependency-free Node script that installs hooks and posts events. Served by the Worker at `/fa.mjs`.
- `shared/protocol.ts` wire format.

## Privacy

A connected PC reports **nothing** until its owner allows a project folder on it. The allow-list lives on the PC in `~/.fantasy-agents/config.json` and is checked by the connector before anything is posted, so a session in any other folder produces no network request at all. The server never sees the list or any path.

For a session in an allowed folder the connector sends only:

- the agent type (`claude`, `codex`, `cursor`);
- the public model name, reduced on the PC to a known family and version such as `opus-5.6` or `sol-6.2`. Raw model ids are never sent, because they can contain a gateway name or cloud account number; an unrecognised model sends nothing;
- a session id, which is an HMAC of the tool's session id keyed with that PC's device token, so it cannot be recomputed or matched against a session id by anyone else;
- when a sub-agent starts, an id for it, made with the same keyed HMAC;
- the event (`start`, `working`, `activity`, `waiting`, `idle`, `end`) and an activity kind (`edit`, `command`, `search`, `read`, `web`, `subagent`, `think`);
- the name of the allowed folder, or the alias you gave it. This is the name of the folder you allowed, never of the subfolder or worktree the agent happens to be in.

Prompts, commands, tool input, file names, paths and code never leave the machine. This is enforced in `mapHook` in `connector/fa.mjs` and covered by tests, including one that runs the real hook in a folder that is not allowed and asserts that no request is made.

Separately, `connect` and `status` send the PC's name and which of the three tools have hooks installed. The name defaults to the computer's hostname; the connector asks for it, so pick something else if the hostname identifies your employer.

What the server keeps: for each live session one row with the fields above plus timestamps and a tool-call count, deleted when the session ends or goes quiet; for each PC its name, a hash of its token and when it was last heard from. The Worker does not log events.

**The world map is a lasting record**, collected whether or not anyone opens `/world`. Each session that used at least one tool leaves one hex behind: agent type, model name, session id, hero name, project name or alias, PC, owner, total tool calls, finished tasks, and when it was founded and last finished. Each of its sub-agents, up to six, leaves another hex with the same names and the sub-agent's id. Monthly and manual saves copy the same fields. Removing a PC erases its PC, project and owner names and session ids from the live map and from every save; the anonymous buildings remain. Disallowing a folder stops new reports but does not erase hexes it already left.

Who sees what: every signed-in member **and everyone holding a spectator link** sees every hero: agent type, model name, project name or alias, PC name, the PC owner's member name, status, activity kind and timing. If a project name should not be visible to those people, give the folder an alias or do not allow it.

## Get the sprites

For all six packs, exact extraction paths, verification steps, and a copyable coding-agent prompt, see **[Complete sprite setup](docs/SPRITE_SETUP.md)**.

The art is not in this repository. Tiny Swords is free to use, but its licence does not allow the files to be redistributed, so each person downloads their own copy. Without it the project still builds, but the battlefield shows only water and name labels.

1. Open <https://pixelfrog-assets.itch.io/tiny-swords> and choose **Download Now** (the price is pay-what-you-want; "No thanks, just take me to the downloads" is fine).
2. Download **Tiny Swords (Free Pack).zip** and unzip it anywhere. The Enemy Pack and the legacy edition are not needed.
3. Copy the sheets the game uses into the project:

```bash
npm run art -- "path/to/Tiny Swords (Free Pack)"
```

This copies 101 PNGs into `web/src/assets/ts` (git-ignored). You can also unzip the pack into a `Tiny Swords` folder at the repository root (also git-ignored) and run `npm run art` with no path. Run it again whenever you update the pack, then rebuild.

For slime mini-bosses, also download the free 2.2 pack from [Mystic Woods by Game Endeavor](https://game-endeavor.itch.io/mystic-woods) and copy its `sprites/characters/slime.png` to `Mystic Woods/Enemies/slime.png` before running `npm run art`. The importer copies it into the ignored runtime art folder. The free edition permits **non-commercial projects only**; obtain the creator's paid license before commercial use. The skeletons in the free download are premium previews and are not imported. Mystic Woods sources and downloaded files remain git-ignored, like Tiny Swords. Lite graphics retains its original code-drawn enemies.

### Random enemy variety (full graphics)

Normal encounters draw from the original raider/lancer pair and **104 additional enemy variants**: 66 monsters and 20 downscaled boss variants from Ninja Adventure, the bat and slime from Tiny Questers, six N3XUS monsters, and ten Frakassets monsters. Source packs are selected with equal probability, then a creature within that pack, so the largest collection does not dominate. Imported creatures have normal enemy health; they do not replace the five-minute Mystic Woods mini-boss or ten-minute warlord.

The four original ZIPs, extracted sources, licenses, download checksums and a visual `Enemy roster.png` are saved under the git-ignored `Enemy Packs/` folder. Runtime sheets are also git-ignored. `web/src/game/enemy-catalog.ts` contains only generated animation metadata. These downloads are required to reproduce the full enemy roster:

| Pack | Extracted root under `Enemy Packs/` | License |
| --- | --- | --- |
| [Ninja Adventure](https://pixel-boy.itch.io/ninja-adventure-asset-pack) | `Ninja Adventure/Source/Ninja Adventure - Asset Pack` | CC0 |
| [Tiny Questers free starter](https://bobddadoo.itch.io/free-starter-pack) | `Tiny Questers/Source/tiny-questers-free-starter-pack` | Free personal/commercial; standalone redistribution prohibited |
| [N3XUS Starter Free v1.1](https://samura133.itch.io/n3xus-starter-free) | `N3XUS/Source/N3XUS-Starter-FREE-v1.1` | Free personal/commercial; attribution required; standalone redistribution prohibited |
| [Frakassets free monster pack](https://frakassets.itch.io/free-monster-pack) | `Frakassets/Source/free_monster_pack_frakassets` | CC BY 4.0; attribution required |

Install Python 3 with Pillow (`python -m pip install Pillow`). `npm run art` reimports all four packs when `Enemy Packs/` exists; `python scripts/import-enemies.py` reimports just the enemy sheets. The importer aligns transparent animation frames, selects right-facing clips, composites Frakassets shine layers and assembles Ninja Adventure's two articulated dragons from their parts. Ninja Adventure's small monsters have movement-only sheets; that loop is reused for attack motion. Creatures without death art use the existing puff effect. **Settings → Credits** on both full and lite battlefields includes artist attribution and license links without leaving the live scene. It is also available in demo and spectator mode, with a standalone page at `/art-credits.html`.

### Enemy settings

Open **Settings → Enemies** to select individual creatures, entire source packs or the timed slime/knight encounters. Search finds enemies across collapsed groups; Enable all and Disable all apply to the whole roster. **Save changes** applies the selection immediately to this browser's full-graphics battlefield and remembers it across reloads. Disabled creatures leave the field. Selecting no normal enemies produces no normal spawns; timed bosses can still be enabled separately. Lite graphics retains its original code-drawn enemy set.

To keep a local copy, choose **Choose local folder** once and select `C:\Users\you\.fantasy-agents` (or your own home folder's `.fantasy-agents` directory). The browser must grant read/write access to that folder. Settings saves a separate `settings.json` and remembers the directory handle when the browser supports it. Subsequent saves update this file, and subsequent visits load it when permission is still granted. Browser-only choices remain available if folder access expires. File changes are read on page reload or when Settings opens, rather than watched continuously.

The file contains an `enemies` object with `version: 1` and a `disabled` array of enemy IDs; an empty array enables every enemy. Other top-level fields in settings.json are preserved. The connector's `config.json`, device token and allowed project folders are never read or modified by this feature. Enemy choices stay local and do not change other viewers' battlefields. Browsers without folder access can **Export settings.json**, save it in `.fantasy-agents`, and import it later with **Load settings.json**. Corrupt files are rejected without overwriting them.

## Develop

```bash
npm install
npm run art -- "path/to/Tiny Swords (Free Pack)"   # once, see above
npm run dev        # builds the client, then wrangler dev on http://localhost:8787
npm test           # connector tests (node:test) + Worker tests (vitest in workerd)
npm run typecheck
```

`http://localhost:8787/?demo` shows scripted fake agents; add `&night=1` to force night lighting.
`http://localhost:8787/arena?demo` shows the Three.js dungeon arena.
`http://localhost:8787/world?demo` shows the hex world map.
Local owner sign-in uses `ADMIN_TOKEN` from `.dev.vars` (git-ignored).

### Lightweight graphics

Open **`/lite` on your own deployment** for the original
code-drawn pixel graphics. The normal `/` site keeps the Tiny Swords art.
Use **Lite graphics** / **Full graphics** on the battlefield or sign-in page
to switch. Lite uses a low-resolution canvas, caps rendering at 30 FPS, pauses
rendering in hidden tabs, and skips all Tiny Swords image and UI downloads.
It shares the same sign-in, live agents and connected PCs.

For a TV spectator link, insert `/lite` before `/watch/...`:
`/lite/watch/YOUR_TOKEN` on your own deployment.
Demo: `/lite?demo`; forced night: `/lite?demo&night=1`.
Lite reduces graphics work; the browser compatibility target below still applies.

### Arena graphics (Three.js)

Open **`/arena`** for a low-poly isometric dungeon arena built with Three.js.
Heroes enter through a north gate to fight; enemies pour in from side and south
gates. The mode shares the same sign-in, live agents, demo and spectator links
as full and lite. Mode links cycle Full → Lite → Arena → World → Full.

- Demo: `/arena?demo`
- Spectator: `/arena/watch/YOUR_TOKEN`

Optional CC0 models can be imported with `npm run art:arena` after placing them
under `Kenney Arena/` at the repo root:

- [Mini Arena](https://kenney.nl/assets/mini-arena) / [Modular Dungeon Kit](https://kenney.nl/assets/modular-dungeon-kit) — arena scenery
- [KayKit Adventurers](https://kaylousberg.itch.io/kaykit-adventurers) — Mage/Knight/Rogue heroes (animated)
- [Blocky Characters](https://kenney.nl/assets/blocky-characters) — fallback enemy skins

Without those files the arena still runs using procedural meshes.
Arena targets modern browsers (not the Samsung TV legacy bundle).

### World map

Open **`/world`** for a hex map in the spirit of the old Civilization games. It
starts with three castles, one each for Claude Code, Codex and Cursor, five hexes apart.
A session that begins working sends a unit from its program's castle to a new hex;
when its task finishes, the hex stays settled for good. Everything is pixel art drawn
in code on a 2D canvas, so it needs no downloaded art. Zooming redraws the map at one of
four detail levels, from small icons to single shingles and buttons, instead of enlarging it.

Which land a session settles is up to chance, for every program alike:

| Land | Buildings (from 1, 25 and 100 tool calls) |
| --- | --- |
| Forest | Lumber camp, woodcutter's lodge, sawmill |
| Farmland | Homestead, barn, windmill |
| Hills | Mine, quarry, deep mine |
| Lakeside | Fishing hut, boathouse, lighthouse |
| Snowfield | Trapper's cabin, winter lodge, beacon tower |
| Desert | Nomad tent, adobe house, pyramid |
| Orchard | Fruit picker's hut, cider house, winery |
| Marsh | Herbalist's hut, alchemist's house, witch tower |

- Each sub-agent leaves a field next to the hex of its session: wheat, vegetables, flowers,
  pumpkins or a sheep pasture, without a building. The crop grows when the session's task
  finishes. A session has at most six fields. This needs the current connector (see below).
- Where hexes of two programs touch, both sides fortify the shared edge: stakes during the
  first task, then a palisade or wooden tower, and stone from building level 2. Fields get a
  low fence. Workers at the front take turns between their building and their walls, and shots
  fly across. This is only for show: no land, building or worker is ever lost.
- Each session owns one hex. Resuming it sends the unit back to upgrade the same
  building. A task that finishes without using any tool releases an unbuilt hex.
- When a task finishes, the worker walks into its building and sleeps there, also after
  the session closes. Click the hex to select it. Resuming the session brings it back out.
  Resting agents without a hex sleep in their program's castle; pick them in the Heroes list.
- Colors show the agent type: Claude Code orange, Codex green, Cursor blue, for both
  tunics and land borders. The PC color setting applies only to the other modes.
- Each program's land grows out of its own castle, a little faster towards the middle, where
  the three meet. Within it, hexes of one PC tend to stay together.
- The model sets a worker's hat, trim and gear (for example a purple cape and beard
  for Opus, a gold crown for Fable) and the pennant beside its building. Skin
  and hair vary per session. Click a castle for the color key.
  Models and sub-agent fields need the current connector: run `node "$HOME/.fantasy-agents/fa.mjs" update`
  on each PC after deploying. Until then, workers wear the plain outfit of their trade and
  sub-agents leave no fields.
- Smoke, windmills, flags, window light and shots at the front move, but
  only when zoomed in enough to see them and with at most 250 hexes on screen. **Settings →
  World map effects** turns them off for one browser, for example on a TV; they start off
  when the system asks for reduced motion. The map is only redrawn when something on it
  changes, so with effects off it costs next to nothing while nobody walks or works.
- Drag to pan, scroll or pinch to zoom, click a hex for its details. With the map
  focused, arrow keys, `+`, `-` and `0` (whole map) work too.
- **Saved maps** opens read-only copies. One is kept automatically when a new month
  (UTC) begins; the village owner can also save at any time. Saves cannot be restored.
- A map from before the three castles is kept as the save "Before the three castles". Its hexes
  keep their history but move to new places around the castles, once, after deploying.

Demo: `/world?demo`. Spectator: `/world/watch/YOUR_TOKEN`.

### Samsung TV browsers

The production build includes a legacy JavaScript bundle targeting Chromium 56
(Samsung's 2018 Tizen 4.0 generation) and newer. Lowering Vite's syntax target
alone is insufficient: these TVs do not understand module scripts. The legacy
plugin supplies the non-module loader and language polyfills; the client also
provides missing DOM helpers, a size-observation fallback, and older CSS layouts.
2015–2017 TVs are outside this target and require separate validation.

For a TV, create a spectator link in **Council** on your PC and open that
`/watch/...` link in the TV browser. This avoids entering the owner token on the TV.
After deploying an update, reload the TV page (clear its browser cache if needed).
Use `/?demo` to check rendering without signing in. Startup failures now show a
message and the browser's user agent instead of leaving an empty screen.
Real TV testing is still required; desktop browser tests cannot establish firmware compatibility.

## Deploy

Deploy to your own Cloudflare account. `wrangler.jsonc` contains the application's
shared runtime configuration; it contains no account ID or personal domain.
Choose your own Worker name in that file and use the URL printed after deployment.
Keep account credentials and `ADMIN_TOKEN` out of Git; local secrets belong in
the git-ignored `.dev.vars` file.

```bash
npx wrangler login
npx wrangler secret put ADMIN_TOKEN   # choose a long random owner token
npm run deploy
```

### Security defaults

Sessions expire on the server after one year, matching the cookie lifetime.
Logging out revokes that browser session and closes its live connections; other
signed-in browsers keep their own sessions. Expired live connections are closed
even when there are no active agents. Browser WebSocket requests must come from
the deployment's own origin, and each member or spectator link is limited to
16 simultaneous live connections.

API JSON bodies are limited to 4 KiB while streaming. Per client IP, one-minute
rate limits allow 20 authentication requests (login, join and PC pairing combined),
60 WebSocket handshake requests, and 600 other API requests. Exceeding a rate
limit returns HTTP 429 with `Retry-After`. These counters survive Worker
hibernation and store hashed keys rather than raw IP addresses. Users behind the
same public IP share these limits. Keep the dependency lockfile current and run
`npm audit` when updating dependencies.

Local secrets belong in ignored `.dev.vars` or `.env` files. Before publishing
commits, configure Git with your GitHub-provided `noreply` email address if you
want to keep your personal email private. Changing the setting does not remove
email addresses or deployment URLs from existing commits.

## Use

1. Open the site and sign in with the owner token.
2. **Connect PC** shows one command to paste into a terminal on a machine, then a checklist that confirms each agent tool reports in. The browser remembers the PC it paired, so reopening the dialog goes straight to its status. The connector asks what to call the PC, lists the hook files it will change, asks before writing, keeps existing hooks and makes backups.
3. Choose which projects appear. A newly connected PC shares nothing. In each project folder you want on the battlefield:

   ```bash
   node "$HOME/.fantasy-agents/fa.mjs" add                       # asks you to paste the path of each folder
   node "$HOME/.fantasy-agents/fa.mjs" browse                    # same, but pick the folder in a folder window
   node "$HOME/.fantasy-agents/fa.mjs" allow                     # the current folder
   node "$HOME/.fantasy-agents/fa.mjs" allow path/to/project --as "side project"   # show an alias instead of the folder name
   node "$HOME/.fantasy-agents/fa.mjs" list                      # what is reported
   node "$HOME/.fantasy-agents/fa.mjs" disallow path/to/project  # or: disallow --all
   node "$HOME/.fantasy-agents/fa.mjs" status                    # connection, reported folders, whether the current folder is reported
   ```

   The commands are written with `$HOME` so they work in PowerShell, bash and zsh (`~` does not work in Windows PowerShell). In the Windows Command Prompt use `%USERPROFILE%` instead.

   Allowing a folder covers its subfolders and its git worktrees, wherever those are on disk. Changes apply to the next event, also for sessions that are already running. An event is judged by the folder it happens in: if an agent leaves the allowed folder, its hero stops updating and fades. `connect` also offers to allow the folder it is run from. The folder window of `browse` opens on the PC itself (Windows, macOS, or Linux with zenity or kdialog); the web page cannot offer one, because browsers do not reveal folder paths and the list must not pass through the server.
4. **Council** creates single-use invite links for other people and revocable read-only spectator links (`/watch/...`) for TVs or phones.
5. To remove a PC: `node "$HOME/.fantasy-agents/fa.mjs" disconnect`, and revoke it under Connect PC.

Hook files touched: `~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.cursor/hooks.json`. For Cursor only after-the-fact events are used, so the connector can never block an action. Codex silently skips new hooks until you trust them (desktop app: **Settings > Hooks**; CLI: `/hooks`), then start a new chat.

### Updating a PC connected before the allow-list

Older connectors reported every folder on the PC. The server now refuses their events and forgets their heroes, and Connect PC marks such a PC as out of date and shows a one-line update command. With a connector that already has it, `node "$HOME/.fantasy-agents/fa.mjs" update` does the same. The connection and hooks are kept; after updating, the PC reports nothing until you `allow` folders. Until a PC is updated, its old connector still posts events for every folder to the village server, which discards them; run `disconnect` on a PC you cannot update yet.

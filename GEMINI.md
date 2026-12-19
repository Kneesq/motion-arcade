# Motion Arcade (`Kneesq/motion-arcade`)

Native static HTML / CSS / ES-Module motion-controlled arcade game hall (`dist/`) powered by on-device MediaPipe Pose Landmarker (`dist/vendor/mediapipe/`). No build step or package manager required.

## Local Preview & Testing

Serve `dist/` over any static HTTP server (HTTPS is required on mobile for camera access):

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Run the zero-dependency regression self-check (JS syntax, `?v=` module consistency, asset existence, mobile GPU guard, and game lifecycle checks):

```sh
node scripts/check.mjs
```

Import a YouTube link directly into the shared Supabase cloud song library (`192 kbps` MP3 default, supports `--name`, `--start`, `--end`, `--force`, `--dry-run`):

```sh
node scripts/import-youtube-song.mjs "<youtube-url>"
```

## Architecture (`dist/`)

- `DESIGN.md`, `index.html`, `style.css`, `app.js`, `celebration.js` — PlayStation `DESIGN.md` hero-only dark `#000000` console storefront UI (dark topbar with sound toggle, guide, and cast button + full-bleed dark hero with fixed-height copy so switching games produces 0px vertical shift, PlayStation Blue `#0070d1` full-pill CTAs, and a 9-game equal-sized 16:9 thumbnail switcher rail in 1×9 desktop / 3×3 mobile grid), setup dialog, camera lifecycle (`user` mirrored; `environment` 1× and `environment-wide` 0.5× ultra-wide with user-selectable `普通画面` / `镜像（左右反）` persisted in `localStorage`), touch/keyboard demo fallback, continuous gameplay without mid-round player-loss auto-pause, round management, and finish-screen celebratory fireworks/confetti/ribbons + congrats badge.
- `tracker.js`, `sw.js` — MediaPipe `PoseLandmarker` and `HandLandmarker` (`dist/vendor/mediapipe/hand_landmarker.task`) initialization with persistent `Cache Storage` + vendor-only `sw.js` Cache-First caching (`motion-arcade-mediapipe-v1` so 9.2 MB WASM and 5.6/7.5 MB `.task` models load from local disk on repeat visits), idle lobby & setup-dialog background preloading (`preloadTracker`), parallel camera+model startup with download percentage progress, live warm detector reuse across rounds (`warmDetectors` + `setOptions`, monotonic timestamps), multi-player pose tracking, extrapolated fingertip hand tracking (`19`/`20` from wrist `15`/`16`) plus exposed wrist/elbow landmarks, head (A) + left/right shoulders (B, C) triad jump/duck detection (works even without visible hips), lean gestures, and real-time 21-landmark 5-finger curl/gesture classification (`classifyHandLandmarks`: `point`, `two_fingers`, `fist_up`, `fist_low`, `open_hand_up`, `flick`).
- `game-options.js`, `game-options.css` — Per-game options persisted to `localStorage` (`skin`, `colorChallenge`, `runnerEnv`, `runnerMode`, `duelMode`, `duelDifficulty`, `bgm` including `cloud:<id>` shared songs selectable across Balloon Pop, Adventure Parkour, and Magic Duel).
- `arcade.js` — Balloon Pop game (`气球`, `透明泡泡`, `小黄人 Minion` skins), scaled multiplayer spawn density, and assigned-color challenge mode.
- `runner.js`, `runner-world.js` — First-person Adventure Parkour (`奇幻草原` Small Magic painted-meadow default with purple wizard + crooked staff avatar, stone keep / windmill / rune monolith / painted tree landmarks & meadow creatures, plus `云端天空`, `萤光森林`, `珊瑚海底`, `小黄人乐园`), locked steady straight track (no running sway/bob), rear-view wizard / Minion / half-body gray silhouette jumping in real-time sync with player A-B-C detection, picket-fence jump obstacles that split/shatter in half with flying broken planks when crashed through without jumping, overhead duck barriers, pickups (bananas in Minion mode, stars otherwise), ambient roadside animals, and mid-run stop-and-dodge rock/animal hazard waves.
- `dance.js`, `dance.css`, `dancers.js`, `dance-motion.js`, `dance-moves.js` — Beat Studio rhythm game, large stage/camera dancer guides, choreography editor, and 8 camera-scored dynamic moves (`swipe-left`, `swipe-right`, `hands-pump`, `jump`, `squat`, `wave-both`, `clap-beat`, `alternate-pump`).
- `song-library.js`, `song-list-ui.js`, `song-trimmer.js` — Cross-device cloud song library backed by Supabase (`zohbwabkehyqdcwwoblf`, `songs` public Storage bucket + `public.songs` table with RLS) plus local IndexedDB caching, shared across Beat Studio, Free Dance, and all other games' BGM selectors; renders as a 2-column left-right grid (`左右左右`) where each song has a `…` menu with inline `更名` (rename) and 2-step `删除` -> `确定删除` confirmation, plus a dual-handle playback trim bar (`开始`/`结束` seconds) persisted per song in `localStorage`.
- `freestyle.js`, `assets/freestyle.svg` — Free Dance (`自由热舞`): upload and permanently save local songs or play built-in disco beat; pins compact glowing stars onto each player's hands (and both feet in 4-point mode), trails sleek shooting-star / meteor ribbons & twinkling star particles as limbs move, shows a compact top-left song/countdown badge so the camera stays unobstructed, and awards beat-reactive freestyle dance score bursts & combos without floating beat-node clutter.
- `duel.js`, `assets/duel.svg` — Magic Duel (`魔法对决`): Street Fighter-style camera magic wand duel with top-left/top-right HP bars + red damage trail + center `VS`/`99` timer, supporting 1P vs CPU (`容易` / `中等` / `困难`) and 2P PvP; hides drawn wand overlays and ray-traces the highest visible tip of the held stick in frame (`detectWandHighestTip`), requires a large-amplitude swing to launch slow-advancing Lightning (`⚡`, left) or Fire (`🔥`, right) beams with glowing spell heads, and enters a locked Fire-vs-Lightning clash push battle on mid-air collision where faster wand shaking gradually pushes the clash orb toward the opponent's position until impact explosion & damage.
- `adventure.js`, `assets/adventure.svg` — Magic Adventure (`魔法冒险`): Small Magic painted-meadow rune-drawing adventure where players trace randomized glowing geometric magic patterns (`圆形`, `正方形`, `三角形`, `菱形`, `五角星`, `爱心`, `闪电`, `六边形`, `沙漏`, `魔法屋`) guided by an orbiting fairy comet with crooked wooden wand visual; when `players >= 2`, renders one side-by-side rune per player (e.g. Left P1 & Right P2 for 2P), awards the round score strictly to the first finisher, and waits until every player finishes before advancing together to the next stage.
- `small-magic.js`, `assets/small-magic.svg` — Small Magic (`奇幻魔法`): inspired by `@blendi`'s Small Magic on `patch.gg`; uses bundled MediaPipe `HandLandmarker` (`hand_landmarker.task`) for real-time 21-landmark 5-finger tracking inside a large rounded bottom-left camera PiP window with cream-gold glowing hand skeleton & white index-fingertip aiming dot, top-left 6 ornate golden-framed circular spell medallions (`POINT`, `FIST UP`, `FIST LOW`, `OPEN HAND UP`, `FLICK`, `TWO FINGERS`), top-right `[R] RESET`, sunlit painterly 3D-style meadow with left timber/brick cottage, billowing cumulus clouds, alpine mountain, ruffled golden-green trees, winding dirt path, crimson poppies, fellow purple wizard NPC, and a first-person 5-finger purple wizard hand mirroring every finger live (supporting both Sandbox & Hyperion Boss modes plus touch/keyboard demo).
- `fishing.js`, `assets/fishing.svg` — Fishing Rush (`钓鱼大赛`): 1–4 player camera hand-tracking lakeside reflex game; each round starts with a `3 → 2 → 1` countdown before casting the red-and-white bobber (`浮球`) onto the sunlit pond with circling shadows and tease nibbles; when the bobber plunges underwater, whoever performs an upward hand pull-up (`拉竿`) first hooks one of 10 large randomized non-repeating fish & seafood trophies (`蓝尾大鲫鱼`, `珊瑚小丑鱼`, `帝王大红蟹`, `波士顿大龙虾`, `荧光大鱿鱼`, `黄金胖河豚`, `粉红大章鱼`, `珍珠大扇贝`, `霸气小蓝鲨`, `黄金锦鲤王`), showcases the oversized trophy in center screen with golden sunbeams, smoothly glides it into the winning player's visible woven pocket (`口袋`) on the dock, and then begins the next round with `3 → 2 → 1`.
- `swing.js`, `assets/swing.svg` — Sky Swing (`高空穿梭`): 1P/2P shared-screen camera hand-tracking 3D web-swinging game (inspired by `IMG_6700.png`); supports 4 selectable 3D canyon environments (`高楼大厦`, `森林`, `峡谷河上`, `云上`), 3 selectable target distances (`5000m`, `7000m`, `9000m`) with a visible 3D Finish Station (`🏁 终点站 FINISH`) that completes the run upon arrival, and 2P shared-screen mode rendering two distinct heroes (`P1` red/blue & `P2` cyan/purple) in the same canyon each independently controlled by their own player's hands; hands must be raised strictly above shoulder height to shoot left/right web ropes upward, while lowering both hands causes freefall to `0m` ground and Game Over.
- `sound.js` — Web Audio API sound effects (`balloon`, `bubble`, `minion`, `wrong`, `coin`, `star`, `clear`, `miss`, `finish`, `zap`, `fire`, `boom`, `cleave`, `singularity`, `tornado`, `frost`, `growth`, `splash`, `hook`, `web`), single shared `AudioContext` reused across `sound.js`, `dance.js`, and `freestyle.js`, iOS Silent-switch & AirPlay Screen Mirroring audio routing (`navigator.audioSession.type = 'playback'` with `'ambient' -> 'playback'` WebKit bug 323104 recommit, no competing looping `<audio x-webkit-airplay="deny">` on iOS 16.4+ so AirPlay TV audio is never hijacked or blocked, staged `'interrupted'` recovery + clock-stall watchdog + automatic/manual `resetForOutputRoute()` `AudioContext` rebuild on route switch, while keeping `x-webkit-airplay="deny"` only on muted `<video id="camera">`), cloud song BGM playback (`cloud:<id>` respecting saved trim range), and 18 upbeat arcade children's song BGMs with instant setup preview.

## Deployment (`gh-pages`)

- `main` branch holds the repository source (`README.md`, `GEMINI.md`, `dist/`).
- `gh-pages` branch holds the root contents of `dist/` and is published to `https://kneesq.github.io/motion-arcade/`.
- To publish `dist/` from `main` to `gh-pages` without switching branches:
  ```sh
  tree=$(git rev-parse main:dist)
  commit=$(git commit-tree "$tree" -p gh-pages -p main -m "Publish dist updates")
  git update-ref refs/heads/gh-pages "$commit"
  git push origin main gh-pages
  ```

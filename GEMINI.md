# Motion Arcade (`Kneesq/motion-arcade`)

Native static HTML / CSS / ES-Module motion-controlled arcade game hall (`dist/`) powered by on-device MediaPipe Pose Landmarker (`dist/vendor/mediapipe/`). No build step or package manager required.

## Local Preview & Testing

Serve `dist/` over any static HTTP server (HTTPS is required on mobile for camera access):

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory dist
```

## Architecture (`dist/`)

- `index.html`, `style.css`, `app.js` — Lobby UI, setup dialog, camera lifecycle (`user` mirrored; `environment` 1× and `environment-wide` 0.5× ultra-wide with user-selectable `普通画面` / `镜像（左右反）` persisted in `localStorage`), touch/keyboard demo fallback, continuous gameplay without mid-round player-loss auto-pause, and round management.
- `tracker.js` — MediaPipe `PoseLandmarker` initialization, multi-player tracking, extrapolated fingertip hand tracking (`19`/`20` from wrist `15`/`16`), and head (A) + left/right shoulders (B, C) triad jump/duck detection (works even without visible hips) plus lean gestures.
- `game-options.js`, `game-options.css` — Per-game options persisted to `localStorage` (`skin`, `colorChallenge`, `runnerEnv`, `runnerMode`, `bgm`).
- `arcade.js` — Balloon Pop game (`气球`, `透明泡泡`, `小黄人 Minion` skins), scaled multiplayer spawn density, and assigned-color challenge mode.
- `runner.js`, `runner-world.js` — First-person Adventure Parkour (`云端天空`, `萤光森林`, `珊瑚海底`, `小黄人乐园`), locked steady straight track (no running sway/bob), rear-view Minion avatar / half-body gray silhouette jumping in real-time sync with player A-B-C detection, picket-fence jump obstacles that split/shatter in half with flying broken planks when crashed through without jumping, overhead duck barriers, pickups (bananas in Minion mode, stars otherwise), ambient roadside animals, and mid-run stop-and-dodge rock/animal hazard waves.
- `dance.js`, `dance.css`, `dancers.js`, `dance-motion.js`, `dance-moves.js` — Beat Studio rhythm game, large stage/camera dancer guides, choreography editor, and 8 camera-scored dynamic moves (`swipe-left`, `swipe-right`, `hands-pump`, `jump`, `squat`, `wave-both`, `clap-beat`, `alternate-pump`).
- `song-library.js`, `song-trimmer.js` — Cross-device cloud song library backed by Supabase (`zohbwabkehyqdcwwoblf`, `songs` public Storage bucket + `public.songs` table with RLS) plus local IndexedDB caching, shared by Beat Studio and Free Dance so songs uploaded on one device appear and play on all devices/browsers, along with a dual-handle playback trim bar (`开始`/`结束` seconds) persisted per song in `localStorage`.
- `freestyle.js`, `assets/freestyle.svg` — Free Dance (`自由热舞`): upload and permanently save local songs or play built-in disco beat; pins glowing star effects onto each player's hands, trails sparkling shooting-star / meteor ribbons & twinkling star particles as hands wave, extracts song beats (offline `AudioBuffer` onset flux or 124 BPM clock) to spawn beat-synced rhythm nodes with shrinking approach rings, and awards combo-multiplied score bursts + supernova explosions when a player's hand lands/holds on a node on the beat.
- `sound.js` — Web Audio API sound effects (`balloon`, `bubble`, `minion`, `wrong`, `coin`, `star`, `clear`, `miss`), iOS mute-switch bypass (`navigator.audioSession.type = 'playback'` + looping silent WAV `<audio>` playback session primer shared across all games so audio plays even when the phone's hardware Silent switch is ON), and 18 upbeat arcade children's song BGMs (`Baby Shark`, `小星星`, `两只老虎`, `小羊羔`, `幸福拍手`, `小蜜蜂`, `粉刷匠`, `找朋友`, `小毛驴`, `洋娃娃跳舞`, `铃儿响叮当`, `王老先生`, `伦敦桥`, `巴士轮子`, `十个小朋友`, `欢乐颂`, `扬基歌`, `哦苏珊娜`) with instant setup preview.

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

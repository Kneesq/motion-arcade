import {MotionTracker} from './tracker.js?v=18';
import {balloonGame, balloonPalette} from './arcade.js?v=3';
import {runnerGame} from './runner.js?v=9';
import {mountGameOptions} from './game-options.js?v=32';
import {gameAudio, enablePlaybackAudioSession} from './sound.js?v=17';
import {danceGame, mountDanceEditor, refreshDanceSongs} from './dance.js?v=17';
import {freestyleGame, mountFreestyleEditor, refreshFreestyleSongs, computeFreestyleStageLayout} from './freestyle.js?v=23';
import {duelGame} from './duel.js?v=4';
import {adventureGame} from './adventure.js?v=3';
import {smallMagicGame} from './small-magic.js?v=4';
import {fishingGame} from './fishing.js?v=4';
import {swingGame} from './swing.js?v=22';
import {dodgeXGame} from './dodgex.js?v=3';
import {hangGame, getHangHistory, deleteHangHistory, formatHangClock} from './hang.js?v=7';
import {musicRemoteGame, mountMusicRemote, parseMusicRemoteUrl} from './music-remote.js?v=4';
import {giftWheelGame, mountGiftWheel} from './gift-wheel.js?v=2';
import {airMusicGame, DRAW_SPEED_PRESETS} from './air-music.js?v=7';
import {startCelebration, stopCelebration} from './celebration.js?v=2';
import {createGestureController} from './gesture-cursor.js?v=5';
import {drawFestiveSnow, drawPlayerSantaHats, clearSantaHatTracks, mountLobbySnow} from './festive.js?v=1';

const $ = id => document.getElementById(id);
const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const games = [
  {id:'balloon', title:'气球爆破', en:'BALLOON POP', tag:'反应挑战', detail:'挥动双手，戳破从天而降的气球、泡泡与小黄人！', short:'戳破气球、泡泡与小黄人，多人还可挑战专属颜色。', meta:'动作捕捉', game:balloonGame},
  {id:'dance', title:'节拍舞台', en:'BEAT STUDIO', tag:'音乐节奏', detail:'上传喜欢的歌，用 18 种动作编排自己的舞步。', short:'跟拍横划、摆手、跳跃、深蹲，自由组合舞步。', meta:'自由编舞', game:danceGame},
  {id:'runner', title:'冒险跑酷', en:'RUSH RUN', tag:'冒险闯关', detail:'第一视角跑过奇幻草原、天空、森林、海洋、小黄人乐园，更内置 4 大 Vision PCG 实时 3D 森林/雪峰/火山世界，跳起与下蹲越障！', short:'第一视角跑酷，含 4 大 Vision PCG 实时 3D 世界及奇幻草原、天空、森林、海洋、小黄人乐园！', meta:'3D 实景跑酷', game:runnerGame},
  {id:'freestyle', title:'自由热舞', en:'FREE DANCE', tag:'自由舞动', detail:'上传喜欢的歌曲，手脚自带闪亮雪花❄️与霜雪拖尾，横屏左右黑边同步热舞虚影与喝彩提示，完全不遮挡相机画面！', short:'手脚雪花❄️随舞得分，横屏左右黑边虚影伴舞与喝彩提示，零遮挡！', meta:'自由热舞', game:freestyleGame, art:'assets/freestyle.svg'},
  {id:'duel', title:'魔法对决', en:'MAGIC DUEL', tag:'雷火对战', detail:'左边雷电法师 vs 右边烈焰法师！追踪画面内棒子最高点，大幅度挥动发射慢速雷电或烈焰；双方魔法碰撞后快速晃动魔杖互相推挤，推到对手位置即可引爆！', short:'街霸风血条雷火魔法对战，大幅挥动施法并碰撞推挤引爆。', meta:'雷火对决', playersLabel:'1–2 人', game:duelGame, art:'assets/duel.svg'},
  {id:'adventure', title:'魔法冒险', en:'MAGIC ADVENTURE', tag:'魔杖绘阵', detail:'油画风魔法草原绘阵！挥动魔法棒画出随机魔法图案，2人以上自动按人数分区（如左右各一），先画完得分，全员完成后进入下一关！', short:'油画草原魔杖绘阵，多人按人数分区竞速，先画完得分、全员结束进下一关。', meta:'多人绘阵', game:adventureGame, art:'assets/adventure.svg?v=2'},
  {id:'smallmagic', title:'奇幻魔法', en:'SMALL MAGIC', tag:'五指施法', detail:'实时识别 5 支手指与手掌骨骼！在油画风阳光魔法草原中，用单指、双指、握拳举高/下压、张掌与弹指释放 6 大炫酷魔法，还可按 R 重置草原或挑战烈日巨人 Boss！', short:'精准识别 5 支手指骨骼！油画风阳光草原五指施法与烈日巨人 Boss 战。', meta:'五指追踪', playersLabel:'1–2 手', game:smallMagicGame, art:'assets/small-magic.svg?v=2'},
  {id:'fishing', title:'钓鱼大赛', en:'FISHING RUSH', tag:'抢竿竞速', detail:'每局 3-2-1 倒数开钓！盯紧水面浮球，一旦下沉立刻往上拉竿，谁先拉起就能展示大龙虾、大红蟹、珍珠扇贝、黄金锦鲤等随机海鲜战利品并收入口袋！', short:'3-2-1 倒数开钓！浮球下沉抢先拉竿，随机钓起大鱼与海鲜战利品装入口袋。', meta:'反应抢竿', playersLabel:'1–4 人', game:fishingGame, art:'assets/fishing.svg'},
  {id:'swing', title:'高空穿梭', en:'SKY SWING', tag:'蛛丝荡跃', detail:'支持单人与双人同屏（双人跌落后自动复活继续冲刺）！除高楼、森林、峡谷、云上外，全新接入 4 大 Vision PCG 实时 3D 地形世界及 5000m / 7000m / 9000m 终点站！', short:'8 大高空 3D 场景（含 4 大 Vision PCG 3D 世界），5000/7000/9000m 终点站，双人自动复活！', meta:'举手射绳', playersLabel:'1–2 人', game:swingGame, art:'assets/swing.svg'},
  {id:'dodgex', title:'躲避红叉', en:'DODGE THE X', tag:'抓拍躲避', detail:'相机开启后倒数 3-2-1，屏幕随机弹出 3 个危险红叉并倒数 5 秒！时间到立刻咔嚓拍照定格，照片里被红叉遮到的人即刻输掉游戏！', short:'3-2-1 后随机出现 3 个红叉，5 秒内闪避并抓拍定格，被 X 遮到就输！', meta:'拍照判定', playersLabel:'1–4 人', game:dodgeXGame, art:'assets/dodgex.svg'},
  {id:'hang', title:'悬垂计时', en:'DEAD HANG', tag:'黑门秒表', detail:'以黑色门框为检测边界！双手抓上杠且双脚离地自动开始计时，下来松手暂停并记录独立分圈（从0秒计），再上杠继续累加；按结束统计各圈与总成绩，永久保存至少 5 次历史记录！', short:'黑门框自动秒表：抓杠离地计时、落地暂停记分圈，永久保存历史记录！', meta:'黑门秒表', playersLabel:'接力计时', game:hangGame, art:'assets/hang.svg'},
  {id:'musicremote', title:'音乐遥控', en:'MUSIC REMOTE', tag:'双端遥控', detail:'Windows Chrome 作为播放机上传并播放音乐、生成 4 位房间码与二维码；手机扫码变身深色大按钮遥控器，实时控制播放、暂停、重播、单曲重复与切歌！', short:'Windows 播放机 + 手机盲按大按钮遥控器，二维码扫码直连与实时状态同步！', meta:'双端遥控', playersLabel:'PC+手机', game:musicRemoteGame, art:'assets/music-remote.svg'},
  {id:'giftwheel', title:'圣诞交换礼物轮盘', en:'GIFT WHEEL', tag:'派对轮盘', detail:'输入参与交换的礼物编号（支持逗号、空格或 1-10 区间），自动防自抽、起始者回填轮盘形成闭环，并在仅剩最后 1 人时提供随机交换插入防死锁保护！', short:'圣诞派对交换礼物大轮盘！防自抽闭环抽签 + 剩最后 1 人随机交换防死锁。', meta:'派对轮盘', playersLabel:'2+ 人', game:giftWheelGame, art:'assets/gift-wheel.svg'},
  {id:'airmusic', title:'空气音乐', en:'AIR MUSIC', tag:'手势乐器', detail:'三大体感乐器模式！①空气琴弦（7/8/10弦，4指贴合0.5秒拉开拉弦）；②空气鼓组（上1/3碟·下2/3鼓）；③旋律画线（拇指食指贴合任意画线，竖线从左到右扫过按10弦高低自动播音）！双掌合并一键清空！', short:'双手点线追踪！空气琴弦 + 空气鼓组 + 旋律画线（竖线扫过按 10 弦高低自动播音），双掌合并清空！', meta:'手势乐器', playersLabel:'双手追踪', game:airMusicGame, art:'assets/air-music.svg'}
];
const actions = {left:'向左',right:'向右',jump:'跳跃',duck:'下蹲',hit:'跟拍',groove:'舞动',cast:'施放法术',drop:'收招',trace:'魔杖描线',skip:'换一个图案',next:'切换法术',growth:'重置草原',pull:'向上拉竿！',webleft:'🕸 左手射绳',webboth:'⚡ 双手齐发',webright:'🕸 右手射绳',toggleHang:'💪 抓杠悬垂'};
const palette = ['#d5f75a','#ffb094','#9adfff','#dabaff'];
const prefs = {players:1,points:2,camera:'user',rearMirror:'mirror',cameraZoom:{user:1,environment:1}};
try {
  const saved = JSON.parse(localStorage.getItem('motion-arcade-settings'));
  if ([1,2,3,4].includes(saved?.players)) prefs.players = saved.players;
  if (saved?.points === 4) prefs.points = 4;
  if (saved?.camera === 'environment') prefs.camera = 'environment';
  else if (saved?.camera === 'environment-wide') {
    prefs.camera = 'environment';
    prefs.cameraZoom.environment = 0.5;
  }
  if (saved?.rearMirror === 'normal' || saved?.rearMirror === 'mirror') prefs.rearMirror = saved.rearMirror;
  const zu = Number(saved?.cameraZoom?.user), ze = Number(saved?.cameraZoom?.environment);
  if (Number.isFinite(zu) && zu >= 0.5 && zu <= 5) prefs.cameraZoom.user = zu;
  if (Number.isFinite(ze) && ze >= 0.5 && ze <= 5) prefs.cameraZoom.environment = ze;
} catch {}
const panel = $('panel'), stage = $('stage'), canvas = $('screen'), ctx = canvas.getContext('2d');
const camera = $('camera'), playfield = $('playfield'), surface = playfield.parentElement;
const tracker = new MotionTracker(camera);
// The video and game use one uncropped rectangle, so a tracked hand, its marker,
// and a target all use the same coordinates, including after rotating the phone.
function fitCamera() {
  if (camera.hidden || !camera.videoWidth || !camera.videoHeight ||
      ((game === runnerGame || game === smallMagicGame || game === fishingGame || game === swingGame || game === freestyleGame) && !stage.classList.contains('calibrating'))) {
    playfield.style.removeProperty('width');
    playfield.style.removeProperty('height');
    return;
  }
  const scale = Math.min(surface.clientWidth / camera.videoWidth, surface.clientHeight / camera.videoHeight);
  playfield.style.width = camera.videoWidth * scale + 'px';
  playfield.style.height = camera.videoHeight * scale + 'px';
}
camera.addEventListener('loadedmetadata', fitCamera);
camera.addEventListener('resize', fitCamera);
new ResizeObserver(fitCamera).observe(surface);
const gameOptions = mountGameOptions($('game-options'), {onOptionChange: () => renderPrefs()});
let featured = 0, chosen = 0, phase = 'lobby', mode = 'demo', revision = 0;
let raf = 0, lastTime = 0, elapsed = 0, readySince = 0, demoPlayer = 0;
let game = games[0].game;
let roundOptions, markerPalette = palette;
let editorMounted = false, freestyleMounted = false;
const soundButtons = document.querySelectorAll('[data-sound-toggle]');
function showSoundSetting() {
  const enabled = gameAudio.enabled;
  document.body.classList.toggle('sound-muted', !enabled);
  for (const control of soundButtons) {
    control.setAttribute('aria-pressed', String(enabled));
    control.querySelector('use').setAttribute('href', enabled ? '#i-sound' : '#i-mute');
    control.querySelector('span').textContent = enabled ? '声音开' : '声音关';
    control.title = enabled ? '关闭声音' : '开启声音';
  }
  if (!enabled) {
    $('dance-editor').querySelector('audio')?.pause();
    $('freestyle-editor').querySelector('audio')?.pause();
  }
}
for (const control of soundButtons) control.onclick = () => {
  gameAudio.setEnabled(!gameAudio.enabled);
  if (gameAudio.enabled) gameAudio.unlock();
  showSoundSetting();
};
showSoundSetting();
function twoRunnerViews() { return game === runnerGame && prefs.players === 2; }
const img = g => g.art || 'assets/' + g.id + '.webp';
function button(text, action, primary = false) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text; b.className = primary ? 'primary' : 'secondary';
  b.onclick = action; return b;
}
const gameWall = $('game-wall');
const wallCards = [];
function previewGame(index) {
  featured = (index + games.length) % games.length;
  const g = games[featured];
  if ($('wall-count')) $('wall-count').textContent = String(featured + 1).padStart(2, '0') + ' / ' + String(games.length).padStart(2, '0');
  if ($('wall-tag')) $('wall-tag').textContent = g.tag;
  if ($('wall-title')) $('wall-title').textContent = g.title;
  if ($('wall-en')) $('wall-en').textContent = g.en;
  if ($('wall-desc')) $('wall-desc').textContent = g.short || g.detail;
  wallCards.forEach((btn, i) => btn.setAttribute('aria-current', i === featured ? 'true' : 'false'));
}
games.forEach((g, index) => {
  if (!gameWall) return;
  const num = String(index + 1).padStart(2, '0');
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'wall-card ' + g.id;
  card.dataset.index = String(index);
  card.setAttribute('aria-label', '游玩 ' + g.title);
  card.setAttribute('aria-current', index === 0 ? 'true' : 'false');
  card.innerHTML =
    '<img src="' + img(g) + '" alt="" decoding="async">' +
    '<div class="wall-card-scrim"></div>' +
    '<div class="wall-card-top"><span class="wall-card-num">' + num + ' · ' + g.tag + '</span><span class="wall-card-players">' + (g.playersLabel || '1–4 人') + '</span></div>' +
    '<div class="wall-card-foot"><div class="wall-card-titles"><strong>' + g.title + '</strong><small lang="en">' + g.en + '</small></div><span class="wall-card-go" aria-hidden="true">' + icon('play') + '</span></div>';
  card.addEventListener('pointerenter', () => previewGame(index));
  card.addEventListener('focus', () => previewGame(index));
  card.onclick = () => { previewGame(index); openSetup(index); };
  gameWall.append(card);
  wallCards.push(card);
});
previewGame(0);

const gestureToggleBtn = $('gesture-toggle');
const gestureControl = createGestureController({
  toggleButton: gestureToggleBtn,
  dialogEl: panel,
  getCameraPrefs: () => prefs,
  onConfirmSfx: () => {
    if (gameAudio.enabled) {
      gameAudio.unlock();
      gameAudio.play('clear', 0);
    }
  },
  onHoverChange: el => {
    const card = el?.closest?.('.wall-card');
    if (card && card.dataset.index != null) {
      previewGame(Number(card.dataset.index));
    }
  },
  onStateChange: ({enabled, suspended}) => {
    const hint = $('wall-hint');
    if (!hint) return;
    if (enabled && !suspended) {
      hint.textContent = '🖐 移动手掌选择游戏 · ✊ 握拳确定';
      hint.classList.add('active');
    } else {
      hint.textContent = games.length + ' 款体感游戏 · 点击任意游戏立即开玩';
      hint.classList.remove('active');
    }
  }
});
if (gestureToggleBtn) {
  gestureToggleBtn.onclick = () => {
    if (gameAudio.enabled) {
      enablePlaybackAudioSession();
      gameAudio.unlock();
    }
    gestureControl.toggle();
  };
}

function showPanel(title,setup = false) {
  $('panel-title').textContent = title;
  $('setup-content').hidden = !setup; $('info-content').hidden = setup;
  if (!panel.open) panel.showModal();
  document.body.style.overflow = 'hidden';
  gestureControl.syncTopLayer();
}
$('close').onclick = () => panel.close();
panel.addEventListener('click',e => { if (e.target === panel) panel.close(); });
panel.addEventListener('close',() => {
  document.body.style.overflow = phase === 'lobby' ? '' : 'hidden';
  $('dance-editor').querySelectorAll('audio').forEach(a => a.pause());
  $('freestyle-editor').querySelectorAll('audio').forEach(a => a.pause());
  if (phase === 'lobby') gameAudio.stop();
  gestureControl.syncTopLayer();
});
function renderPrefs() {
  const isDuel = games[chosen].id === 'duel';
  const isAdventure = games[chosen].id === 'adventure';
  const isSmallMagic = games[chosen].id === 'smallmagic';
  const isFishing = games[chosen].id === 'fishing';
  const isSwing = games[chosen].id === 'swing';
  const isDodgeX = games[chosen].id === 'dodgex';
  const isHang = games[chosen].id === 'hang';
  const isAirMusic = games[chosen].id === 'airmusic';
  gameOptions.render(games[chosen].id, prefs.players);
  const opts = gameOptions.values();
  const playersField = $('players-field');
  if (playersField) playersField.hidden = isDuel || isSmallMagic || isSwing || isHang || isAirMusic;
  const pointsField = $('points-field');
  if (pointsField) pointsField.hidden = isDuel || isAdventure || isSmallMagic || isFishing || isSwing || isDodgeX || isHang || isAirMusic;
  const rearField = $('rear-mirror-field');
  if (rearField) rearField.hidden = prefs.camera === 'user';
  document.querySelectorAll('[data-opt]').forEach(group => {
    group.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(prefs[group.dataset.opt]) === b.dataset.value));
  });
}
document.querySelectorAll('[data-opt]').forEach(group => {
  group.addEventListener('click',e => {
    const b = e.target.closest('button'); if (!b) return;
    const key = group.dataset.opt;
    prefs[key] = (key === 'camera' || key === 'rearMirror') ? b.dataset.value : Number(b.dataset.value);
    try { localStorage.setItem('motion-arcade-settings', JSON.stringify(prefs)); } catch {}
    renderPrefs();
  });
});
let musicRemoteHandle = null;
function closeMusicRemote() {
  if (musicRemoteHandle) {
    try { musicRemoteHandle.unmount(); } catch {}
    musicRemoteHandle = null;
  }
  const mrStage = $('music-remote-stage');
  if (mrStage) mrStage.hidden = true;
  $('lobby').hidden = false;
  document.body.style.overflow = '';
  phase = 'lobby';
  lobbySnow.setActive(true);
  gestureControl.resumeAfterGame();
}
function openMusicRemote({initialRole = '', initialRoom = ''} = {}) {
  if (panel.open) panel.close();
  if (giftWheelHandle) {
    try { giftWheelHandle.unmount(); } catch {}
    giftWheelHandle = null;
    const gwStage = $('gift-wheel-stage');
    if (gwStage) gwStage.hidden = true;
  }
  if (musicRemoteHandle) {
    try { musicRemoteHandle.unmount(); } catch {}
    musicRemoteHandle = null;
  }
  gameAudio.stop();
  gestureControl.suspendForGame();
  lobbySnow.setActive(false);
  $('lobby').hidden = true;
  stage.hidden = true;
  const mrStage = $('music-remote-stage');
  if (!mrStage) return;
  mrStage.hidden = false;
  document.body.style.overflow = 'hidden';
  phase = 'musicremote';
  musicRemoteHandle = mountMusicRemote(mrStage, {
    initialRole,
    initialRoom,
    onExit: closeMusicRemote
  });
}
let giftWheelHandle = null;
function closeGiftWheel() {
  if (giftWheelHandle) {
    try { giftWheelHandle.unmount(); } catch {}
    giftWheelHandle = null;
  }
  const gwStage = $('gift-wheel-stage');
  if (gwStage) gwStage.hidden = true;
  $('lobby').hidden = false;
  document.body.style.overflow = '';
  phase = 'lobby';
  lobbySnow.setActive(true);
  gestureControl.resumeAfterGame();
}
function openGiftWheel() {
  if (panel.open) panel.close();
  if (musicRemoteHandle) {
    try { musicRemoteHandle.unmount(); } catch {}
    musicRemoteHandle = null;
    const mrStage = $('music-remote-stage');
    if (mrStage) mrStage.hidden = true;
  }
  if (giftWheelHandle) {
    try { giftWheelHandle.unmount(); } catch {}
    giftWheelHandle = null;
  }
  gameAudio.stop();
  gestureControl.suspendForGame();
  lobbySnow.setActive(false);
  $('lobby').hidden = true;
  stage.hidden = true;
  const gwStage = $('gift-wheel-stage');
  if (!gwStage) return;
  gwStage.hidden = false;
  document.body.style.overflow = 'hidden';
  phase = 'giftwheel';
  giftWheelHandle = mountGiftWheel(gwStage, {
    onExit: closeGiftWheel
  });
}
function openSetup(index) {
  chosen = index;
  const g = games[chosen];
  if (g.id === 'musicremote') {
    openMusicRemote();
    return;
  }
  if (g.id === 'giftwheel') {
    openGiftWheel();
    return;
  }
  const wrap = $('dance-editor-wrap');
  wrap.hidden = g.id !== 'dance';
  if (!wrap.hidden) {
    if (!editorMounted) { mountDanceEditor($('dance-editor')); editorMounted = true; }
    else refreshDanceSongs();
  }
  const fsWrap = $('freestyle-editor-wrap');
  fsWrap.hidden = g.id !== 'freestyle';
  if (!fsWrap.hidden) {
    if (!freestyleMounted) { mountFreestyleEditor($('freestyle-editor')); freestyleMounted = true; }
    else refreshFreestyleSongs();
  }
  if (g.id === 'balloon' || g.id === 'runner' || g.id === 'duel' || g.id === 'adventure' || g.id === 'smallmagic' || g.id === 'fishing' || g.id === 'swing' || g.id === 'dodgex' || g.id === 'hang') {
    gameOptions.refreshCloudSongs();
  }
  $('chosen-game').innerHTML = '<img alt="" src="' + img(g) + '"><span>' + g.title + '<small>' + g.en + '</small></span>';
  renderPrefs(); showPanel('游玩设置', true); panel.scrollTop = 0;
  // Silently pre-warm the exact MediaPipe model while user reviews setup options
  if (globalThis.isSecureContext) {
    const opts = gameOptions.values();
    if (g.id === 'smallmagic' || g.id === 'airmusic') tracker.preload('hand', 2);
    else {
      const targetPlayers = g.id === 'duel'
        ? (opts.duelMode === 'pvp' ? 2 : 1)
        : g.id === 'swing'
          ? (opts.swingMode === 'coop' ? 2 : 1)
          : g.id === 'hang'
            ? 1
            : prefs.players;
      tracker.preload('pose', targetPlayers);
    }
  }
}
const guide = '<p class="intro">把手机放稳，让镜头同时看到所有玩家。横屏游玩时，左右移动的空间更大。</p><section class="info-block"><h3>手势操控模式（免碰屏幕）</h3><p>点击右上角「手势操控」开启相机手势光标：张开手掌即可移动虚拟小手光标选取 11 款游戏与设置项，握紧拳头即可确认点击！进入游戏时自动交还镜头，结束后自动恢复手势光标。</p></section><section class="info-block"><h3>选择人数和镜头</h3><p>可选 1 至 4 人、前置或后置镜头。面向镜头并肩站好，保持双手、双脚可见，站直片刻完成定位。</p></section><section class="info-block"><h3>选择侦测点</h3><p>双手模式用左右手玩游戏，四点模式加入两只脚。跑酷会同时参考身体中心，识别跳跃、下蹲和侧移。</p></section><section class="info-block"><h3>开始游玩</h3><p>大厅一屏展示全部 11 款体感游戏，无需下滑。包含气球爆破、节拍舞台、冒险跑酷、自由热舞、魔法对决、魔法冒险、奇幻魔法、钓鱼大赛、高空穿梭、躲避红叉与悬垂计时。</p></section><section class="info-block"><h3>相机权限</h3><p>用 Safari 或 Chrome 打开 HTTPS 游戏网址，并在浏览器提示时允许相机。画面在手机本机分析，返回大厅后镜头会关闭。</p></section>';
const cast = '<p class="intro">手机负责识别动作，电视同步显示整场游戏。先让手机和电视连接同一个 Wi-Fi。</p><section class="info-block"><h3>投屏声音一键修复</h3><p>如果先打开游戏再开启投屏导致电视没声音，点下方按钮立即重新把音频通道切到电视并播放测试音。</p><button type="button" class="primary" id="test-cast-audio" style="margin-top:8px">🔊 测试 / 重置投屏声音</button></section><section class="info-block"><h3>iPhone · AirPlay</h3><p>打开控制中心，点「屏幕镜像」，选择 Apple TV 或支持 AirPlay 的电视，再回到游戏横屏游玩。</p><a href="https://support.apple.com/zh-cn/102661" target="_blank" rel="noopener">Apple 屏幕镜像说明</a></section><section class="info-block"><h3>Android · Google Cast</h3><p>打开 Google Home，长按支持 Google Cast 的电视或 Chromecast，选择投放屏幕。若系统询问分享范围，选择整个屏幕或正在玩的浏览器，再回到 Chrome。</p><a href="https://support.google.com/googlecast/answer/6059461?hl=zh-Hans" target="_blank" rel="noopener">Google 投屏说明</a></section>';
document.querySelectorAll('[data-dialog]').forEach(b => b.onclick = () => {
  if (phase === 'playing') pause('游戏已暂停');
  const tv = b.dataset.dialog === 'cast'; $('info-content').innerHTML = tv ? cast : guide;
  if (tv) {
    const testBtn = $('test-cast-audio');
    if (testBtn) testBtn.onclick = async () => {
      if (!gameAudio.enabled) { gameAudio.setEnabled(true); showSoundSetting(); }
      testBtn.textContent = '正在切换音频通道…';
      const ok = await gameAudio.resetForOutputRoute(true);
      testBtn.textContent = ok ? '🔊 已重置并播放测试音 ✓' : '🔊 请再点一次重试';
    };
  }
  showPanel(tv ? '投屏到电视' : '游玩指南'); panel.scrollTop = 0;
});
function overlay(title,description,buttons = [],celebrateBadge = '') {
  const badge = $('inter-badge');
  const card = $('intermission').querySelector('.overlay-card');
  if (badge) {
    badge.hidden = !celebrateBadge;
    badge.textContent = celebrateBadge;
  }
  card?.classList.toggle('celebrating', Boolean(celebrateBadge));
  if (!celebrateBadge) stopCelebration();
  $('inter-title').textContent = title; $('inter-desc').textContent = description;
  $('scores').replaceChildren(); $('inter-actions').replaceChildren(...buttons);
  $('intermission').hidden = false;
}
const lobbySnow = mountLobbySnow($('lobby'));
let hangHudNodes = null;
let hangHudRenderedLaps = -1;
function ensureHangHud() {
  const root = $('hang-hud');
  if (!root) return null;
  if (hangHudNodes) return hangHudNodes;
  root.innerHTML =
    '<div class="hang-hud-top">' +
      '<div class="hang-hud-left">' +
        '<span class="hang-hud-total" data-hh="total">00:00.00</span>' +
        '<span class="hang-hud-lap" data-hh="lap">本圈 00:00.00</span>' +
        '<span class="hang-hud-status"><i class="hang-hud-dot"></i><span data-hh="status">待机 · 抓上杠并脚离地开始</span></span>' +
      '</div>' +
      '<div class="hang-hud-sensors">' +
        '<span class="hang-sensor-pill" data-hh="frame">框内</span>' +
        '<span class="hang-sensor-pill" data-hh="hands">抓杠</span>' +
        '<span class="hang-sensor-pill" data-hh="feet">离地</span>' +
      '</div>' +
    '</div>' +
    '<div class="hang-hud-laps">' +
      '<span class="hang-hud-laps-label" data-hh="lapLabel">已记分圈 (0)：</span>' +
      '<span class="hang-hud-chips" data-hh="chips"></span>' +
      '<span class="hang-hud-flash" data-hh="flash"></span>' +
    '</div>';
  hangHudNodes = {
    root,
    total: root.querySelector('[data-hh="total"]'),
    lap: root.querySelector('[data-hh="lap"]'),
    status: root.querySelector('[data-hh="status"]'),
    frame: root.querySelector('[data-hh="frame"]'),
    hands: root.querySelector('[data-hh="hands"]'),
    feet: root.querySelector('[data-hh="feet"]'),
    lapLabel: root.querySelector('[data-hh="lapLabel"]'),
    chips: root.querySelector('[data-hh="chips"]'),
    flash: root.querySelector('[data-hh="flash"]')
  };
  return hangHudNodes;
}
function syncHangHud() {
  const nodes = ensureHangHud();
  if (!nodes) return;
  const snap = hangGame.getHudSnapshot?.();
  if (!snap) return;
  if (nodes.root.dataset.state !== snap.state) nodes.root.dataset.state = snap.state;
  const totalStr = formatHangClock(snap.totalMs);
  if (nodes.total.textContent !== totalStr) nodes.total.textContent = totalStr;
  const lapStr = '本圈 ' + formatHangClock(snap.currentLapMs);
  if (nodes.lap.textContent !== lapStr) nodes.lap.textContent = lapStr;
  const stopSecStr = ((snap.boxStopMs || 1500) / 1000).toFixed(1);
  const statusStr = snap.editFrame
    ? '单指拖 4 角/箱面 · 双指放大缩小镜头'
    : snap.state === 'hanging' && snap.boxStayMs > 0
      ? ('箱面停留 ' + (snap.boxStayMs / 1000).toFixed(1) + 's · 超过 ' + stopSecStr + 's 停止计时')
      : snap.onBox && snap.state !== 'hanging'
        ? '脚踩在箱子表面 · 脚高过或低过箱面即开始计时'
        : snap.state === 'hanging'
          ? ('计时中 · 第 ' + (snap.laps.length + 1) + ' 圈（松手落地后记分圈）')
          : snap.state === 'paused'
            ? ('已暂停 · 下一位抓杠离地计第 ' + (snap.laps.length + 1) + ' 圈')
            : '待机 · 跳上抓杠 或 踩箱后脚离开箱面开始';
  if (nodes.status.textContent !== statusStr) nodes.status.textContent = statusStr;

  nodes.frame.classList.toggle('ok', snap.inFrame);
  nodes.frame.textContent = (snap.inFrame ? '✓ ' : '') + '框内';
  nodes.hands.classList.toggle('ok', snap.handsOnBar);
  nodes.hands.textContent = (snap.handsOnBar ? '✓ ' : '') + '抓杠';
  nodes.feet.classList.toggle('ok', snap.feetOffGround);
  nodes.feet.classList.toggle('warn', Boolean(snap.onBox));
  nodes.feet.textContent = snap.onBox ? '⚠ 踩箱' : ((snap.feetOffGround ? '✓ ' : '') + '离地');

  if (hangHudRenderedLaps !== snap.laps.length) {
    hangHudRenderedLaps = snap.laps.length;
    nodes.lapLabel.textContent = '已记分圈 (' + snap.laps.length + ')：';
    nodes.chips.replaceChildren();
    if (snap.laps.length === 0) {
      const hint = document.createElement('span');
      hint.className = 'hang-hud-laps-label';
      hint.textContent = '松手落地后记录第 1 圈';
      nodes.chips.append(hint);
    } else {
      for (const item of snap.laps) {
        const chip = document.createElement('span');
        chip.className = 'hang-hud-chip';
        chip.textContent = '第' + item.lap + '圈 ' + formatHangClock(item.ms);
        nodes.chips.append(chip);
      }
    }
  }
  if (nodes.flash.textContent !== snap.flashText) nodes.flash.textContent = snap.flashText;
}

const zoomToggleBtn = $('camera-zoom-toggle');
const zoomBar = $('camera-zoom-bar');
const zoomSlider = $('camera-zoom-slider');
const zoomReadout = $('camera-zoom-readout');
const zoomPresetsWrap = $('zoom-presets');
let zoomBarPinned = false;
let zoomBarHideTimer = 0;
const activePointers = new Map();
let pinchState = null;
let ignoreSingleUntilAllUp = false;

function formatZoomLabel(val) {
  const n = Math.round((Number(val) || 1) * 10) / 10;
  return (n === 0.5 ? '0.5' : n.toFixed(1)) + '×';
}
function shouldKeepZoomBarOpen() {
  return zoomBarPinned || (game === hangGame && Boolean(hangGame._stateForTest?.editFrame));
}
function syncCameraZoomUI(info = null) {
  if (!zoomToggleBtn || !zoomBar) return;
  const activeCam = mode === 'camera' && (phase === 'playing' || phase === 'calibrate');
  zoomToggleBtn.hidden = !activeCam;
  if (!activeCam) {
    zoomBar.hidden = true;
    zoomToggleBtn.setAttribute('aria-pressed', 'false');
    return;
  }
  const z = info || tracker.getZoomInfo();
  const label = formatZoomLabel(z.current);
  zoomToggleBtn.textContent = label;
  if (zoomReadout) zoomReadout.textContent = label;
  if (zoomSlider) {
    zoomSlider.min = String(z.min);
    zoomSlider.max = String(z.max);
    zoomSlider.value = String(z.current);
  }
  if (zoomPresetsWrap) {
    for (const btn of zoomPresetsWrap.querySelectorAll('button[data-zoom]')) {
      const zv = Number(btn.dataset.zoom);
      btn.hidden = zv < z.min - 0.05 || zv > z.max + 0.05;
      btn.setAttribute('aria-pressed', String(Math.abs(z.current - zv) < 0.12));
    }
  }
  const visible = shouldKeepZoomBarOpen() || !zoomBar.hidden;
  zoomBar.hidden = !visible;
  zoomToggleBtn.setAttribute('aria-pressed', String(visible));
}
function showZoomBarLive(autoHideMs = 0) {
  if (!zoomBar || mode !== 'camera') return;
  clearTimeout(zoomBarHideTimer);
  zoomBar.hidden = false;
  syncCameraZoomUI();
  if (autoHideMs > 0 && !shouldKeepZoomBarOpen()) {
    zoomBarHideTimer = setTimeout(() => {
      if (!shouldKeepZoomBarOpen()) {
        zoomBar.hidden = true;
        zoomToggleBtn?.setAttribute('aria-pressed', 'false');
      }
    }, autoHideMs);
  }
}
function applyCameraZoom(targetZoom, persist = true, autoHideMs = 0) {
  if (mode !== 'camera') return;
  const info = tracker.setZoom(targetZoom);
  if (persist) {
    const camKey = prefs.camera === 'user' ? 'user' : 'environment';
    prefs.cameraZoom = prefs.cameraZoom || {user: 1, environment: 1};
    prefs.cameraZoom[camKey] = info.current;
    try { localStorage.setItem('motion-arcade-settings', JSON.stringify(prefs)); } catch {}
  }
  showZoomBarLive(autoHideMs);
}
if (zoomToggleBtn) {
  zoomToggleBtn.onclick = () => {
    clearTimeout(zoomBarHideTimer);
    zoomBarPinned = zoomBar.hidden;
    zoomBar.hidden = !zoomBarPinned;
    syncCameraZoomUI();
  };
}
if (zoomPresetsWrap) {
  zoomPresetsWrap.addEventListener('click', e => {
    const btn = e.target.closest('button[data-zoom]');
    if (!btn) return;
    applyCameraZoom(Number(btn.dataset.zoom), true, 0);
  });
}
if (zoomSlider) {
  zoomSlider.addEventListener('input', () => {
    applyCameraZoom(Number(zoomSlider.value), true, 0);
  });
}

function closeRound() {
  stopCelebration();
  clearSantaHatTracks();
  clearTimeout(zoomBarHideTimer);
  zoomBarPinned = false;
  activePointers?.clear?.();
  pinchState = null;
  ignoreSingleUntilAllUp = false;
  if (zoomToggleBtn) zoomToggleBtn.hidden = true;
  if (zoomBar) zoomBar.hidden = true;
  const badge = $('inter-badge');
  if (badge) { badge.hidden = true; badge.textContent = ''; }
  $('intermission').querySelector('.overlay-card')?.classList.remove('celebrating');
  camera.hidden = true;
  revision++; cancelAnimationFrame(raf); raf = 0; tracker.stop(); game.stop();
  gameAudio.stop();
  const hh = $('hang-hud');
  if (hh) hh.hidden = true;
  hangHudRenderedLaps = -1;
  fitCamera(); $('camera-count').hidden = true; stage.classList.remove('calibrating');
  $('controls').hidden = true; $('intermission').hidden = true;
  lastTime = 0; elapsed = 0; readySince = 0;
}
function lobby() {
  closeRound(); phase = 'lobby'; stage.hidden = true; $('lobby').hidden = false;
  lobbySnow.setActive(true);
  document.body.style.overflow = '';
  if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
  gestureControl.resumeAfterGame();
}
function setupAgain() { lobby(); openSetup(chosen); }
$('exit-game').onclick = lobby;
function fail(error) {
  closeRound(); phase = 'error'; $('pause').disabled = true;
  overlay(mode === 'camera' ? '体感游戏未能继续' : '游戏未能开始',error?.message || '请重新选择游戏设置。',[
    button('返回设置',setupAgain,true),button(mode === 'camera' ? '触控试玩' : '返回大厅',mode === 'camera' ? () => begin('demo') : lobby)
  ]);
  gestureControl.resumeAfterGame();
}
function requiredPlayers() {
  if (game === duelGame) return roundOptions?.duelMode === 'pvp' ? 2 : 1;
  if (game === smallMagicGame && roundOptions?.smallMagicMode === 'boss') return 1;
  if (game === swingGame) return roundOptions?.swingMode === 'coop' ? 2 : 1;
  if (game === hangGame) return 1;
  return prefs.players;
}
function ready(players) { return players.length === requiredPlayers() && players.every(p => p.calibrated); }
function cameraCount(players) {
  const label = game === hangGame
    ? (players.length ? '黑门框内已识别' : '黑门框待机监测')
    : ('入镜 ' + players.length + ' / ' + requiredPlayers() + ' 人');
  if ($('camera-count').textContent !== label) $('camera-count').textContent = label;
}
async function begin(requestMode) {
  gestureControl.suspendForGame();
  closeRound(); mode = requestMode; game = games[chosen].game;
  phase = 'starting';
  roundOptions = gameOptions.values();
  markerPalette = roundOptions.colorChallenge
    ? roundOptions.playerColors.map((key, id) => balloonPalette.find(c => c.key === key)?.color || palette[id])
    : palette;
  stage.dataset.game = games[chosen].id;
  const token = revision;
  if (gameAudio.enabled) {
    enablePlaybackAudioSession();
    gameAudio.unlock();
    if (game === danceGame || game === freestyleGame) game.unlockAudio();
  }
  if (panel.open) panel.close();
  $('lobby').hidden = true; lobbySnow.setActive(false); stage.hidden = false; $('pause').disabled = true;
  document.body.style.overflow = 'hidden'; $('stage-title').textContent = games[chosen].title;
  $('session-mode').hidden = mode === 'camera';
  demoPlayer = 0;
  $('fullscreen').hidden = !stage.requestFullscreen || !document.fullscreenEnabled;
  ctx.clearRect(0,0,canvas.width,canvas.height); buildControls();
  if (mode === 'demo') { await startRound(token); return; }
  phase = 'loading'; stage.classList.add('calibrating'); camera.hidden = false; $('camera-count').hidden = false;
  $('camera-count').textContent = '等待镜头';
  overlay('准备镜头','请在浏览器中允许使用相机。',[button('返回设置',setupAgain)]);
  try {
    const useMirror = prefs.camera === 'user' ? true : prefs.rearMirror === 'mirror';
    const handMode = game === smallMagicGame || game === airMusicGame;
    const isHang = game === hangGame;
    const camKey = prefs.camera === 'user' ? 'user' : 'environment';
    const savedZoom = prefs.cameraZoom?.[camKey];
    await tracker.start({
      ...prefs,
      initialZoom: Number.isFinite(savedZoom) ? savedZoom : 1,
      players: handMode ? 2 : requiredPlayers(),
      points: isHang ? 4 : prefs.points,
      mirror: useMirror,
      trackerMode: handMode ? 'hand' : 'pose',
      getRoi: isHang ? () => hangGame.getRoi() : null,
      onZoomChange: info => { if (token === revision) syncCameraZoomUI(info); },
      onStatus: message => {
        if (token === revision && phase === 'loading') $('inter-desc').textContent = message;
      },
      onError: error => { if (token === revision) fail(error); }
    });
    if (revision !== token) return;
    if (gameAudio.enabled) {
      enablePlaybackAudioSession(true);
      gameAudio.unlock(true);
      if (game === danceGame || game === freestyleGame) game.unlockAudio();
    }
    fitCamera();
    syncCameraZoomUI();
    if (handMode || isHang) {
      // Small Magic, Air Music & Dead Hang start immediately without waiting for a player to stand still in frame
      await startRound(token);
      return;
    }
    phase = 'calibrate';
    const calibrateDesc = game === duelGame
      ? '请手持魔杖或棒状道具入镜（' + (requiredPlayers() === 2 ? '左侧雷电法师、右侧烈焰法师分站两侧' : '站在画面左侧迎战电脑烈焰法师') + '），识别齐全后自动开战！'
      : game === adventureGame
        ? '请手持魔法棒（或抬起手）入镜，挥动魔法棒描出屏幕上的随机魔法图案即可施法闯关！'
        : game === fishingGame
          ? '请让所有玩家并肩入镜、双手可见！盯紧水面浮球，浮球下沉时立刻向上拉竿，谁先拉起就钓到鱼！'
          : game === swingGame
            ? (requiredPlayers() === 2
              ? '请两位玩家左右并肩站好、肩膀和双手入镜（左侧 P1 红蓝小人、右侧 P2 蓝紫小人）！将手举高过肩膀发射绳索冲向终点站！'
              : '请面向镜头站好、保持肩膀和双手清晰入镜！从高处跃下后，将左手或右手举高过肩膀发射绳索，冲向终点站！')
            : game === dodgeXGame
              ? '请所有玩家完整入镜！开始后先倒数 3-2-1，屏幕会随机出现 3 个红叉并倒数 5 秒拍照，被红叉遮到就输了！'
              : game === runnerGame
                ? '请让头 (A) 和左右肩 (B、C) 入镜并站直，识别齐全后自动开始。'
                : '所有玩家并肩站直，保持手脚入镜。识别齐全后自动开始。';
    overlay('请玩家站好', calibrateDesc, [button('返回设置',setupAgain)]);
    let calLastTs = 0;
    raf = requestAnimationFrame(function calibrate(t) {
      if (token !== revision || phase !== 'calibrate') return;
      const calDt = calLastTs ? Math.min(0.05, (t - calLastTs) / 1000) : 0.016;
      calLastTs = t;
      const players = tracker.getPlayers(); cameraCount(players);
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (w && h) {
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (game === runnerGame) drawTriadOverlay(players, w, h);
        drawPlayerSantaHats(ctx, players, {x: 0, y: 0, w, h}, t / 1000);
        if (game !== swingGame) drawFestiveSnow(ctx, w, h, calDt);
      }
      if (ready(players) && !document.hidden && !panel.open) {
        readySince ||= t;
        if (t - readySince >= 700) { startRound(token); return; }
      } else readySince = 0;
      raf = requestAnimationFrame(calibrate);
    });
  } catch (e) { if (token === revision) fail(e); }
}
$('camera-start').onclick = () => begin('camera'); $('demo-start').onclick = () => begin('demo');
async function startRound(token) {
  phase = 'starting'; stage.classList.remove('calibrating');
  fitCamera();
  overlay('正在开始',games[chosen].title,[button('返回设置',setupAgain)]);
  try {
    if (gameAudio.enabled) {
      enablePlaybackAudioSession(true);
      gameAudio.unlock(true);
    }
    await game.start({...prefs,...roundOptions,players:requiredPlayers(),mode,soundEnabled:gameAudio.enabled,
      onStatus:message => { if (revision === token && phase === 'starting') $('inter-desc').textContent = message; },
      onSfx:(name,id) => { if (revision === token) gameAudio.play(name,id); },
      onUiChange:() => { if (revision === token && (game === hangGame || game === airMusicGame)) buildControls(); },
      onFinish:(scores,details) => { if (revision === token) finish(scores,details); }});
    if (revision !== token) return;
    phase = 'playing'; lastTime = 0; elapsed = 0; $('pause').disabled = false;
    $('intermission').hidden = true;
    const hh = $('hang-hud');
    if (hh) {
      hh.hidden = game !== hangGame;
      hangHudRenderedLaps = -1;
      if (game === hangGame) syncHangHud();
    }
    buildControls();
    $('controls').hidden = (mode !== 'demo' && game !== hangGame && game !== airMusicGame) || (game === balloonGame && prefs.players === 1);
    fitCamera();
    syncCameraZoomUI();
    if (document.hidden || panel.open) pause('游戏已暂停');
    else {
      if (gameAudio.enabled) {
        enablePlaybackAudioSession(true);
        gameAudio.unlock(true);
        if (game !== danceGame && game !== freestyleGame && game !== airMusicGame) {
          gameAudio.startBgm(roundOptions.bgm);
        }
      }
      raf = requestAnimationFrame(tick);
    }
  } catch (e) { if (revision === token) fail(e); }
}
function finish(scores,details) {
  closeRound(); phase = 'finished'; $('pause').disabled = true;
  let title = details?.completed === false ? '本关未通过' : details?.completed ? '全程通关！' : '本局结束！';
  let result = details?.stageName ? details.stageName + ' · 本关通过 ' + details.cleared + ' 个障碍' : games[chosen].title;
  if (details?.mode === 'versus') {
    title = details.winner == null ? '两位玩家平局！' : '玩家 ' + (details.winner + 1) + ' 获胜！';
    result = '双人分屏竞赛结束';
  }
  if (details?.freestyle) {
    title = '自由热舞结束！';
    result = '♪ ' + (details.songTitle || '自由热舞');
  }
  if (details?.duel) {
    if (details.tie) {
      title = '双方平局！';
      result = details.duelMode === 'cpu' ? '人机雷火魔法对决 · 难度：' + details.difficultyLabel : '双人雷火魔法对决平局';
    } else if (details.duelMode === 'cpu') {
      title = details.winner === 0 ? '你赢了！K.O. 烈焰电脑！' : '烈焰电脑获胜！';
      result = '人机雷火魔法对决 · 难度：' + details.difficultyLabel;
    } else {
      title = (details.winner === 0 ? 'P1 雷电法师' : 'P2 烈焰法师') + ' 获胜！';
      result = '双人雷火魔法对决结束';
    }
  }
  if (details?.adventure) {
    if (details.multiplayer) {
      title = details.winner != null ? ('玩家 ' + (details.winner + 1) + ' 绘阵获胜！') : '多人魔法冒险平局！';
    } else {
      title = details.cleared > 0 ? '魔法冒险完成！' : '冒险时间到！';
    }
    const drawn = details.shapesDrawn?.length
      ? '（' + details.shapesDrawn.slice(0, 6).join('、') + (details.shapesDrawn.length > 6 ? ' 等' : '') + '）'
      : '';
    result = '共完成 ' + details.cleared + ' 关魔法图案' + drawn;
  }
  if (details?.smallMagic) {
    if (details.mode === 'boss') {
      title = details.completed ? '讨伐成功！烈日巨人已击败！' : '烈日挑战未完成';
      result = '烈日巨人 Boss · 难度：' + details.difficultyLabel + ' · 用时 ' + details.clearTime + ' 秒 · 施法 ' + details.casts + ' 次';
    } else {
      title = '草原魔法沙盒结束！';
      result = '共释放 ' + details.casts + ' 次奇幻法术';
    }
  }
  if (details?.fishing) {
    if (details.multiplayer) {
      title = details.winner != null ? ('玩家 ' + (details.winner + 1) + ' 成为钓鱼王！') : '钓鱼大赛平局！';
    } else {
      title = details.totalFish > 0 ? '满载而归！' : '时间到，下次快拉竿！';
    }
    result = '本局共钓起 ' + details.totalFish + ' 条鱼';
  }
  if (details?.swing) {
    if (details.reachedFinish) {
      title = details.multiplayer
        ? (details.winner != null ? ('🏁 抵达终点站！玩家 ' + (details.winner + 1) + ' 夺冠！') : '🏁 双人携手抵达终点站！')
        : '🏁 抵达终点站！高空穿梭通关！';
    } else {
      title = details.multiplayer ? '💥 全员跌落地面！GAME OVER' : '💥 跌落地面！GAME OVER';
    }
    result = (details.sceneName || '高空穿梭') + ' · ' + details.distance + ' / ' + details.targetDistance + ' 米 · 射绳 ' + details.swings + ' 次' +
      (details.rings ? ' · 光环 ' + details.rings + ' 个' : '') +
      (details.maxCombo >= 2 ? ' · 最高连荡 ×' + details.maxCombo : '');
  }
  if (details?.dodgeX) {
    if (details.multiplayer) {
      title = details.winner != null
        ? ('📸 躲避红叉胜利！玩家 ' + (details.winner + 1) + ' 笑到最后！')
        : '📸 照片判定：全员被红叉遮到了！';
      result = '共进行 ' + details.rounds + ' 局抓拍 · 最高连续躲过 ' + details.survivedRounds + ' 局';
    } else {
      title = '📸 被红叉遮到了！输了游戏';
      result = '共撑过 ' + details.survivedRounds + ' 局抓拍（第 ' + details.rounds + ' 局被 X 遮到）';
    }
  }
  if (details?.hang) {
    title = details.laps.length > 0 ? '⏱ 悬垂计时完成！' : '⏱ 悬垂计时已结束';
    result = details.laps.length > 0
      ? ('共完成 ' + details.laps.length + ' 圈 · 总成绩 ' + formatHangClock(details.totalMs) + '（已永久保存）')
      : '本场尚未记录到有效悬垂分圈';
  }
  const victory = details?.completed !== false && !(details?.duel && details.duelMode === 'cpu' && details.winner === 1);
  let celebrateBadge = '🎉 恭喜完成！';
  if (details?.duel) {
    celebrateBadge = details.tie ? '⚡🔥 势均力敌！' : (victory ? '🎉 恭喜获胜！' : '✨ 再接再厉！');
  } else if (details?.adventure) {
    celebrateBadge = details.cleared > 0 ? '🎉 恭喜完成魔法冒险！' : '✨ 再试一次！';
  } else if (details?.fishing) {
    celebrateBadge = details.totalFish > 0 ? '🎣 满载而归！' : '🌊 再钓一局！';
  } else if (details?.swing) {
    celebrateBadge = details.reachedFinish ? '🏁 恭喜抵达终点站！' : '🏙 再跃高空！';
  } else if (details?.dodgeX) {
    celebrateBadge = details.multiplayer && details.winner != null ? '📸 闪避大师获胜！' : '🚨 被红叉抓拍啦！';
  } else if (details?.hang) {
    celebrateBadge = details.laps.length > 0 ? ('⏱ 总成绩 ' + formatHangClock(details.totalMs)) : '💪 抓稳上杠再试！';
  } else if (details?.smallMagic) {
    celebrateBadge = details.mode === 'boss'
      ? (details.completed ? '☀ 恭喜讨伐烈日巨人！' : '✨ 再战海伯利安！')
      : '✨ 奇幻大法师！';
  } else if (details?.completed === true) {
    celebrateBadge = '🎉 恭喜通关！';
  } else if (details?.completed === false) {
    celebrateBadge = '✨ 精彩挑战！';
  } else if (details?.mode === 'versus' && details?.winner != null) {
    celebrateBadge = '🎉 恭喜获胜！';
  }
  overlay(title,result,[button('再玩一局',() => begin(mode),true),button('返回',setupAgain)],celebrateBadge);
  startCelebration($('celebration-fx'), {victory});
  if (gameAudio.enabled) {
    enablePlaybackAudioSession();
    gameAudio.play('finish');
  }
  if (details?.hang) {
    const scoresRoot = $('scores');
    const summaryWrap = document.createElement('div');
    summaryWrap.className = 'hang-summary';
    if (details.laps.length > 0) {
      const heading = document.createElement('div');
      heading.className = 'hang-section-title';
      heading.textContent = '本场分圈成绩（每圈从 00:00.00 起算）';
      summaryWrap.append(heading);

      const lapList = document.createElement('div');
      lapList.className = 'hang-lap-list';
      for (const lap of details.laps) {
        const row = document.createElement('div');
        row.className = 'score-row hang-lap-row';
        row.innerHTML = '<b>第 ' + lap.lap + ' 圈</b><span class="hang-mono">' + formatHangClock(lap.ms) + '</span>';
        lapList.append(row);
      }
      const totalRow = document.createElement('div');
      totalRow.className = 'score-row hang-total-row';
      totalRow.innerHTML = '<b>总成绩（共 ' + details.laps.length + ' 圈相加）</b><span class="hang-mono">' + formatHangClock(details.totalMs) + '</span>';
      lapList.append(totalRow);
      summaryWrap.append(lapList);
    }
    const histTitle = document.createElement('div');
    histTitle.className = 'hang-section-title';
    histTitle.textContent = '历史记录（最近保存，保留最近 10 次）';
    summaryWrap.append(histTitle);
    const histBox = document.createElement('div');
    histBox.className = 'hang-history-box';
    renderHangHistoryInto(histBox);
    summaryWrap.append(histBox);
    scoresRoot.append(summaryWrap);
  } else {
    scores.forEach((s,id) => {
      const row = document.createElement('div'); row.className = 'score-row';
      if (details?.duel) {
        const fighterName = id === 0 ? '玩家 1' : (details.duelMode === 'cpu' ? '电脑法师' : '玩家 2');
        row.innerHTML = '<b>' + fighterName + '</b><span>' + Number(s) + ' HP</span>';
      } else {
        row.innerHTML = '<b>玩家 ' + (id + 1) + '</b><span>' + Number(s) + ' 分</span>';
      }
      const stats = details?.stats?.[id];
      const grade = details?.grades?.[id];
      const caught = details?.catches?.[id];
      const heroStat = details?.heroStats?.[id];
      if (stats) {
        const items = document.createElement('small');
        items.textContent = '金币 ' + stats.coins + ' · ' + (details.starLabel || '星星') + ' ' + stats.stars;
        row.append(items);
      } else if (grade) {
        const items = document.createElement('small');
        items.textContent = '评级 ' + grade.grade + ' · 最高 ' + grade.maxCombo + ' 连击 · 舞动 ' + grade.moves + ' 次';
        row.append(items);
      } else if (details?.fishing && caught != null) {
        const items = document.createElement('small');
        items.textContent = '🐟 钓起 ' + caught + ' 条鱼';
        row.append(items);
      } else if (details?.swing && heroStat) {
        const items = document.createElement('small');
        items.textContent = (heroStat.survived && details.reachedFinish ? '🏁 抵达终点 · ' : '') + '射绳 ' + heroStat.swings + ' 次 · 光环 ' + heroStat.rings + ' · 最高 ' + heroStat.peakAlt + 'm';
        row.append(items);
      }
      $('scores').append(row);
    });
  }
  gestureControl.resumeAfterGame();
}
function renderHangHistoryInto(container, onChange = null) {
  container.replaceChildren();
  const records = getHangHistory();
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'hang-history-empty';
    empty.textContent = '暂无历史记录。每次点击「结束」会自动保存并记住（至少保留 5 次，最多 10 次）。';
    container.append(empty);
    return;
  }
  records.forEach((rec, idx) => {
    const card = document.createElement('div');
    card.className = 'hang-history-card';
    const head = document.createElement('div');
    head.className = 'hang-history-head';
    const title = document.createElement('strong');
    title.textContent = '#' + (idx + 1) + ' · ' + rec.endedAt;
    const right = document.createElement('div');
    right.className = 'hang-history-right';
    const total = document.createElement('span');
    total.className = 'hang-history-total';
    total.textContent = '总计 ' + formatHangClock(rec.totalMs) + '（' + rec.laps.length + ' 圈）';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'hang-history-del';
    del.textContent = '删除';
    let armed = false;
    del.onclick = () => {
      if (!armed) {
        armed = true;
        del.textContent = '确定删除';
        del.classList.add('armed');
        return;
      }
      deleteHangHistory(rec.id);
      renderHangHistoryInto(container, onChange);
      onChange?.();
    };
    right.append(total, del);
    head.append(title, right);

    const lapsWrap = document.createElement('div');
    lapsWrap.className = 'hang-history-laps';
    for (const l of rec.laps) {
      const chip = document.createElement('span');
      chip.className = 'hang-lap-chip';
      chip.textContent = '第' + l.lap + '圈 ' + formatHangClock(l.ms);
      lapsWrap.append(chip);
    }
    card.append(head, lapsWrap);
    container.append(card);
  });
}
function openHangHistoryModal() {
  const box = document.createElement('div');
  box.className = 'hang-history-modal';
  const intro = document.createElement('p');
  intro.className = 'intro';
  intro.textContent = '每次点击「结束」后会自动永久保存（最多保留最近 10 次），每圈成绩均从 00:00.00 起算，总成绩为各圈相加之和。';
  const list = document.createElement('div');
  list.className = 'hang-history-box';
  renderHangHistoryInto(list, () => {
    if (game === hangGame && phase === 'playing') buildControls();
  });
  box.append(intro, list);
  $('info-content').replaceChildren(box);
  showPanel('悬垂历史记录');
  panel.scrollTop = 0;
}
function markers(players,w,h) {
  const limbs = prefs.points === 4 ? ['leftHand','rightHand','leftFoot','rightFoot'] : ['leftHand','rightHand'];
  ctx.save();
  for (const p of players) for (const key of limbs) {
    const point = p[key]; if (!point || point.score < .45) continue;
    const x = point.x * w, y = point.y * h, radius = Math.max(8,Math.min(14,Math.min(w,h)*.024));
    ctx.fillStyle = markerPalette[p.id]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x,y,radius,0,Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#19282a'; ctx.font = 'bold ' + radius + 'px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.id + 1,x,y);
  }
  ctx.restore();
}
function drawTriadOverlay(players, w, h) {
  ctx.save();
  const radius = Math.max(10, Math.min(16, Math.min(w, h) * 0.028));
  for (const p of players) {
    const tri = p.triad;
    if (!tri) continue;
    const pts = [
      {pt: tri.a, tag: 'A', fill: '#ffac91'},
      {pt: tri.b, tag: 'B', fill: '#91d8ff'},
      {pt: tri.c, tag: 'C', fill: '#d5f75a'}
    ];
    ctx.strokeStyle = 'rgba(255,253,243,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(tri.a.x * w, tri.a.y * h);
    ctx.lineTo(tri.b.x * w, tri.b.y * h);
    ctx.lineTo(tri.c.x * w, tri.c.y * h);
    ctx.closePath();
    ctx.stroke();
    for (const {pt, tag, fill} of pts) {
      const x = pt.x * w, y = pt.y * h;
      ctx.fillStyle = fill; ctx.strokeStyle = '#19282a'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#19282a'; ctx.font = '800 ' + Math.round(radius * 1.1) + 'px system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tag, x, y + 0.5);
    }
  }
  ctx.restore();
}
function tick(now) {
  if (phase !== 'playing') return;
  const dt = lastTime ? Math.min(.2,(now-lastTime)/1000) : 0; lastTime = now; elapsed += dt;
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1,2);
  if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);}
  const isHandGame = game === smallMagicGame || game === airMusicGame;
  const players = mode === 'camera' && !isHandGame ? tracker.getPlayers() : [];
  const hands = mode === 'camera' && isHandGame ? tracker.getHands() : [];
  if (mode === 'camera') {
    if (isHandGame) {
      const label = hands.length ? '识别 ' + hands.length + ' 只手' : (game === airMusicGame ? '请伸出双手' : '请伸出手掌');
      if ($('camera-count').textContent !== label) $('camera-count').textContent = label;
    } else {
      cameraCount(players);
    }
  }
  const frame = {w,h,dt,time:elapsed,players,hands,cameraEl:mode === 'camera' ? camera : null,cameraVisible:mode === 'camera'};
  game.update(frame);
  if (phase !== 'playing') return;
  if (game === hangGame) syncHangHud();
  if (w && h) {
    ctx.setTransform(dpr,0,0,dpr,0,0);
    if (frame.cameraVisible && game !== smallMagicGame) ctx.clearRect(0,0,w,h);
    // Live Christmas Santa Hats on every visible camera player's head (AR layer right behind game FX & HUD!)
    const showLiveCameraHats = mode === 'camera' && players.length > 0 &&
      game !== runnerGame && game !== smallMagicGame && game !== airMusicGame && game !== fishingGame && game !== swingGame && game !== hangGame &&
      !(game === dodgeXGame && dodgeXGame._stateForTest?.phase === 'review');
    if (showLiveCameraHats) {
      const hatRect = game === freestyleGame
        ? computeFreestyleStageLayout(w, h, camera, true).videoRect
        : {x: 0, y: 0, w, h};
      ctx.save();
      ctx.beginPath();
      ctx.rect(hatRect.x, hatRect.y, hatRect.w, hatRect.h);
      ctx.clip();
      drawPlayerSantaHats(ctx, players, hatRect, elapsed);
      ctx.restore();
    }
    ctx.save(); game.draw(ctx,frame); ctx.restore();
    if (game === balloonGame && mode === 'camera') markers(players,w,h);
    if (game !== airMusicGame) {
      if (game !== swingGame) drawFestiveSnow(ctx, w, h, dt);
    }
  }
  raf = requestAnimationFrame(tick);
}
function pause(title,description = '准备好后继续本局。') {
  if (phase !== 'playing') return;
  gameAudio.stop();
  phase = 'paused'; cancelAnimationFrame(raf); game.pause?.(); $('pause').disabled = true;
  overlay(title,description,[button('继续游戏',resume,true),button('返回',setupAgain)]);
}
async function resume() {
  if (phase !== 'paused') return;
  if (mode === 'camera' && game !== smallMagicGame && game !== airMusicGame && game !== hangGame && !ready(tracker.getPlayers())) {
    cameraCount(tracker.getPlayers()); $('inter-desc').textContent = '请让所有玩家入镜，站稳后再点继续。'; return;
  }
  const token = revision; phase = 'resuming';
  try {
    if (gameAudio.enabled) {
      enablePlaybackAudioSession(true);
      gameAudio.unlock(true);
    }
    await game.resume?.(); if (token !== revision) return;
    lastTime = 0; phase = 'playing'; $('pause').disabled = false;
    $('intermission').hidden = true;
    if (document.hidden || panel.open) pause('游戏已暂停');
    else {
      if (gameAudio.enabled) {
        enablePlaybackAudioSession(true);
        gameAudio.unlock(true);
        if (game !== danceGame && game !== freestyleGame && game !== airMusicGame) {
          gameAudio.startBgm(roundOptions.bgm);
        }
      }
      raf = requestAnimationFrame(tick);
    }
  } catch (e) { if (token === revision) fail(e); }
}
$('pause').onclick = () => pause('游戏已暂停');
$('fullscreen').onclick = async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await stage.requestFullscreen(); }
  catch { pause('当前浏览器限制全屏','横放手机即可使用宽屏画面。'); }
};
function buildControls() {
  const root = $('controls'); root.replaceChildren(); root.hidden = true;
  if (game === airMusicGame) {
    root.classList.remove('split-controls');
    const st = airMusicGame._stateForTest;
    const curMode = st?.mode || 'strings';
    root.append(
      button('🎸 琴弦', () => input('mode:strings', 0), curMode === 'strings'),
      button('🥁 鼓组', () => input('mode:drums', 0), curMode === 'drums'),
      button('🎨 画线', () => input('mode:draw', 0), curMode === 'draw')
    );
    if (curMode === 'draw') {
      const speedLabel = DRAW_SPEED_PRESETS[st?.drawSpeed]?.label || DRAW_SPEED_PRESETS.normal.label;
      const snapOn = Boolean(st?.drawSnap);
      root.append(
        button('⏱ ' + speedLabel, () => input('cycleSpeed', 0)),
        button(snapOn ? '🧲 吸附:开' : '🧲 吸附:关', () => input('toggleSnap', 0), snapOn)
      );
    }
    root.append(
      button('✨ 预设', () => input('preset', 0)),
      button('↩ 撤销', () => input('undo', 0)),
      button('🗑 清空', () => input('clear', 0))
    );
    if (phase === 'playing') root.hidden = false;
    return;
  }
  if (game === hangGame) {
    root.classList.remove('split-controls');
    const st = hangGame._stateForTest;
    const histCount = getHangHistory().length;
    if (st?.editFrame) {
      root.append(button('✓ 锁定', () => input('editFrame', 0), true));
      const boxOn = Boolean(st?.boxZone?.enabled);
      const boxBtn = button(boxOn ? '📦 箱面:开' : '📦 箱面:关', () => input('toggleBox', 0));
      if (boxOn) boxBtn.className = 'hang-box-btn';
      root.append(boxBtn);
      root.append(button('↺ 重置', () => input('resetFrame', 0)));
      const finishBtn = button('结束', () => {
        if (phase === 'playing') hangGame.finishSession();
      });
      finishBtn.className = 'hang-finish-btn';
      root.append(finishBtn);
    } else {
      if (mode === 'demo') {
        const hangBtn = button(st?.demoHanging ? '🦶 落地' : '💪 抓杠', () => input('toggleHang', 0));
        if (st?.demoHanging) hangBtn.className = 'hang-btn-active';
        root.append(hangBtn);
        if (st?.demoHanging) {
          const pullBtn = button(st?.demoPullUp ? '⬇ 下放' : '⬆ 拉上', () => input('togglePullUp', 0));
          if (st?.demoPullUp) pullBtn.className = 'hang-btn-active';
          root.append(pullBtn);
        }
      }
      root.append(button('📐 调整门框', () => input('editFrame', 0)));
      root.append(button('📜 历史记录' + (histCount ? '(' + histCount + ')' : ''), () => openHangHistoryModal()));
      const finishBtn = button('结束', () => {
        if (phase === 'playing') hangGame.finishSession();
      });
      finishBtn.className = 'hang-finish-btn';
      root.append(finishBtn);
    }
    if (phase === 'playing') root.hidden = false;
    if (mode === 'camera') {
      if (st?.editFrame) showZoomBarLive(0);
      else if (!zoomBarPinned && zoomBar) {
        zoomBar.hidden = true;
        syncCameraZoomUI();
      }
    }
    return;
  }
  const race = twoRunnerViews();
  const duelPvp = game === duelGame && roundOptions?.duelMode === 'pvp';
  const advTwo = game === adventureGame && prefs.players === 2;
  const fishTwo = game === fishingGame && prefs.players === 2;
  const swingTwo = game === swingGame && roundOptions?.swingMode === 'coop';
  root.classList.toggle('split-controls', race || duelPvp || advTwo || fishTwo || swingTwo);
  if (mode !== 'demo') return;
  if (race || duelPvp || advTwo || fishTwo || swingTwo) {
    const padMoves = duelPvp ? ['cast','drop'] : advTwo ? ['trace'] : fishTwo ? ['pull'] : swingTwo ? ['webleft','webright'] : ['jump','duck'];
    for (let id = 0; id < 2; id++) {
      const group = document.createElement('div'); group.className = 'race-pad';
      const label = document.createElement('strong'); label.textContent = 'P' + (id + 1);
      group.append(label);
      for (const name of padMoves) {
        const control = button(actions[name], () => input(name, id));
        control.setAttribute('aria-label', '玩家 ' + (id + 1) + ' ' + actions[name]);
        group.append(control);
      }
      root.append(group);
    }
    if (advTwo) root.append(button(actions.skip, () => input('skip', 0)));
    return;
  }
  if (prefs.players > 1 && game !== duelGame && game !== smallMagicGame && game !== swingGame) {
    const picker = document.createElement('select'); picker.setAttribute('aria-label','控制玩家');
    for (let i = 0; i < prefs.players; i++) picker.add(new Option('玩家 ' + (i+1),String(i)));
    picker.onchange = () => {demoPlayer = Number(picker.value);}; root.append(picker);
  }
  const names = game === runnerGame ? ['jump','duck'] : game === danceGame ? ['hit'] : game === freestyleGame ? ['groove'] : game === duelGame ? ['cast','drop'] : game === adventureGame ? ['trace','skip'] : game === smallMagicGame ? ['cast','next','growth'] : game === fishingGame ? ['pull'] : game === swingGame ? ['webleft','webboth','webright'] : game === dodgeXGame ? ['left','right','jump','duck'] : [];
  for (const a of names) root.append(button(actions[a],() => input(a)));
}
function input(a, player = demoPlayer) {
  if (phase === 'playing' && (mode === 'demo' || game === smallMagicGame || game === airMusicGame || game === hangGame)) game.action?.(player,a);
}

// Native phone-camera style two-finger pinch-to-zoom on #screen (works while adjusting frame or playing!)
function pinchDistance() {
  const pts = [...activePointers.values()];
  if (pts.length < 2) return 0;
  return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
}
function canPinchCamera() {
  return mode === 'camera' && (phase === 'playing' || phase === 'calibrate');
}
// Block iOS Safari native page pinch-zoom over the camera stage so 2-finger pinch zooms the lens cleanly
stage.addEventListener('gesturestart', e => { if (canPinchCamera()) e.preventDefault(); }, {passive: false});
stage.addEventListener('gesturechange', e => { if (canPinchCamera()) e.preventDefault(); }, {passive: false});
canvas.addEventListener('wheel', e => {
  if (!canPinchCamera()) return;
  const allowWheel = e.ctrlKey || (game === hangGame && Boolean(hangGame._stateForTest?.editFrame));
  if (!allowWheel) return;
  e.preventDefault();
  const z = tracker.getZoomInfo();
  const step = e.deltaY < 0 ? 1.08 : 0.92;
  applyCameraZoom(z.current * step, true, 2200);
}, {passive: false});

canvas.addEventListener('pointerdown',e => {
  activePointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (canPinchCamera() && activePointers.size === 2) {
    // Cancel any active 1-finger drag cleanly before starting 2-finger camera pinch-to-zoom
    if (game === hangGame || game === airMusicGame) game.pointer?.(0.5, 0.5, 0, false, true);
    pinchState = {
      startDist: Math.max(24, pinchDistance()),
      startZoom: tracker.getZoomInfo().current
    };
    ignoreSingleUntilAllUp = true;
    showZoomBarLive(0);
    return;
  }
  if (ignoreSingleUntilAllUp || pinchState) return;
  if (phase !== 'playing') return;
  if (mode !== 'demo' && game !== smallMagicGame && game !== airMusicGame && game !== hangGame) return;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  if (game === hangGame) {
    canvas.setPointerCapture?.(e.pointerId);
    game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,0,true,false);
  }
  else if (game === airMusicGame) {
    canvas.setPointerCapture?.(e.pointerId);
    game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,true,false);
  }
  else if (game === balloonGame) game.tap((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer);
  else if (game === danceGame) input('hit');
  else if (game === freestyleGame) game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,true);
  else if (game === duelGame) game.tap((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer);
  else if (game === adventureGame) game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,true);
  else if (game === smallMagicGame) game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,true,false);
  else if (game === fishingGame) game.tap((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer);
  else if (game === swingGame) game.tap((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,0);
  else if (game === dodgeXGame) game.tap((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer);
});
canvas.addEventListener('pointermove',e => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  }
  if (pinchState && activePointers.size >= 2 && canPinchCamera()) {
    const dist = pinchDistance();
    if (dist > 12) {
      const nextZoom = pinchState.startZoom * (dist / pinchState.startDist);
      applyCameraZoom(nextZoom, true, 0);
    }
    return;
  }
  if (ignoreSingleUntilAllUp) return;
  if (phase !== 'playing') return;
  if (game === hangGame || game === airMusicGame) {
    if (e.buttons === 0 && e.pointerType === 'mouse') return;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,0,false,false);
    return;
  }
  if (mode !== 'demo') return;
  if (game !== freestyleGame && game !== adventureGame && game !== smallMagicGame && game !== dodgeXGame) return;
  if ((game === adventureGame || game === dodgeXGame) && e.buttons === 0 && e.pointerType === 'mouse') return;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,false,false);
});
function endCanvasPointer(e) {
  activePointers.delete(e.pointerId);
  if (pinchState && activePointers.size < 2) {
    pinchState = null;
    if (!shouldKeepZoomBarOpen()) showZoomBarLive(2200);
  }
  if (activePointers.size === 0 && ignoreSingleUntilAllUp) {
    ignoreSingleUntilAllUp = false;
    return;
  }
  if (ignoreSingleUntilAllUp) return;
  if (phase !== 'playing' || (game !== smallMagicGame && game !== airMusicGame && game !== hangGame)) return;
  if (mode !== 'demo' && game !== hangGame && game !== airMusicGame && !e.isPrimary) return;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  game.pointer?.((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,demoPlayer,false,true);
}
canvas.addEventListener('pointerup', endCanvasPointer);
canvas.addEventListener('pointercancel', endCanvasPointer);
window.addEventListener('keydown',e => {
  if (phase !== 'playing' || panel.open || e.repeat || e.target.tagName === 'SELECT') return;
  if (game === airMusicGame) {
    if (e.code === 'KeyM') { e.preventDefault(); input('toggleMode', 0); return; }
    if (e.code === 'KeyP') { e.preventDefault(); input('preset', 0); return; }
    if (e.code === 'KeyZ') { e.preventDefault(); input('undo', 0); return; }
    if (e.code === 'KeyC') { e.preventDefault(); input('clear', 0); return; }
    if (e.key >= '1' && e.key <= '9') { e.preventDefault(); input('play:' + (Number(e.key) - 1), 0); return; }
    if (e.key === '0') { e.preventDefault(); input('play:9', 0); return; }
  }
  if (mode === 'demo' && game === hangGame) {
    if (e.key === ' ' || e.key === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); input('toggleHang', 0); return; }
  }
  if (mode === 'demo' && twoRunnerViews()) {
    const p1 = {KeyA:'left',KeyW:'jump',KeyS:'duck',KeyD:'right'}[e.code];
    const p2 = {ArrowLeft:'left',ArrowUp:'jump',ArrowDown:'duck',ArrowRight:'right'}[e.key];
    if (p1 || p2) { e.preventDefault(); input(p1 || p2, p1 ? 0 : 1); return; }
  }
  if (mode === 'demo' && game === adventureGame && prefs.players === 2) {
    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyD') { e.preventDefault(); input('trace', 0); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); input('trace', 1); return; }
  }
  if (mode === 'demo' && game === fishingGame && prefs.players === 2) {
    if (e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyD') { e.preventDefault(); input('pull', 0); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); input('pull', 1); return; }
  }
  if (mode === 'demo' && game === swingGame) {
    if (roundOptions?.swingMode === 'coop') {
      const p1 = {KeyA:'webleft',KeyQ:'webleft',KeyD:'webright',KeyE:'webright',KeyW:'webboth'}[e.code];
      const p2 = {ArrowLeft:'webleft',ArrowRight:'webright',ArrowUp:'webboth'}[e.key];
      if (p1 || p2) { e.preventDefault(); input(p1 || p2, p1 ? 0 : 1); return; }
    } else {
      if (e.code === 'KeyA' || e.code === 'KeyQ' || e.key === 'ArrowLeft') { e.preventDefault(); input('webleft', 0); return; }
      if (e.code === 'KeyD' || e.code === 'KeyE' || e.key === 'ArrowRight') { e.preventDefault(); input('webright', 0); return; }
      if (e.code === 'KeyW' || e.key === 'ArrowUp' || e.key === ' ') { e.preventDefault(); input('webboth', 0); return; }
    }
  }
  if (mode === 'demo' && game === duelGame) {
    if (roundOptions?.duelMode === 'pvp') {
      const p1 = {KeyW:'cast',KeyA:'cast',KeyD:'cast',KeyF:'cast',KeyS:'drop'}[e.code];
      const p2 = {ArrowUp:'cast',ArrowLeft:'cast',ArrowRight:'cast',ArrowDown:'drop'}[e.key];
      if (p1 || p2) { e.preventDefault(); input(p1 || p2, p1 ? 0 : 1); return; }
    } else {
      const a = {KeyW:'cast',KeyA:'cast',KeyD:'cast',KeyS:'drop'}[e.code]
        || {ArrowUp:'cast',' ':'cast',ArrowDown:'drop'}[e.key];
      if (a) { e.preventDefault(); input(a, 0); return; }
    }
  }
  if (game === smallMagicGame) {
    if (e.key >= '1' && e.key <= '6') { e.preventDefault(); input('spell:' + (Number(e.key) - 1), 0); return; }
    if (e.code === 'KeyR') { e.preventDefault(); input('growth', 0); return; }
    if (mode === 'demo') {
      if (e.code === 'KeyA' || e.key === 'ArrowLeft') { e.preventDefault(); input('left', 0); return; }
      if (e.code === 'KeyD' || e.key === 'ArrowRight') { e.preventDefault(); input('right', 0); return; }
      if (e.key === ' ') { e.preventDefault(); input('cast', 0); return; }
    }
  }
  const a = {ArrowLeft:'left',ArrowRight:'right',ArrowUp:game === fishingGame ? 'pull' : 'jump',ArrowDown:'duck',' ':game === danceGame ? 'hit' : game === freestyleGame ? 'groove' : game === adventureGame ? 'trace' : game === fishingGame ? 'pull' : 'jump'}[e.key]
    || (game === fishingGame && e.code === 'KeyW' ? 'pull' : null);
  if (a && mode === 'demo') {e.preventDefault(); input(a);}
  if (e.key === 'Escape') pause('游戏已暂停');
});
document.addEventListener('visibilitychange',() => { if (document.hidden && phase === 'playing') pause('游戏已暂停'); });
window.addEventListener('pagehide',() => {
  if (phase === 'musicremote') closeMusicRemote();
  else if (phase === 'giftwheel') closeGiftWheel();
  else if (phase !== 'lobby') lobby();
});

// Direct URL deep-link support for Music Remote QR scanning (e.g. ?mode=remote&room=4829) & Gift Wheel (?game=giftwheel)
const mrUrlParams = parseMusicRemoteUrl(location.search);
if (mrUrlParams.autoOpen) {
  const mrIndex = games.findIndex(g => g.id === 'musicremote');
  if (mrIndex >= 0) previewGame(mrIndex);
  openMusicRemote({initialRole: mrUrlParams.role, initialRoom: mrUrlParams.room});
} else {
  const gwParam = (new URLSearchParams(location.search).get('game') || '').toLowerCase();
  if (gwParam === 'giftwheel' || gwParam === 'gift-wheel') {
    const gwIndex = games.findIndex(g => g.id === 'giftwheel');
    if (gwIndex >= 0) previewGame(gwIndex);
    openGiftWheel();
  }
}

// Register lightweight MediaPipe-only Service Worker so 9.2MB WASM & .task models load from local
// disk cache on repeat visits, and warm up the Pose model silently once the lobby finishes painting.
if (globalThis.isSecureContext) {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js?v=3', {scope: './'}).catch(() => {});
  }
  const startIdlePreload = () => {
    if (phase !== 'lobby' || navigator.connection?.saveData) return;
    tracker.preload('pose', prefs.players || 1);
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(startIdlePreload, {timeout: 1800});
  } else {
    setTimeout(startIdlePreload, 750);
  }
}



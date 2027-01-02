import {balloonPalette} from './arcade.js?v=3';
import {gameAudio, nurserySongList} from './sound.js?v=17';
import {listSongs, onLibraryChange, onTrimChange} from './song-library.js?v=9';
import {mountSongListUI} from './song-list-ui.js?v=9';
import {getHangHistory, deleteHangHistory, formatHangClock} from './hang.js?v=7';

const storageKey = 'motion-arcade-game-options-v1';
const paletteKeys = balloonPalette.map(color => color.key);
const bgmChoices = ['auto', ...nurserySongList.map(song => song.key), 'off'];

function loadPreferences() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch { /* Storage may be unavailable in private browsing. */ }

  const playerColors = [];
  for (let player = 0; player < 4; player++) {
    const key = saved?.playerColors?.[player];
    playerColors.push(paletteKeys.includes(key) && !playerColors.includes(key)
      ? key : paletteKeys.find(candidate => !playerColors.includes(candidate)));
  }
  const runnerEnv = ['sky', 'forest', 'ocean', 'minion', 'meadow', 'vpcg_valley', 'vpcg_dark', 'vpcg_frost', 'vpcg_lava'].includes(saved?.runnerEnv) ? saved.runnerEnv : 'meadow';
  const savedBgm = typeof saved?.bgm === 'string' ? saved.bgm : '';
  const bgm = (bgmChoices.includes(savedBgm) || savedBgm.startsWith('cloud:')) ? savedBgm : 'auto';
  const skin = ['balloon', 'bubble', 'minion'].includes(saved?.skin) ? saved.skin : 'balloon';
  const duelMode = saved?.duelMode === 'pvp' ? 'pvp' : 'cpu';
  const duelDifficulty = ['easy', 'normal', 'hard'].includes(saved?.duelDifficulty) ? saved.duelDifficulty : 'normal';
  const smallMagicMode = saved?.smallMagicMode === 'boss' ? 'boss' : 'sandbox';
  const smallMagicDifficulty = ['easy', 'normal', 'hard'].includes(saved?.smallMagicDifficulty) ? saved.smallMagicDifficulty : 'normal';
  const swingMode = saved?.swingMode === 'coop' ? 'coop' : 'solo';
  const swingEnv = ['city', 'forest', 'canyon', 'clouds', 'vpcg_valley', 'vpcg_dark', 'vpcg_frost', 'vpcg_lava'].includes(saved?.swingEnv) ? saved.swingEnv : 'city';
  const swingDistance = ['5000', '7000', '9000'].includes(String(saved?.swingDistance)) ? String(saved.swingDistance) : '5000';
  const hangSensitivity = ['relaxed', 'normal', 'strict'].includes(saved?.hangSensitivity) ? saved.hangSensitivity : 'normal';
  const hangBoxStopSec = ['1', '1.5', '2', '3'].includes(String(saved?.hangBoxStopSec)) ? String(saved.hangBoxStopSec) : '1.5';
  const airMusicMode = ['strings', 'drums', 'draw'].includes(saved?.airMusicMode) ? saved.airMusicMode : 'strings';
  const airMusicScale = ['strings7', 'strings8', 'strings10', 'pentatonic', 'major', 'chromatic'].includes(saved?.airMusicScale) ? saved.airMusicScale : 'strings8';
  const airMusicTimbre = ['harp', 'guitar', 'synth'].includes(saved?.airMusicTimbre) ? saved.airMusicTimbre : 'harp';
  const airMusicDrawSpeed = ['slow', 'normal', 'fast'].includes(saved?.airMusicDrawSpeed) ? saved.airMusicDrawSpeed : 'normal';
  const airMusicDrawSnap = saved?.airMusicDrawSnap === true;
  return {
    skin,
    colorChallenge: saved?.colorChallenge === true,
    playerColors,
    runnerMode: saved?.runnerMode === 'versus' ? 'versus' : 'cooperative',
    runnerEnv,
    duelMode,
    duelDifficulty,
    smallMagicMode,
    smallMagicDifficulty,
    swingMode,
    swingEnv,
    swingDistance,
    hangSensitivity,
    hangBoxStopSec,
    airMusicMode,
    airMusicScale,
    airMusicTimbre,
    airMusicDrawSpeed,
    airMusicDrawSnap,
    bgm
  };
}

export function mountGameOptions(container, {onOptionChange} = {}) {
  const preferences = loadPreferences();
  let activeGame = '', count = 1;
  let cloudSongs = [];
  const root = document.createElement('div');
  root.className = 'game-options';
  const christmasButtons = nurserySongList
    .filter(song => song.christmas)
    .map(song => `<button type="button" data-choice="${song.key}">${song.label}</button>`)
    .join('');
  const songButtons = nurserySongList
    .filter(song => !song.christmas)
    .map(song => `<button type="button" data-choice="${song.key}">${song.label}</button>`)
    .join('');
  root.innerHTML = `
    <fieldset data-setting="skin">
      <legend>目标外观</legend>
      <div class="segments">
        <button type="button" data-choice="balloon">气球</button>
        <button type="button" data-choice="bubble">透明泡泡</button>
        <button type="button" data-choice="minion">小黄人 Minion</button>
      </div>
    </fieldset>
    <fieldset data-setting="colorChallenge">
      <legend>多人玩法</legend>
      <div class="segments">
        <button type="button" data-choice="false">自由击破</button>
        <button type="button" data-choice="true">指定颜色</button>
      </div>
    </fieldset>
    <fieldset class="go-assignments">
      <legend>玩家颜色</legend>
      <p class="go-help">击中自己的颜色 +10 分，击中其他颜色 −5 分。选择他人的颜色可与对方互换。</p>
      <div class="go-player-grid"></div>
    </fieldset>
    <fieldset data-setting="runnerEnv">
      <legend>跑酷环境（含 Vision PCG 3D 世界）</legend>
      <div class="segments">
        <button type="button" data-choice="meadow">奇幻草原</button>
        <button type="button" data-choice="sky">天空</button>
        <button type="button" data-choice="forest">森林</button>
        <button type="button" data-choice="ocean">海洋</button>
        <button type="button" data-choice="minion">小黄人</button>
        <button type="button" data-choice="vpcg_valley">🌲 3D森林山谷</button>
        <button type="button" data-choice="vpcg_dark">🌙 3D幽暗森林</button>
        <button type="button" data-choice="vpcg_frost">❄️ 3D极光雪峰</button>
        <button type="button" data-choice="vpcg_lava">🌋 3D熔岩火山</button>
      </div>
    </fieldset>
    <fieldset data-setting="runnerMode">
      <legend>双人跑酷模式</legend>
      <div class="segments">
        <button type="button" data-choice="cooperative">合作闯关</button>
        <button type="button" data-choice="versus">双人对战</button>
      </div>
    </fieldset>
    <fieldset data-setting="duelMode">
      <legend>魔法对决模式</legend>
      <div class="segments">
        <button type="button" data-choice="cpu">人机对决（1P vs 电脑）</button>
        <button type="button" data-choice="pvp">双人对决（1P vs 2P）</button>
      </div>
    </fieldset>
    <fieldset data-setting="duelDifficulty">
      <legend>电脑难度</legend>
      <div class="segments">
        <button type="button" data-choice="easy">容易</button>
        <button type="button" data-choice="normal">中等</button>
        <button type="button" data-choice="hard">困难</button>
      </div>
    </fieldset>
    <fieldset data-setting="smallMagicMode">
      <legend>奇幻魔法模式</legend>
      <div class="segments">
        <button type="button" data-choice="sandbox">草原沙盒（自由破坏与复苏）</button>
        <button type="button" data-choice="boss">烈日巨人 Boss 战</button>
      </div>
    </fieldset>
    <fieldset data-setting="smallMagicDifficulty">
      <legend>Boss 难度</legend>
      <div class="segments">
        <button type="button" data-choice="easy">容易</button>
        <button type="button" data-choice="normal">中等</button>
        <button type="button" data-choice="hard">困难</button>
      </div>
    </fieldset>
    <fieldset data-setting="swingMode">
      <legend>高空穿梭人数</legend>
      <div class="segments">
        <button type="button" data-choice="solo">单人穿梭（1P）</button>
        <button type="button" data-choice="coop">双人同屏（1P + 2P）</button>
      </div>
    </fieldset>
    <fieldset data-setting="swingEnv">
      <legend>穿梭场景（含 Vision PCG 3D 世界）</legend>
      <div class="segments">
        <button type="button" data-choice="city">高楼大厦</button>
        <button type="button" data-choice="forest">森林</button>
        <button type="button" data-choice="canyon">峡谷河上</button>
        <button type="button" data-choice="clouds">云上</button>
        <button type="button" data-choice="vpcg_valley">🌲 3D森林山谷</button>
        <button type="button" data-choice="vpcg_dark">🌙 3D幽暗森林</button>
        <button type="button" data-choice="vpcg_frost">❄️ 3D极光雪峰</button>
        <button type="button" data-choice="vpcg_lava">🌋 3D熔岩火山</button>
      </div>
    </fieldset>
    <fieldset data-setting="swingDistance">
      <legend>终点站距离</legend>
      <div class="segments">
        <button type="button" data-choice="5000">5000m</button>
        <button type="button" data-choice="7000">7000m</button>
        <button type="button" data-choice="9000">9000m</button>
      </div>
    </fieldset>
    <fieldset data-setting="hangSensitivity">
      <legend>离地判定灵敏度</legend>
      <div class="segments">
        <button type="button" data-choice="relaxed">宽松（微离地即计时）</button>
        <button type="button" data-choice="normal">标准（推荐）</button>
        <button type="button" data-choice="strict">严格（明显悬空）</button>
      </div>
    </fieldset>
    <fieldset data-setting="hangBoxStopSec">
      <legend>踩箱停表时长（防摇晃误停）</legend>
      <div class="segments">
        <button type="button" data-choice="1">1 秒</button>
        <button type="button" data-choice="1.5">1.5 秒（推荐）</button>
        <button type="button" data-choice="2">2 秒</button>
        <button type="button" data-choice="3">3 秒</button>
      </div>
    </fieldset>
    <fieldset class="go-hang-history" hidden>
      <legend>历史记录（最近保存，含各分圈）</legend>
      <div class="go-hang-history-list"></div>
    </fieldset>
    <fieldset data-setting="airMusicMode">
      <legend>空气音乐默认模式（游玩中也可一键切换）</legend>
      <div class="segments">
        <button type="button" data-choice="strings">🎸 空气琴弦（捏合拉线弹奏）</button>
        <button type="button" data-choice="drums">🥁 空气鼓组（上 1/3 碟 · 下 2/3 鼓）</button>
        <button type="button" data-choice="draw">🎨 旋律画线（扫线按 10 弦发声）</button>
      </div>
    </fieldset>
    <fieldset data-setting="airMusicScale">
      <legend>琴弦弦数 / 音阶配置</legend>
      <div class="segments">
        <button type="button" data-choice="strings7">7根弦（C4 D4 E4 F4 G4 A4 B4）</button>
        <button type="button" data-choice="strings8">8根弦（C4 D4 E4 F4 G4 A4 B4 C5）</button>
        <button type="button" data-choice="strings10">10根弦（G3 A3 C4 D4 E4 F4 G4 A4 B4 C5）</button>
        <button type="button" data-choice="pentatonic">五声音阶（不跑调）</button>
        <button type="button" data-choice="major">C 大调音阶</button>
        <button type="button" data-choice="chromatic">半音阶</button>
      </div>
    </fieldset>
    <fieldset data-setting="airMusicTimbre">
      <legend>琴弦音色</legend>
      <div class="segments">
        <button type="button" data-choice="harp">竖琴拨弦</button>
        <button type="button" data-choice="guitar">木吉他</button>
        <button type="button" data-choice="synth">电子合成</button>
      </div>
    </fieldset>
    <fieldset data-setting="airMusicDrawSpeed">
      <legend>旋律画线扫线速度（从左到右一圈）</legend>
      <div class="segments">
        <button type="button" data-choice="slow">慢 8s</button>
        <button type="button" data-choice="normal">中 6s（推荐）</button>
        <button type="button" data-choice="fast">快 4s</button>
      </div>
    </fieldset>
    <fieldset data-setting="airMusicDrawSnap">
      <legend>旋律画线音轨吸附（更易画出准确音高）</legend>
      <div class="segments">
        <button type="button" data-choice="false">关闭（完全自由曲线）</button>
        <button type="button" data-choice="true">开启（轻吸至 10 弦中心）</button>
      </div>
    </fieldset>
    <fieldset data-setting="bgm">
      <legend>背景音乐</legend>
      <div class="segments go-bgm-modes">
        <button type="button" data-choice="auto">轮播音乐（${nurserySongList.length} 首）</button>
        <button type="button" data-choice="off">关闭</button>
      </div>
      <div class="go-cloud-wrap" hidden>
        <div class="go-cloud-title">☁ 云端共享歌单（长按歌曲可拖动排序）</div>
        <div class="go-cloud-grid"></div>
        <p class="go-cloud-notice" role="status"></p>
      </div>
      <div class="go-nursery-title">🎄 圣诞节歌曲</div>
      <div class="segments go-bgm-grid">
        ${christmasButtons}
      </div>
      <div class="go-nursery-title">🎵 内置童歌</div>
      <div class="segments go-bgm-grid">
        ${songButtons}
      </div>
    </fieldset>`;
  container.replaceChildren(root);

  const assignments = root.querySelector('.go-assignments');
  const grid = root.querySelector('.go-player-grid');
  const hangHistoryWrap = root.querySelector('.go-hang-history');
  const hangHistoryList = root.querySelector('.go-hang-history-list');
  const cloudWrap = root.querySelector('.go-cloud-wrap');
  const cloudGrid = root.querySelector('.go-cloud-grid');
  const cloudNotice = root.querySelector('.go-cloud-notice');

  const cloudListUI = mountSongListUI(cloudGrid, {
    onNotify(msg) { cloudNotice.textContent = msg; },
    onSelect(item) {
      preferences.bgm = 'cloud:' + item.id;
      saveAndRefresh();
      cloudNotice.textContent = `已选背景音乐：「${item.name}」`;
      gameAudio.previewBgm(preferences.bgm);
    },
    onRenamed() { refreshCloudSongs(); },
    onDeleted(id) {
      if (preferences.bgm === 'cloud:' + id) {
        preferences.bgm = 'auto';
        gameAudio.stop();
        saveAndRefresh();
      }
      refreshCloudSongs();
    }
  });

  async function refreshCloudSongs() {
    cloudSongs = await listSongs().catch(() => []);
    if (preferences.bgm.startsWith('cloud:') && cloudSongs.length) {
      const id = preferences.bgm.slice(6);
      if (!cloudSongs.some(s => s.id === id)) {
        preferences.bgm = 'auto';
        try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {}
      }
    }
    updateCloudUI();
  }

  function updateCloudUI() {
    cloudWrap.hidden = cloudSongs.length === 0;
    const activeCloudId = preferences.bgm.startsWith('cloud:') ? preferences.bgm.slice(6) : '';
    cloudListUI.update(cloudSongs, activeCloudId);
  }

  onLibraryChange(() => { refreshCloudSongs(); });
  onTrimChange(() => { updateCloudUI(); });

  const pickers = preferences.playerColors.map((_, player) => {
    const label = document.createElement('label');
    label.className = 'go-player';
    const title = document.createElement('span');
    title.textContent = '玩家 ' + (player + 1);
    const swatch = document.createElement('i');
    swatch.setAttribute('aria-hidden', 'true');
    const select = document.createElement('select');
    select.setAttribute('aria-label', title.textContent + '的目标颜色');
    for (const color of balloonPalette) select.add(new Option(color.name, color.key));
    select.addEventListener('change', () => {
      const other = preferences.playerColors.indexOf(select.value);
      if (other !== -1) preferences.playerColors[other] = preferences.playerColors[player];
      preferences.playerColors[player] = select.value;
      saveAndRefresh();
    });
    label.append(title, swatch, select);
    grid.append(label);
    return {label, swatch, select};
  });

  root.addEventListener('click', event => {
    const button = event.target.closest('button[data-choice]');
    if (!button) return;
    const key = button.closest('fieldset').dataset.setting;
    preferences[key] = (key === 'colorChallenge' || key === 'airMusicDrawSnap')
      ? button.dataset.choice === 'true'
      : button.dataset.choice;
    saveAndRefresh();
    onOptionChange?.(key, preferences[key]);
    if (key === 'bgm') {
      cloudNotice.textContent = '';
      if (preferences.bgm === 'off') gameAudio.stop();
      else gameAudio.previewBgm(preferences.bgm);
    }
  });

  function saveAndRefresh() {
    try { localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {}
    render(activeGame, count);
  }

  function renderHangHistoryPreview() {
    if (!hangHistoryList) return;
    const records = getHangHistory();
    hangHistoryList.replaceChildren();
    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'go-help';
      empty.textContent = '暂无历史记录。每次点击「结束并保存」后会自动永久记住（保留最近 10 次，含全部独立分圈）。';
      hangHistoryList.append(empty);
      return;
    }
    records.forEach((rec, idx) => {
      const card = document.createElement('div');
      card.className = 'hang-history-card';
      const head = document.createElement('div');
      head.className = 'hang-history-head';
      const title = document.createElement('strong');
      title.textContent = `#${idx + 1} · ${rec.endedAt}`;
      const right = document.createElement('div');
      right.className = 'hang-history-right';
      const total = document.createElement('span');
      total.className = 'hang-history-total';
      total.textContent = `总计 ${formatHangClock(rec.totalMs)}（${rec.laps.length} 圈）`;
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
        renderHangHistoryPreview();
      };
      right.append(total, del);
      head.append(title, right);

      const lapsWrap = document.createElement('div');
      lapsWrap.className = 'hang-history-laps';
      for (const l of rec.laps) {
        const chip = document.createElement('span');
        chip.className = 'hang-lap-chip';
        chip.textContent = `第${l.lap}圈 ${formatHangClock(l.ms)}`;
        lapsWrap.append(chip);
      }
      card.append(head, lapsWrap);
      hangHistoryList.append(card);
    });
  }

  function values() {
    const balloon = activeGame === 'balloon';
    const challenge = balloon && count >= 2 && preferences.colorChallenge;
    return {
      skin: balloon ? preferences.skin : 'balloon',
      colorChallenge: challenge,
      playerColors: challenge ? preferences.playerColors.slice(0, count) : [],
      runnerMode: activeGame === 'runner' && count === 2 ? preferences.runnerMode : 'cooperative',
      runnerEnv: preferences.runnerEnv,
      duelMode: preferences.duelMode,
      duelDifficulty: preferences.duelDifficulty,
      smallMagicMode: preferences.smallMagicMode,
      smallMagicDifficulty: preferences.smallMagicDifficulty,
      swingMode: preferences.swingMode,
      swingEnv: preferences.swingEnv,
      swingDistance: Number(preferences.swingDistance) || 5000,
      hangSensitivity: preferences.hangSensitivity,
      hangBoxStopSec: Number(preferences.hangBoxStopSec) || 1.5,
      airMusicMode: preferences.airMusicMode,
      airMusicScale: preferences.airMusicScale,
      airMusicTimbre: preferences.airMusicTimbre,
      airMusicDrawSpeed: preferences.airMusicDrawSpeed,
      airMusicDrawSnap: preferences.airMusicDrawSnap,
      bgm: preferences.bgm
    };
  }

  function render(gameId, players) {
    activeGame = gameId;
    count = Math.max(1, Math.min(4, Math.trunc(Number(players)) || 1));
    const balloon = gameId === 'balloon';
    const runner = gameId === 'runner';
    const duel = gameId === 'duel';
    const adventure = gameId === 'adventure';
    const smallMagic = gameId === 'smallmagic';
    const fishing = gameId === 'fishing';
    const swing = gameId === 'swing';
    const dodgex = gameId === 'dodgex';
    const hang = gameId === 'hang';
    const airMusic = gameId === 'airmusic';
    const pairedRun = runner && count === 2;
    root.hidden = !balloon && !runner && !duel && !adventure && !smallMagic && !fishing && !swing && !dodgex && !hang && !airMusic;
    root.querySelector('[data-setting=skin]').hidden = !balloon;
    root.querySelector('[data-setting=colorChallenge]').hidden = !balloon || count < 2;
    root.querySelector('[data-setting=runnerEnv]').hidden = !runner;
    root.querySelector('[data-setting=runnerMode]').hidden = !pairedRun;
    root.querySelector('[data-setting=duelMode]').hidden = !duel;
    root.querySelector('[data-setting=duelDifficulty]').hidden = !duel || preferences.duelMode !== 'cpu';
    root.querySelector('[data-setting=smallMagicMode]').hidden = !smallMagic;
    root.querySelector('[data-setting=smallMagicDifficulty]').hidden = !smallMagic || preferences.smallMagicMode !== 'boss';
    root.querySelector('[data-setting=swingMode]').hidden = !swing;
    root.querySelector('[data-setting=swingEnv]').hidden = !swing;
    root.querySelector('[data-setting=swingDistance]').hidden = !swing;
    root.querySelector('[data-setting=hangSensitivity]').hidden = !hang;
    root.querySelector('[data-setting=hangBoxStopSec]').hidden = !hang;
    root.querySelector('[data-setting=airMusicMode]').hidden = !airMusic;
    root.querySelector('[data-setting=airMusicScale]').hidden = !airMusic;
    root.querySelector('[data-setting=airMusicTimbre]').hidden = !airMusic;
    root.querySelector('[data-setting=airMusicDrawSpeed]').hidden = !airMusic || preferences.airMusicMode !== 'draw';
    root.querySelector('[data-setting=airMusicDrawSnap]').hidden = !airMusic || preferences.airMusicMode !== 'draw';
    if (hangHistoryWrap) hangHistoryWrap.hidden = !hang;
    if (hang) renderHangHistoryPreview();
    root.querySelector('[data-setting=bgm]').hidden = !balloon && !runner && !duel && !adventure && !smallMagic && !fishing && !swing && !dodgex && !hang;
    assignments.hidden = !values().colorChallenge;
    for (const group of root.querySelectorAll('[data-setting]')) {
      const selected = String(preferences[group.dataset.setting]);
      for (const b of group.querySelectorAll('[data-choice]')) {
        b.setAttribute('aria-pressed', String(b.dataset.choice === selected));
      }
    }
    updateCloudUI();
    pickers.forEach(({label, swatch, select}, player) => {
      label.hidden = player >= count;
      select.disabled = assignments.hidden || label.hidden;
      select.value = preferences.playerColors[player];
      swatch.style.backgroundColor = balloonPalette.find(color => color.key === select.value).color;
    });
  }

  render(activeGame, count);
  refreshCloudSongs();
  return {render, values, refreshCloudSongs};
}

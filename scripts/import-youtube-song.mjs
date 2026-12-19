#!/usr/bin/env node
// Download audio from one or more YouTube URLs as 192 kbps MP3 and upload directly
// into the Motion Arcade Supabase cloud song library (songs Storage bucket + public.songs).
//
// Usage:
//   node scripts/import-youtube-song.mjs <youtube-url> [url2 ...]
//     [--name "自定义歌名"] [--start <sec>] [--end <sec>] [--bitrate 192k] [--force] [--dry-run]
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

export const SUPABASE_URL = 'https://zohbwabkehyqdcwwoblf.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_exVrDA0ZjvvP38o0T_B7pA_EWe4WwfE';
export const BUCKET = 'songs';
export const DEFAULT_BITRATE = '192k';
export const MAX_BYTES = 25 * 1024 * 1024;

const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be'
]);

export function isValidYoutubeUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (!ALLOWED_YT_HOSTS.has(url.hostname.toLowerCase())) return false;
  if (url.hostname.toLowerCase().endsWith('youtu.be')) {
    return url.pathname.replace(/^\/+/, '').length >= 6;
  }
  if (url.pathname === '/watch') {
    return Boolean(url.searchParams.get('v'));
  }
  return /^\/(shorts|live|embed)\/[A-Za-z0-9_-]{6,}/.test(url.pathname);
}

export function sanitizeSongTitle(title) {
  return String(title || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 140);
}

export function parseCliArgs(argv) {
  const opts = {
    urls: [],
    name: '',
    start: null,
    end: null,
    bitrate: DEFAULT_BITRATE,
    force: false,
    dryRun: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--name' && i + 1 < argv.length) {
      opts.name = argv[++i];
    } else if (arg === '--start' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n < 0) throw new Error('--start 必须是非负秒数');
      opts.start = n;
    } else if (arg === '--end' && i + 1 < argv.length) {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n <= 0) throw new Error('--end 必须是正秒数');
      opts.end = n;
    } else if (arg === '--bitrate' && i + 1 < argv.length) {
      const br = String(argv[++i]).trim().toLowerCase();
      if (!/^\d{2,3}k$/.test(br)) throw new Error('--bitrate 格式应为如 128k / 192k / 256k');
      opts.bitrate = br;
    } else if (arg.startsWith('-')) {
      throw new Error(`未知参数: ${arg}`);
    } else {
      opts.urls.push(arg.trim());
    }
  }
  if (opts.start != null && opts.end != null && opts.end <= opts.start) {
    throw new Error('--end 必须大于 --start');
  }
  if (opts.name && opts.urls.length > 1) {
    throw new Error('一次导入多条链接时不能共用同一个 --name，请逐条指定或省略 --name 自动使用视频标题');
  }
  return opts;
}

export function buildSongRecord({name, duration, now = Date.now(), rand = Math.random().toString(36).slice(2, 7)}) {
  const cleanName = sanitizeSongTitle(name);
  if (!cleanName) throw new Error('歌曲名称不能为空');
  const safeDuration = Number(duration);
  if (!Number.isFinite(safeDuration) || safeDuration <= 0.15) {
    throw new Error('无法读取有效音频时长');
  }
  const id = `song-${now}-${rand}`;
  const storagePath = `${id}.mp3`;
  return {
    id,
    name: cleanName,
    storage_path: storagePath,
    mime_type: 'audio/mpeg',
    duration: Number(safeDuration.toFixed(6)),
    publicUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURIComponent(storagePath)}`
  };
}

function checkTools() {
  for (const [bin, flag] of [['yt-dlp', '--version'], ['ffmpeg', '-version'], ['ffprobe', '-version']]) {
    try {
      execFileSync(bin, [flag], {stdio: 'pipe'});
    } catch {
      throw new Error(`缺少必需工具 ${bin}，请先安装 yt-dlp 和 ffmpeg`);
    }
  }
}

async function fetchExistingSongs() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/songs?select=id,name&order=created_at.desc`, {
    headers: {apikey: SUPABASE_KEY}
  });
  if (!res.ok) throw new Error(`读取云端歌单失败 (${res.status})`);
  return res.json();
}

function probeDurationSeconds(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath
  ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  const sec = Number(out);
  if (!Number.isFinite(sec) || sec <= 0.15) {
    throw new Error(`ffprobe 无法读取音频时长: ${out || '(empty)'}`);
  }
  return sec;
}

function downloadAsMp3(url, tmpDir, {bitrate, start, end}) {
  const outTpl = path.join(tmpDir, 'track.%(ext)s');
  const ytArgs = [
    '--js-runtimes', 'node',
    '--no-playlist',
    '--no-warnings',
    '--write-info-json',
    '-x',
    '--audio-format', 'mp3',
    '--audio-quality', bitrate.toUpperCase(),
    '-o', outTpl,
    url
  ];
  try {
    execFileSync('yt-dlp', ytArgs, {stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8'});
  } catch (err) {
    const stderr = String(err?.stderr || err?.message || '').trim();
    if (/403:\s*Forbidden|Sign in to confirm/i.test(stderr)) {
      throw new Error('YouTube 拒绝了当前云端机房 IP 的音频下载请求（HTTP 403）。请在你的家用电脑/本地网络运行本脚本，或直接把音频文件发给我入库。');
    }
    throw new Error(`yt-dlp 下载失败：${stderr.split('\n').slice(-4).join(' | ')}`);
  }

  let mp3Path = path.join(tmpDir, 'track.mp3');
  if (!fs.existsSync(mp3Path)) {
    const found = fs.readdirSync(tmpDir).find(f => f.endsWith('.mp3'));
    if (!found) throw new Error('yt-dlp 未输出 MP3 文件');
    mp3Path = path.join(tmpDir, found);
  }

  let title = '';
  const infoFile = fs.readdirSync(tmpDir).find(f => f.endsWith('.info.json'));
  if (infoFile) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, infoFile), 'utf8'));
      title = meta.title || meta.fulltitle || '';
    } catch {}
  }

  return finalizeMp3(mp3Path, title, tmpDir, {bitrate, start, end});
}

function transcodeLocalAudio(filePath, tmpDir, {bitrate, start, end}) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(`找不到本地音频文件: ${filePath}`);
  const title = path.basename(abs).replace(/\.[^.]+$/, '');
  const outPath = path.join(tmpDir, 'local.mp3');
  const ffArgs = ['-y', '-i', abs];
  if (start != null) ffArgs.push('-ss', String(start));
  if (end != null) ffArgs.push('-to', String(end));
  ffArgs.push('-vn', '-acodec', 'libmp3lame', '-b:a', bitrate, outPath);
  execFileSync('ffmpeg', ffArgs, {stdio: ['ignore', 'pipe', 'pipe']});
  return finalizeMp3(outPath, title, tmpDir, {bitrate, start: null, end: null});
}

function finalizeMp3(mp3Path, title, tmpDir, {bitrate, start, end}) {
  let finalPath = mp3Path;
  if (start != null || end != null) {
    const trimmedPath = path.join(tmpDir, 'trimmed.mp3');
    const ffArgs = ['-y', '-i', mp3Path];
    if (start != null) ffArgs.push('-ss', String(start));
    if (end != null) ffArgs.push('-to', String(end));
    ffArgs.push('-vn', '-acodec', 'libmp3lame', '-b:a', bitrate, trimmedPath);
    execFileSync('ffmpeg', ffArgs, {stdio: ['ignore', 'pipe', 'pipe']});
    finalPath = trimmedPath;
  }

  const duration = probeDurationSeconds(finalPath);
  const bytes = fs.readFileSync(finalPath);
  if (bytes.byteLength > MAX_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(2);
    throw new Error(`音频体积 ${mb} MB 超过 25 MB 云端上限，请用 --start/--end 裁剪或降低 --bitrate`);
  }
  return {title, duration, bytes};
}

async function uploadToSupabase(record, bytes) {
  const storageUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${encodeURIComponent(record.storage_path)}`;
  const upRes = await fetch(storageUrl, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': record.mime_type,
      'x-upsert': 'true'
    },
    body: bytes
  });
  if (!upRes.ok) {
    const txt = await upRes.text().catch(() => '');
    throw new Error(`Supabase Storage 上传失败 (${upRes.status}): ${txt}`);
  }

  const dbRes = await fetch(`${SUPABASE_URL}/rest/v1/songs`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({
      id: record.id,
      name: record.name,
      storage_path: record.storage_path,
      mime_type: record.mime_type,
      duration: record.duration
    })
  });
  if (!dbRes.ok) {
    const txt = await dbRes.text().catch(() => '');
    // Roll back uploaded audio file to avoid orphaned storage objects
    await fetch(storageUrl, {method: 'DELETE', headers: {apikey: SUPABASE_KEY}}).catch(() => {});
    throw new Error(`Supabase public.songs 写入失败 (${dbRes.status}): ${txt}`);
  }
}

function printHelp() {
  console.log(`Motion Arcade 云端歌库导入工具（支持 YouTube 链接与本地音频文件）

用法:
  node scripts/import-youtube-song.mjs <YouTube链接或本地音频路径> [更多...] [选项]

选项:
  --name "歌名"     自定义显示名称（默认使用视频标题或文件名）
  --start <秒>      从第几秒开始裁剪（可选）
  --end <秒>        到第几秒结束裁剪（可选）
  --bitrate <码率>  MP3 比特率，默认 ${DEFAULT_BITRATE}（如 128k / 192k）
  --force           跳过同名歌曲去重检查，强制重新导入
  --dry-run         仅转码并探测时长，不上传到 Supabase
  -h, --help        显示帮助信息`);
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || opts.urls.length === 0) {
    printHelp();
    process.exit(opts.help ? 0 : 1);
  }
  const sources = opts.urls.map(input => {
    if (isValidYoutubeUrl(input)) return {type: 'youtube', input};
    if (fs.existsSync(input)) return {type: 'file', input};
    throw new Error(`无效的 YouTube 链接或本地文件路径: ${input}`);
  });
  checkTools();

  const existing = opts.dryRun ? [] : await fetchExistingSongs();
  const existingNames = new Map(existing.map(row => [sanitizeSongTitle(row.name).toLowerCase(), row]));

  for (const src of sources) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ma-yt-'));
    try {
      const {title, duration, bytes} = src.type === 'youtube'
        ? (console.log(`正在从 YouTube 提取音频 (${opts.bitrate}): ${src.input}`), downloadAsMp3(src.input, tmpDir, opts))
        : (console.log(`正在转码本地音频 (${opts.bitrate}): ${src.input}`), transcodeLocalAudio(src.input, tmpDir, opts));
      const finalName = sanitizeSongTitle(opts.name || title || '云端歌曲');
      const dup = existingNames.get(finalName.toLowerCase());
      if (dup && !opts.force) {
        console.log(`⚠ 跳过重复歌曲：「${finalName}」（云端已存在 ID: ${dup.id}，如需覆盖可加 --force）`);
        continue;
      }
      const record = buildSongRecord({name: finalName, duration});
      const sizeMb = (bytes.byteLength / (1024 * 1024)).toFixed(2);
      const mins = Math.floor(record.duration / 60);
      const secs = String(Math.round(record.duration % 60)).padStart(2, '0');
      if (opts.dryRun) {
        console.log(`✓ [DRY-RUN] 「${record.name}」 · ${mins}:${secs} · ${sizeMb} MB · ${opts.bitrate} · 未上传`);
      } else {
        await uploadToSupabase(record, bytes);
        existingNames.set(record.name.toLowerCase(), record);
        console.log(`✓ 已入库：「${record.name}」`);
        console.log(`  ID: ${record.id} | 时长: ${mins}:${secs} | 体积: ${sizeMb} MB | 码率: ${opts.bitrate}`);
        console.log(`  URL: ${record.publicUrl}`);
      }
    } finally {
      fs.rmSync(tmpDir, {recursive: true, force: true});
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
}

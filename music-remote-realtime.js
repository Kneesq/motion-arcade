// Supabase Realtime Broadcast transport for Music Remote (双端音乐遥控).
// Works statically on GitHub Pages with zero backend server:
//   1. Resolves VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY (window env / localStorage / song-library default).
//   2. Connects to channel `music-remote-${roomCode}` via @supabase/supabase-js Broadcast (when ESM CDN loads)
//      or built-in zero-dependency Supabase Realtime Phoenix v1.0.0 WebSocket protocol fallback (exact same topic & envelope!).
//   3. Mirrors broadcasts over same-origin BroadcastChannel (deduped by msgId) for instant multi-tab local testing.
import {SUPABASE_URL as DEFAULT_SUPABASE_URL, SUPABASE_KEY as DEFAULT_SUPABASE_KEY} from './song-library.js?v=8';

const SUPABASE_ESM_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

let supabaseCdnPromise = null;

function readStorage(key) {
  try {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem(key) || '').trim() : '';
  } catch {
    return '';
  }
}

export function resolveSupabaseConfig(override = null) {
  const winEnv = (typeof globalThis !== 'undefined' && globalThis.__MOTION_ARCADE_ENV__) || {};
  const metaEnv = (typeof import.meta !== 'undefined' && import.meta.env) || {};
  const rawUrl = (
    override?.url ??
    override?.VITE_SUPABASE_URL ??
    metaEnv.VITE_SUPABASE_URL ??
    winEnv.VITE_SUPABASE_URL ??
    (typeof globalThis !== 'undefined' ? globalThis.VITE_SUPABASE_URL : '') ??
    readStorage('motion-arcade.VITE_SUPABASE_URL') ??
    ''
  );
  const rawKey = (
    override?.key ??
    override?.VITE_SUPABASE_ANON_KEY ??
    metaEnv.VITE_SUPABASE_ANON_KEY ??
    winEnv.VITE_SUPABASE_ANON_KEY ??
    (typeof globalThis !== 'undefined' ? globalThis.VITE_SUPABASE_ANON_KEY : '') ??
    readStorage('motion-arcade.VITE_SUPABASE_ANON_KEY') ??
    ''
  );

  // Allow explicit empty-string override in tests to verify missing-env handling
  const explicitOverride = Boolean(override && ('VITE_SUPABASE_URL' in override || 'url' in override || 'VITE_SUPABASE_ANON_KEY' in override || 'key' in override));
  const url = String(rawUrl || (explicitOverride ? '' : DEFAULT_SUPABASE_URL)).trim().replace(/\/+$/, '');
  const key = String(rawKey || (explicitOverride ? '' : DEFAULT_SUPABASE_KEY)).trim();

  if (!url || !key) {
    return {
      url,
      key,
      configured: false,
      error: '未配置 Supabase 环境变量（VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY），跨设备遥控实时同步不可用。'
    };
  }
  if (!/^https?:\/\//i.test(url)) {
    return {
      url,
      key,
      configured: false,
      error: 'Supabase URL 格式无效，请检查 VITE_SUPABASE_URL 配置。'
    };
  }
  return {url, key, configured: true, error: ''};
}

export function buildRealtimeWebSocketUrl(supabaseUrl, apiKey) {
  const wsBase = String(supabaseUrl || '').trim().replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:').replace(/\/+$/, '');
  return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(apiKey)}&vsn=1.0.0`;
}

async function tryLoadSupabaseJs(timeoutMs = 3200) {
  if (typeof window === 'undefined') return null;
  if (!supabaseCdnPromise) {
    supabaseCdnPromise = Promise.race([
      import(SUPABASE_ESM_CDN).then(mod => (typeof mod?.createClient === 'function' ? mod : null)).catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), timeoutMs))
    ]);
  }
  return supabaseCdnPromise;
}

function makeClientId() {
  return 'mr-' + Math.random().toString(36).slice(2, 10);
}

// Native zero-dependency Supabase Realtime Broadcast client over Phoenix v1.0.0 WebSocket.
// Wire-compatible with @supabase/supabase-js `channel.send({ type: 'broadcast', event, payload })`.
function createNativePhoenixBroadcast(channelName, cfg, clientId, {onMessage, onStatus}) {
  const topic = `realtime:${channelName}`;
  let ws = null;
  let closed = false;
  let joined = false;
  let refSeq = 0;
  let hbTimer = 0;
  let reconnectTimer = 0;
  let retryAttempt = 0;
  const pendingQueue = [];

  const nextRef = () => String(++refSeq);

  function rawSend(obj) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function flushQueue() {
    while (joined && pendingQueue.length > 0) {
      const next = pendingQueue.shift();
      rawSend(next);
    }
  }

  function connect() {
    if (closed) return;
    if (typeof WebSocket === 'undefined') {
      onStatus?.('error', '当前浏览器不支持 WebSocket');
      return;
    }
    onStatus?.('connecting', retryAttempt > 0 ? '正在重新连接实时通道…' : '正在连接 Supabase Realtime…');
    try {
      ws = new WebSocket(buildRealtimeWebSocketUrl(cfg.url, cfg.key));
    } catch (err) {
      onStatus?.('error', err?.message || 'WebSocket 连接失败');
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      if (closed) { ws?.close(); return; }
      retryAttempt = 0;
      joined = false;
      rawSend({
        topic,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: {ack: false, self: false},
            presence: {key: clientId}
          },
          access_token: cfg.key
        },
        ref: nextRef()
      });
      clearInterval(hbTimer);
      hbTimer = setInterval(() => {
        rawSend({topic: 'phoenix', event: 'heartbeat', payload: {}, ref: nextRef()});
      }, 25000);
    };

    ws.onmessage = ev => {
      if (closed) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.topic === topic && msg.event === 'phx_reply') {
        if (msg.payload?.status === 'ok') {
          joined = true;
          onStatus?.('connected', '已连接 Supabase Realtime');
          flushQueue();
        } else if (msg.payload?.status === 'error') {
          onStatus?.('error', 'Realtime 频道加入失败，请检查 Supabase 配置');
        }
      } else if (msg.topic === topic && msg.event === 'broadcast') {
        const inner = msg.payload || {};
        if (inner.event) onMessage?.(inner.event, inner.payload || {});
      }
    };

    ws.onerror = () => {
      if (!closed && !joined) onStatus?.('error', 'Supabase Realtime 连接异常');
    };

    ws.onclose = () => {
      clearInterval(hbTimer);
      hbTimer = 0;
      joined = false;
      if (!closed) {
        onStatus?.('disconnected', '连接中断，正在重连…');
        scheduleReconnect();
      }
    };
  }

  function scheduleReconnect() {
    if (closed || reconnectTimer) return;
    retryAttempt = Math.min(retryAttempt + 1, 6);
    const delay = Math.min(8000, 900 * Math.pow(1.6, retryAttempt - 1));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = 0;
      connect();
    }, delay);
  }

  connect();

  return {
    send(event, payload) {
      const frame = {
        topic,
        event: 'broadcast',
        payload: {type: 'broadcast', event, payload},
        ref: nextRef()
      };
      if (joined && rawSend(frame)) return true;
      if (pendingQueue.length < 24) pendingQueue.push(frame);
      return false;
    },
    close() {
      closed = true;
      clearInterval(hbTimer);
      clearTimeout(reconnectTimer);
      hbTimer = 0;
      reconnectTimer = 0;
      if (ws) {
        try {
          if (ws.readyState === 1) {
            rawSend({topic, event: 'phx_leave', payload: {}, ref: nextRef()});
          }
          ws.close();
        } catch {}
        ws = null;
      }
    }
  };
}

export function createMusicRemoteChannel(roomCode, {onControl, onStateSync, onStatus, envOverride = null} = {}) {
  const cleanRoom = String(roomCode || '').replace(/\D/g, '').slice(0, 4);
  const channelName = `music-remote-${cleanRoom}`;
  const clientId = makeClientId();
  const cfg = resolveSupabaseConfig(envOverride);

  let closed = false;
  let status = cfg.configured ? 'connecting' : 'unconfigured';
  let statusDetail = cfg.configured ? '正在连接实时通道…' : cfg.error;
  let transport = null;
  let sdkClient = null;
  let sdkChannel = null;
  let localBus = null;
  const seenMsgIds = new Set();

  function emitStatus(nextStatus, detail) {
    status = nextStatus;
    statusDetail = detail || '';
    onStatus?.({status, detail: statusDetail, configured: cfg.configured, channelName});
  }

  function handleIncoming(event, rawPayload) {
    if (closed || !rawPayload || typeof rawPayload !== 'object') return;
    if (rawPayload._sender === clientId) return;
    const msgId = rawPayload._msgId;
    if (msgId) {
      if (seenMsgIds.has(msgId)) return;
      seenMsgIds.add(msgId);
      if (seenMsgIds.size > 200) {
        const first = seenMsgIds.values().next().value;
        seenMsgIds.delete(first);
      }
    }
    if (event === 'control') onControl?.(rawPayload);
    else if (event === 'state_sync') onStateSync?.(rawPayload);
  }

  // Same-browser fallback / local mirror for instant dual-tab testing
  if (typeof BroadcastChannel !== 'undefined' && cleanRoom) {
    try {
      localBus = new BroadcastChannel(channelName);
      localBus.onmessage = ev => {
        const d = ev?.data;
        if (d?.event) handleIncoming(d.event, d.payload);
      };
    } catch {
      localBus = null;
    }
  }

  if (!cfg.configured) {
    emitStatus('unconfigured', cfg.error);
  } else if (cleanRoom) {
    emitStatus('connecting', '正在连接 Supabase Realtime…');
    (async () => {
      const sdk = await tryLoadSupabaseJs();
      if (closed) return;
      if (sdk?.createClient) {
        try {
          sdkClient = sdk.createClient(cfg.url, cfg.key, {
            auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
            realtime: {params: {eventsPerSecond: 20}}
          });
          sdkChannel = sdkClient.channel(channelName, {
            config: {broadcast: {self: false, ack: false}}
          });
          sdkChannel
            .on('broadcast', {event: 'control'}, ({payload}) => handleIncoming('control', payload))
            .on('broadcast', {event: 'state_sync'}, ({payload}) => handleIncoming('state_sync', payload))
            .subscribe(st => {
              if (closed) return;
              if (st === 'SUBSCRIBED') {
                emitStatus('connected', '已连接 Supabase Realtime');
              } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') {
                // Gracefully fall back to direct Phoenix WebSocket if SDK handshake stalls
                try { sdkClient?.removeChannel?.(sdkChannel); } catch {}
                sdkChannel = null;
                if (!transport && !closed) {
                  transport = createNativePhoenixBroadcast(channelName, cfg, clientId, {
                    onMessage: handleIncoming,
                    onStatus: emitStatus
                  });
                }
              } else if (st === 'CLOSED') {
                emitStatus('disconnected', '实时通道已断开');
              }
            });
          return;
        } catch {}
      }
      if (!closed) {
        transport = createNativePhoenixBroadcast(channelName, cfg, clientId, {
          onMessage: handleIncoming,
          onStatus: emitStatus
        });
      }
    })();
  }

  function send(event, payload = {}) {
    if (closed) return false;
    const envelope = {
      ...payload,
      _sender: clientId,
      _msgId: clientId + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)
    };
    try { localBus?.postMessage({event, payload: envelope}); } catch {}
    if (sdkChannel) {
      sdkChannel.send({type: 'broadcast', event, payload: envelope}).catch(() => {});
      return true;
    }
    if (transport) {
      return transport.send(event, envelope);
    }
    return false;
  }

  return {
    channelName,
    roomCode: cleanRoom,
    configured: cfg.configured,
    getStatus: () => ({status, detail: statusDetail, configured: cfg.configured}),
    sendControl(type, data = {}) {
      return send('control', {type, ...data});
    },
    sendStateSync(state) {
      return send('state_sync', state);
    },
    close() {
      closed = true;
      try { localBus?.close(); } catch {}
      localBus = null;
      if (sdkChannel && sdkClient) {
        try { sdkClient.removeChannel(sdkChannel); } catch {}
      }
      sdkChannel = null;
      sdkClient = null;
      if (transport) {
        transport.close();
        transport = null;
      }
    }
  };
}

// QQ Music and Netease Cloud Music login handling is adapted from Sonic Topography for local,
// personal non-commercial use. See THIRD_PARTY_NOTICES.md.
import { app, BrowserWindow, dialog, ipcMain, Menu, powerSaveBlocker, session, shell, Tray } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createTrustedIpcRegistrar, isAllowedExternalWebUrl, isAllowedHostSuffix,
  isAllowedMainNavigationUrl, isAllowedMainWindowPermission,
} from './ipc-guard.mjs';
import {
  checkForVerifiedUpdate, createVersionedTaskQueue,
  downloadVerifiedUpdate, verifyInstallerBeforeLaunch,
} from './update-download.mjs';
import { launchUpdate } from './update-install.mjs';
import {
  KUGOU_HOME, createKugouQrLogin, getKugouSessionStatus, isAllowedKugouAudioUrl,
  kugouSongPage, listKugouAccountSongs, pollKugouQrLogin, readKugouSessionProfile,
  resolveKugouAudioUrl,
} from './kugou-session.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const isDev = Boolean(process.env.ORBIT_ELECTRON_DEV_URL);
let appUrl = process.env.ORBIT_ELECTRON_DEV_URL || `http://127.0.0.1:${process.env.PORT || '45437'}`;
let appOrigin = new URL(appUrl).origin;
let localServerInstance = null;
let localServerPromise = null;
const localApiToken = process.env.ORBIT_LOCAL_API_TOKEN || crypto.randomBytes(32).toString('hex');
const localSessionToken = process.env.ORBIT_LOCAL_SESSION_TOKEN || crypto.randomBytes(32).toString('hex');
const QQ_LOGIN_PARTITION = 'persist:orbit-music-qq-login';
const QQ_LOGIN_URL = 'https://y.qq.com/n/ryqq/profile';
const QQ_LOGIN_ALLOWED_HOSTS = ['qq.com', 'gtimg.cn', 'wechat.com'];
const NETEASE_LOGIN_PARTITION = 'persist:orbit-music-netease-login';
const NETEASE_LOGIN_URL = 'https://music.163.com/#/login';
const NETEASE_LOGIN_ALLOWED_HOSTS = ['163.com', 'netease.com', '126.net'];
const KUGOU_LOGIN_PARTITION = 'persist:orbit-music-kugou-login';
let mainWindow = null;
let tray = null;
let isQuitting = false;
let closePromptOpen = false;
let closeBehavior = 'ask'; // 'ask' | 'tray' | 'quit'
let trayPlaybackState = { playing: false, title: '', artist: '', hasTrack: false };

function desktopPrefsPath() {
  return path.join(app.getPath('userData'), 'orbit-desktop-prefs.json');
}

function loadDesktopPrefs() {
  try {
    const raw = JSON.parse(fs.readFileSync(desktopPrefsPath(), 'utf8'));
    if (['ask', 'tray', 'quit'].includes(raw?.closeBehavior)) {
      closeBehavior = raw.closeBehavior;
    }
  } catch { /* 首次启动或配置文件缺失时使用默认 'ask' */ }
}

function setCloseBehavior(next) {
  if (!['ask', 'tray', 'quit'].includes(next)) return;
  closeBehavior = next;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(desktopPrefsPath(), JSON.stringify({ closeBehavior }, null, 2), 'utf8');
  } catch { /* ignore persistence failure */ }
  refreshTrayMenu();
}
let kugouLoginWindow = null;
let kugouResolverWindow = null;
let kugouResolverCleanup = null;
let kugouPlayerRequest = 0;
let qqCookieSyncTimer = null;
let neteaseCookieSyncTimer = null;
let displaySleepBlockerId = null;
let pendingUpdateInfo = null;
let updateCheckPromise = null;
const updateDownloadQueue = createVersionedTaskQueue();
let downloadedInstallerPath = '';
let downloadedInstallerVersion = '';

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// liquid-dom's live DOM texture source (cards, lyrics and WebGL together).
// This enables the rendering API only; normal Chromium security stays enabled.
app.commandLine.appendSwitch('enable-blink-features', 'CanvasDrawElement');
// 保留 Chromium 默认硬件加速，让 Windows 自己选择集显/独显；兼容性不佳时交给
// 现有 WebGL 回退处理，避免播放器仅在后台也强制唤醒高性能显卡。
app.setName('ORBIT Music');
app.setAppUserModelId('com.orbit.music.desktop');

// Windows 快捷方式被连续点按时只保留一个主进程。第二次启动负责把已经存在的
// 窗口拉回前台，不能再起一套本地服务和 GPU/渲染进程留在后台占资源。
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function revealMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function sendTrayAction(action) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('orbit-tray-action', action);
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const { playing, title, artist, hasTrack } = trayPlaybackState;
  const trackLabel = title ? `${title}${artist ? ` · ${artist}` : ''}` : 'ORBIT Music';
  const visible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
  tray.setToolTip(title ? `ORBIT Music · ${trackLabel}` : 'ORBIT Music');
  const menu = Menu.buildFromTemplate([
    { label: trackLabel.slice(0, 48), enabled: false },
    { type: 'separator' },
    { label: playing ? '暂停' : '播放', enabled: hasTrack, click: () => sendTrayAction('toggle') },
    { label: '上一首', enabled: hasTrack, click: () => sendTrayAction('prev') },
    { label: '下一首', enabled: hasTrack, click: () => sendTrayAction('next') },
    { type: 'separator' },
    {
      label: visible ? '隐藏到托盘' : '显示 ORBIT Music',
      click: () => {
        if (visible) {
          mainWindow?.hide();
          emitVisualActivity(false);
        } else {
          revealMainWindow();
        }
      },
    },
    {
      label: '关闭按钮行为',
      submenu: [
        { label: '每次询问', type: 'radio', checked: closeBehavior === 'ask', click: () => setCloseBehavior('ask') },
        { label: '最小化到托盘', type: 'radio', checked: closeBehavior === 'tray', click: () => setCloseBehavior('tray') },
        { label: '直接退出', type: 'radio', checked: closeBehavior === 'quit', click: () => setCloseBehavior('quit') },
      ],
    },
    { type: 'separator' },
    {
      label: '退出 ORBIT Music',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function ensureAppTray() {
  if (tray && !tray.isDestroyed()) return tray;
  try {
    const iconPath = path.join(__dirname, 'icons', process.platform === 'win32' ? 'orbit.ico' : 'orbit.png');
    tray = new Tray(iconPath);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
        mainWindow.focus();
      } else {
        revealMainWindow();
      }
    });
    tray.on('double-click', revealMainWindow);
    refreshTrayMenu();
  } catch (error) {
    console.warn('系统托盘初始化失败，继续以常规窗口模式运行', error);
    tray = null;
  }
  return tray;
}

function emitVisualActivity(active) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('orbit-visual-activity', Boolean(active));
}

function parseCookieHeader(cookieText) {
  const result = {};
  String(cookieText || '').split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index <= 0) return;
    result[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  });
  return result;
}

function normalizeUin(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.replace(/^0+/, '') || digits;
}

function hasLogin(cookieText, playbackOnly = false) {
  const cookie = parseCookieHeader(cookieText);
  const uin = normalizeUin(Number(cookie.login_type) === 2
    ? (cookie.wxuin || cookie.uin || cookie.p_uin)
    : (cookie.uin || cookie.qqmusic_uin || cookie.wxuin || cookie.p_uin));
  const key = playbackOnly
    ? (cookie.qm_keyst || cookie.qqmusic_key || cookie.music_key || cookie.wxskey)
    : (cookie.qm_keyst || cookie.qqmusic_key || cookie.music_key || cookie.p_skey || cookie.skey || cookie.psrf_qqaccess_token || cookie.psrf_qqrefresh_token || cookie.wxrefresh_token || cookie.wxskey);
  return Boolean(uin && key);
}

function isQQDomain(domain) {
  const clean = String(domain || '').replace(/^\./, '').toLowerCase();
  return clean === 'qq.com' || clean.endsWith('.qq.com');
}

async function readQQCookieHeader(cookieSession) {
  const cookies = await cookieSession.cookies.get({});
  const priority = [
    'uin', 'qqmusic_uin', 'wxuin', 'login_type', 'qm_keyst', 'qqmusic_key',
    'music_key', 'p_skey', 'skey', 'psrf_qqopenid', 'psrf_qqunionid',
    'psrf_qqaccess_token', 'psrf_qqrefresh_token', 'wxopenid', 'wxunionid',
    'wxrefresh_token', 'wxskey', 'p_uin', 'ptcz', 'RK',
  ];
  const picked = new Map(cookies.filter((cookie) => cookie?.name && isQQDomain(cookie.domain)).map((cookie) => [cookie.name, cookie.value || '']));
  const extras = [...picked.keys()].filter((key) => !priority.includes(key)).sort();
  return [...priority, ...extras]
    .filter((key) => picked.get(key))
    .map((key) => `${key}=${picked.get(key)}`)
    .join('; ');
}

function isNeteaseDomain(domain) {
  const clean = String(domain || '').replace(/^\./, '').toLowerCase();
  return clean === '163.com' || clean.endsWith('.163.com');
}

async function readNeteaseCookieHeader(cookieSession) {
  const cookies = await cookieSession.cookies.get({});
  const priority = ['MUSIC_U', '__csrf', 'NMTID', 'MUSIC_A', 'MUSIC_R_T', 'MUSIC_SNS'];
  const picked = new Map(cookies.filter(cookie => cookie?.name && isNeteaseDomain(cookie.domain)).map(cookie => [cookie.name, cookie.value || '']));
  const extras = [...picked.keys()].filter(key => !priority.includes(key)).sort();
  return [...priority, ...extras].filter(key => picked.get(key)).map(key => `${key}=${picked.get(key)}`).join('; ');
}

function hasNeteaseLogin(cookieText) {
  return Boolean(parseCookieHeader(cookieText).MUSIC_U);
}

function localApiHeaders(extra = {}) {
  return { 'X-Orbit-Token': localApiToken, ...extra };
}

async function syncCookieToBridge(cookie) {
  const response = await fetch(`${appUrl}/api/qq/login/cookie`, {
    method: 'PUT',
    headers: localApiHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ cookie }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'QQ 登录信息同步失败');
  return payload;
}

async function syncCurrentQQPlaybackCookie() {
  const cookieSession = session.fromPartition(QQ_LOGIN_PARTITION);
  const cookie = await readQQCookieHeader(cookieSession);
  if (!hasLogin(cookie, true)) return { ok: false, playbackKeyReady: false };
  const profile = await syncCookieToBridge(cookie);
  return { ok: true, profile, playbackKeyReady: true };
}

async function syncNeteaseCookieToBridge(cookie) {
  const response = await fetch(`${appUrl}/api/netease/login/cookie`, {
    method: 'PUT', headers: localApiHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ cookie }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || payload.error || '网易云登录信息同步失败');
  return payload;
}

async function syncCurrentNeteaseCookie() {
  const cookie = await readNeteaseCookieHeader(session.fromPartition(NETEASE_LOGIN_PARTITION));
  if (!hasNeteaseLogin(cookie)) return { ok: false };
  return { ok: true, profile: await syncNeteaseCookieToBridge(cookie) };
}

function scheduleQQCookieSync() {
  clearTimeout(qqCookieSyncTimer);
  qqCookieSyncTimer = setTimeout(() => {
    syncCurrentQQPlaybackCookie().catch(() => {});
  }, 250);
}

function watchQQPlaybackCookies() {
  const cookieSession = session.fromPartition(QQ_LOGIN_PARTITION);
  cookieSession.cookies.on('changed', (_event, cookie) => {
    if (cookie?.domain && isQQDomain(cookie.domain)) scheduleQQCookieSync();
  });
}

function watchNeteaseCookies() {
  const cookieSession = session.fromPartition(NETEASE_LOGIN_PARTITION);
  cookieSession.cookies.on('changed', (_event, cookie) => {
    if (!cookie?.domain || !isNeteaseDomain(cookie.domain)) return;
    clearTimeout(neteaseCookieSyncTimer);
    neteaseCookieSyncTimer = setTimeout(() => syncCurrentNeteaseCookie().catch(() => {}), 300);
  });
}

function createLoginWindow(owner, { partition = QQ_LOGIN_PARTITION, title = 'QQ 音乐登录 · ORBIT Bridge' } = {}) {
  const win = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 760,
    minHeight: 560,
    parent: owner && !owner.isDestroyed() ? owner : undefined,
    show: false,
    autoHideMenuBar: true,
    title,
    backgroundColor: '#111111',
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  return win;
}

function createKugouLoginWindow(owner) {
  const win = createLoginWindow(owner, { partition: KUGOU_LOGIN_PARTITION, title: '酷狗官网登录 · ORBIT Bridge' });
  const permitted = url => isAllowedHostSuffix(url, ['kugou.com', 'qq.com']);
  win.webContents.on('will-navigate', (event, url) => { if (!permitted(url)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event, url) => { if (!permitted(url)) event.preventDefault(); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    return permitted(url) ? {
      action: 'allow',
      overrideBrowserWindowOptions: { webPreferences: {
        partition: KUGOU_LOGIN_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true,
      } },
    } : { action: 'deny' };
  });
  win.webContents.on('did-create-window', child => {
    child.webContents.on('will-navigate', (event, url) => { if (!permitted(url)) event.preventDefault(); });
    child.webContents.on('will-redirect', (event, url) => { if (!permitted(url)) event.preventDefault(); });
    child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('closed', () => { if (!child.isDestroyed()) child.close(); });
  });
  win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
  return win;
}

function revealKugouWindow(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function isSameDocumentUrl(a, b) {
  try {
    const first = new URL(a);
    const second = new URL(b);
    return first.origin === second.origin && first.pathname === second.pathname && first.search === second.search;
  } catch {
    return false;
  }
}

async function showKugouLogin(owner) {
  if (kugouLoginWindow && !kugouLoginWindow.isDestroyed()) {
    revealKugouWindow(kugouLoginWindow);
    return { ok: true };
  }
  const win = kugouLoginWindow = createKugouLoginWindow(owner);
  const cookieSession = session.fromPartition(KUGOU_LOGIN_PARTITION);
  let settled = false;
  let checking = false;
  let pollTimer = null;

  const stopWatching = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const emitAuthResult = (result) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    mainWindow.webContents.send('orbit-kugou-auth', result);
  };

  const checkLogin = async (fromClose = false) => {
    if (settled || checking) return;
    checking = true;
    try {
      const result = await getKugouSessionStatus(cookieSession);
      if (result?.ok) {
        settled = true;
        stopWatching();
        if (!win.isDestroyed()) win.close();
        emitAuthResult(result);
        revealMainWindow();
      } else if (fromClose) {
        emitAuthResult(result || { ok: false, reason: 'login' });
      }
    } catch (error) {
      if (fromClose) emitAuthResult({ ok: false, message: error?.message || '酷狗状态读取失败，请确认登录状态或网络。' });
    } finally {
      checking = false;
    }
  };

  win.webContents.on('did-finish-load', () => { checkLogin(false); });
  pollTimer = setInterval(() => { checkLogin(false); }, 1500);

  win.once('closed', () => {
    stopWatching();
    if (kugouLoginWindow === win) kugouLoginWindow = null;
    if (!settled) checkLogin(true);
  });

  try {
    await win.loadURL(KUGOU_HOME);
    if (!settled) revealKugouWindow(win);
    return { ok: true };
  } catch {
    stopWatching();
    if (!win.isDestroyed()) win.destroy();
    return { ok: false, message: '无法打开酷狗官网登录页' };
  }
}

function cleanupKugouResolver() {
  const cleanup = kugouResolverCleanup;
  kugouResolverCleanup = null;
  if (typeof cleanup === 'function') {
    try { cleanup(); } catch { /* ignore cleanup failure */ }
  }
  const win = kugouResolverWindow;
  kugouResolverWindow = null;
  if (win && !win.isDestroyed()) {
    try { win.destroy(); } catch { /* ignore destroy failure */ }
  }
}

async function syncKugouAudioSourceToBridge(payload) {
  const response = await fetch(`${appUrl}/api/kugou/audio/source`, {
    method: 'PUT',
    headers: localApiHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '酷狗音源注册失败');
  return data;
}

function clearKugouAudioSourceInBridge() {
  return fetch(`${appUrl}/api/kugou/audio/source`, {
    method: 'DELETE',
    headers: localApiHeaders(),
  }).catch(() => {});
}

async function resolveKugouAudioViaHiddenWeb(cookieSession, link, requestId) {
  cleanupKugouResolver();
  const win = kugouResolverWindow = new BrowserWindow({
    width: 960,
    height: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#111111',
    webPreferences: {
      partition: KUGOU_LOGIN_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const permitted = url => isAllowedHostSuffix(url, ['kugou.com']);
  win.webContents.on('will-navigate', (event, url) => { if (!permitted(url)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event, url) => { if (!permitted(url)) event.preventDefault(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const targetWebContentsId = win.webContents.id;
  const MEDIA_EXT_RE = /\.(?:mp3|m4a|flac|aac|ogg)(?:[?#]|$)/i;

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      try { cookieSession.webRequest.onBeforeRequest(null); } catch { /* ignore */ }
      if (kugouResolverCleanup === teardown) kugouResolverCleanup = null;
      if (kugouResolverWindow === win) kugouResolverWindow = null;
      if (!win.isDestroyed()) {
        try { win.destroy(); } catch { /* ignore */ }
      }
      resolve(result);
    };

    const teardown = () => finish(null);
    kugouResolverCleanup = teardown;

    cookieSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      if (
        !settled &&
        details.webContentsId === targetWebContentsId &&
        MEDIA_EXT_RE.test(details.url) &&
        isAllowedKugouAudioUrl(details.url)
      ) {
        callback({ cancel: true });
        finish({ url: details.url, backupUrls: [], isFreePart: false, durationMs: 0, source: 'hidden-web' });
        return;
      }
      callback({});
    });

    pollTimer = setInterval(async () => {
      if (settled || requestId !== kugouPlayerRequest || win.isDestroyed()) {
        finish(null);
        return;
      }
      try {
        const mediaInfo = await win.webContents.executeJavaScript(`(() => {
          const audio = document.querySelector('audio');
          if (!audio) return null;
          const src = audio.currentSrc || audio.src || '';
          const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
          return { src, duration };
        })()`, true);
        if (mediaInfo?.src && isAllowedKugouAudioUrl(mediaInfo.src) && !/\/song\/?$/i.test(mediaInfo.src)) {
          finish({
            url: mediaInfo.src,
            backupUrls: [],
            isFreePart: mediaInfo.duration > 0 && mediaInfo.duration <= 65,
            durationMs: mediaInfo.duration > 0 ? Math.round(mediaInfo.duration * 1000) : 0,
            source: 'hidden-web',
          });
        }
      } catch { /* 页面尚未挂载 audio 元素 */ }
    }, 280);

    timeoutTimer = setTimeout(() => finish(null), 7500);
    win.once('closed', () => finish(null));
    win.loadURL(link).catch(() => {});
  });
}

async function resolveKugouPlayback(hash, albumId, pageId, albumAudioId) {
  const normalizedHash = String(hash || '').trim().toUpperCase();
  const link = kugouSongPage(normalizedHash, albumId, pageId);
  if (!link) return { ok: false, message: '无效的酷狗歌曲编号' };
  const request = ++kugouPlayerRequest;
  const cookieSession = session.fromPartition(KUGOU_LOGIN_PARTITION);

  const direct = await resolveKugouAudioUrl(cookieSession, {
    hash: normalizedHash,
    albumId,
    albumAudioId,
    pageId,
  });
  if (request !== kugouPlayerRequest) return { ok: false, reason: 'superseded' };
  if (direct.ok) {
    await syncKugouAudioSourceToBridge({
      hash: normalizedHash,
      url: direct.url,
      backupUrls: direct.backupUrls,
      isFreePart: direct.isFreePart,
      durationMs: direct.durationMs,
    });
    return {
      ok: true,
      hash: normalizedHash,
      isFreePart: Boolean(direct.isFreePart),
      durationMs: Number(direct.durationMs) || 0,
      source: direct.source,
    };
  }
  if (direct.reason === 'login' || !direct.needsWebFallback) return direct;

  // 若直连网关/Web API 暂未拿到音源，静默在隐藏且静音的官方会话页提取真实 CDN 直链，
  // 绝不弹出酷狗网页窗口与广告。
  const hidden = await resolveKugouAudioViaHiddenWeb(cookieSession, link, request);
  if (request !== kugouPlayerRequest) return { ok: false, reason: 'superseded' };
  if (hidden?.url && isAllowedKugouAudioUrl(hidden.url)) {
    await syncKugouAudioSourceToBridge({
      hash: normalizedHash,
      url: hidden.url,
      backupUrls: hidden.backupUrls,
      isFreePart: hidden.isFreePart,
      durationMs: hidden.durationMs,
    });
    return {
      ok: true,
      hash: normalizedHash,
      isFreePart: Boolean(hidden.isFreePart),
      durationMs: Number(hidden.durationMs) || 0,
      source: hidden.source,
    };
  }

  const profile = await readKugouSessionProfile(cookieSession);
  if (!profile.ok) return { ok: false, reason: 'login' };
  return { ok: false, reason: 'unavailable', message: '酷狗暂未返回可播放音源，歌曲可能受会员或版权限制' };
}

function stopKugouPlayer() {
  kugouPlayerRequest++;
  cleanupKugouResolver();
  return { ok: true };
}

async function openQQMusicLoginWindow(owner) {
  const cookieSession = session.fromPartition(QQ_LOGIN_PARTITION);
  const initialCookie = await readQQCookieHeader(cookieSession);
  if (hasLogin(initialCookie, true)) {
    return { ok: true, profile: await syncCookieToBridge(initialCookie), reused: true };
  }

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let warmupStarted = false;
    const loginWindow = createLoginWindow(owner);
    const finish = async (result) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (!loginWindow.isDestroyed()) loginWindow.close();
      if (!result.ok) {
        resolve(result);
        return;
      }
      try {
        const profile = await syncCookieToBridge(result.cookie);
        resolve({ ok: true, profile, reused: result.reused, partial: result.partial });
      } catch (error) {
        resolve({ ok: false, error: error.message });
      }
    };
    const checkCookies = async () => {
      try {
        const cookie = await readQQCookieHeader(cookieSession);
        if (hasLogin(cookie, true)) {
          finish({ ok: true, cookie });
        } else if (hasLogin(cookie) && !warmupStarted) {
          warmupStarted = true;
          setTimeout(() => {
            if (!settled && !loginWindow.isDestroyed()) loginWindow.loadURL('https://y.qq.com/n/ryqq/player').catch(() => {});
          }, 900);
        }
      } catch { /* 下一轮轮询继续检查 */ }
    };

    const isAllowedQQUrl = url => isAllowedHostSuffix(url, QQ_LOGIN_ALLOWED_HOSTS);
    loginWindow.webContents.on('will-navigate', (event, url) => {
      if (!isAllowedQQUrl(url)) event.preventDefault();
    });
    loginWindow.webContents.on('will-redirect', (event, url) => {
      if (!isAllowedQQUrl(url)) event.preventDefault();
    });
    loginWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedQQUrl(url)) loginWindow.loadURL(url).catch(() => {});
      else if (isAllowedExternalWebUrl(url)) shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    loginWindow.webContents.on('did-finish-load', checkCookies);
    loginWindow.on('ready-to-show', () => loginWindow.show());
    loginWindow.on('closed', async () => {
      if (settled) return;
      if (pollTimer) clearInterval(pollTimer);
      try {
        const cookie = await readQQCookieHeader(cookieSession);
        if (hasLogin(cookie, true)) await finish({ ok: true, cookie });
        else if (hasLogin(cookie)) resolve({ ok: false, cancelled: true, error: 'QQ_PLAYBACK_COOKIE_MISSING', message: 'QQ 账号已登录，但播放授权尚未完成。请重新连接并等待窗口自动关闭。' });
        else resolve({ ok: false, cancelled: true, message: 'QQ 音乐登录窗口已关闭' });
      } catch (error) {
        resolve({ ok: false, error: error.message });
      }
    });
    pollTimer = setInterval(checkCookies, 1200);
    loginWindow.loadURL(QQ_LOGIN_URL).catch((error) => finish({ ok: false, error: error.message }));
  });
}

async function openNeteaseLoginWindow(owner) {
  const cookieSession = session.fromPartition(NETEASE_LOGIN_PARTITION);
  const initialCookie = await readNeteaseCookieHeader(cookieSession);
  if (hasNeteaseLogin(initialCookie)) {
    return { ok: true, profile: await syncNeteaseCookieToBridge(initialCookie), reused: true };
  }

  return new Promise(resolve => {
    let settled = false;
    let pollTimer = null;
    const loginWindow = createLoginWindow(owner, {
      partition: NETEASE_LOGIN_PARTITION,
      title: '网易云音乐扫码登录 · ORBIT Bridge',
    });
    const finish = async result => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      if (!loginWindow.isDestroyed()) loginWindow.close();
      if (!result.ok) return resolve(result);
      try {
        resolve({ ok: true, profile: await syncNeteaseCookieToBridge(result.cookie) });
      } catch (error) { resolve({ ok: false, error: error.message }); }
    };
    const checkCookies = async () => {
      try {
        const cookie = await readNeteaseCookieHeader(cookieSession);
        if (hasNeteaseLogin(cookie)) finish({ ok: true, cookie });
      } catch { /* keep polling */ }
    };
    // 网易云登录浮层默认可能停在手机号页；只点击官方页面里的“登录”和
    // “二维码登录/扫码登录”，不注入账号密码，也不接触第三方登录服务。
    const selectQrLogin = () => loginWindow.webContents.executeJavaScript(`(() => {
      const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const nodes = [...document.querySelectorAll('button,a,span,div')].filter(visible);
      const login = nodes.find(el => /^(登录|立即登录)$/.test((el.textContent || '').trim()));
      if (login) login.click();
      setTimeout(() => {
        const next = [...document.querySelectorAll('button,a,span,div')].filter(visible);
        const qr = next.find(el => /(二维码登录|扫码登录)/.test((el.textContent || '').trim()));
        if (qr) qr.click();
      }, 450);
    })()`, true).catch(() => {});

    const isAllowedNeteaseUrl = url => isAllowedHostSuffix(url, NETEASE_LOGIN_ALLOWED_HOSTS);
    loginWindow.webContents.on('will-navigate', (event, url) => {
      if (!isAllowedNeteaseUrl(url)) event.preventDefault();
    });
    loginWindow.webContents.on('will-redirect', (event, url) => {
      if (!isAllowedNeteaseUrl(url)) event.preventDefault();
    });
    loginWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedNeteaseUrl(url)) loginWindow.loadURL(url).catch(() => {});
      else if (isAllowedExternalWebUrl(url)) shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    loginWindow.webContents.on('did-finish-load', () => {
      checkCookies();
      selectQrLogin();
      setTimeout(selectQrLogin, 1300);
      setTimeout(selectQrLogin, 2800);
    });
    loginWindow.on('ready-to-show', () => loginWindow.show());
    loginWindow.on('closed', async () => {
      if (settled) return;
      clearInterval(pollTimer);
      const cookie = await readNeteaseCookieHeader(cookieSession).catch(() => '');
      if (hasNeteaseLogin(cookie)) finish({ ok: true, cookie });
      else resolve({ ok: false, cancelled: true, message: '网易云扫码登录窗口已关闭' });
    });
    pollTimer = setInterval(checkCookies, 1000);
    loginWindow.loadURL(NETEASE_LOGIN_URL).catch(error => finish({ ok: false, error: error.message }));
  });
}

function waitForHttp(url, timeoutMs = 12000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const request = http.get(url, (response) => { response.resume(); resolve(); });
      request.on('error', () => {
        if (Date.now() - started >= timeoutMs) reject(new Error(`等待 ${url} 超时`));
        else setTimeout(check, 250);
      });
      request.setTimeout(1000, () => request.destroy());
    };
    check();
  });
}

async function ensureLocalServerStarted() {
  if (isDev) return appUrl;
  if (localServerInstance) return localServerInstance.url;
  if (!localServerPromise) {
    localServerPromise = (async () => {
      process.env.ORBIT_LOCAL_API_TOKEN = localApiToken;
      process.env.ORBIT_LOCAL_SESSION_TOKEN = localSessionToken;
      const { startLocalServer } = await import(pathToFileURL(path.join(appRoot, 'local-server.mjs')).href);
      const started = await startLocalServer({
        port: Number(process.env.PORT || '45437'),
        guardOptions: {
          apiToken: localApiToken,
          sessionToken: localSessionToken,
          issueSessionCookie: false,
        },
      });
      localServerInstance = started;
      appUrl = started.url;
      appOrigin = new URL(started.url).origin;
      process.env.PORT = String(started.port);
      await waitForHttp(appUrl);
      return started.url;
    })().catch((error) => {
      localServerPromise = null;
      throw error;
    });
  }
  return localServerPromise;
}

async function createWindow() {
  await ensureLocalServerStarted();
  // 桌面会话会持久化；应用重启后自动把登录态重新交给本地代理，
  // 用户不需要每次打开都重新扫码。
  try {
    const savedCookie = await readQQCookieHeader(session.fromPartition(QQ_LOGIN_PARTITION));
    if (hasLogin(savedCookie, true)) await syncCookieToBridge(savedCookie);
  } catch { /* 离线启动时仍然允许打开本地曲库 */ }
  try {
    const savedCookie = await readNeteaseCookieHeader(session.fromPartition(NETEASE_LOGIN_PARTITION));
    if (hasNeteaseLogin(savedCookie)) await syncNeteaseCookieToBridge(savedCookie);
  } catch { /* 离线启动时仍然允许打开本地曲库 */ }
  mainWindow = new BrowserWindow({
    icon: path.join(__dirname, 'icons', process.platform === 'win32' ? 'orbit.ico' : 'orbit.png'),
    width: 1480,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: 'ORBIT Music',
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#e5e7eb', height: 38 },
    } : {}),
    backgroundColor: '#101113',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      // 允许 Chromium 在最小化/隐藏后暂停 rAF、CSS 动画和普通计时器。
      // audio 元素与 AudioWorklet 仍继续出声，恢复窗口后视觉循环会自动续上。
      backgroundThrottling: true,
    },
  });
  if (process.platform === 'win32') {
    const relaunchPath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    mainWindow.setAppDetails({
      appId: 'com.orbit.music.desktop',
      // Windows Shell cannot resolve an icon inside app.asar. The packaged
      // executable already embeds the same ORBIT icon as a native resource.
      appIconPath: app.isPackaged ? relaunchPath : path.join(__dirname, 'icons', 'orbit.ico'),
      appIconIndex: 0,
      relaunchCommand: `"${relaunchPath}"`,
      relaunchDisplayName: 'ORBIT Music',
    });
  }
  // 将本地会话凭据直接注入 Electron 主窗口 session（HttpOnly + SameSite=Strict），
  // 外部浏览器或其他本机进程无法从 HTTP 页面获取该 Cookie。
  await mainWindow.webContents.session.cookies.set({
    url: appUrl,
    name: 'orbit_session',
    value: localSessionToken,
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
  });
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (webContents !== mainWindow?.webContents) return callback(false);
    callback(isAllowedMainWindowPermission(permission, details, appOrigin));
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedMainNavigationUrl(url, appOrigin)) event.preventDefault();
  });
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedMainNavigationUrl(url, appOrigin)) event.preventDefault();
  });
  // Song source links open outside the app, without its desktop preload.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalWebUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.once('dom-ready', () => revealMainWindow());
  mainWindow.on('ready-to-show', () => revealMainWindow());
  mainWindow.on('minimize', () => { emitVisualActivity(false); refreshTrayMenu(); });
  mainWindow.on('hide', () => { emitVisualActivity(false); refreshTrayMenu(); });
  mainWindow.on('restore', () => { emitVisualActivity(true); refreshTrayMenu(); });
  mainWindow.on('show', () => {
    emitVisualActivity(true);
    refreshTrayMenu();
    if (!mainWindow?.isDestroyed?.() && !mainWindow?.webContents?.isDestroyed?.()) {
      mainWindow.webContents.send('orbit-window-shown');
    }
  });
  mainWindow.on('close', event => {
    if (process.platform !== 'win32' || isQuitting || !tray || tray.isDestroyed()) return;
    if (closeBehavior === 'quit') {
      isQuitting = true;
      return;
    }
    event.preventDefault();
    if (closeBehavior === 'tray') {
      mainWindow.hide();
      emitVisualActivity(false);
      refreshTrayMenu();
      return;
    }
    if (closePromptOpen) return;
    closePromptOpen = true;
    dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: '关闭 ORBIT Music',
      message: '点击关闭按钮时希望执行什么操作？',
      detail: '可在系统托盘右键菜单「关闭按钮行为」中随时修改。',
      buttons: ['最小化到托盘', '直接退出', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      checkboxLabel: '记住我的选择',
      checkboxChecked: false,
    }).then(({ response, checkboxChecked }) => {
      closePromptOpen = false;
      if (response === 0) {
        if (checkboxChecked) setCloseBehavior('tray');
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.hide();
          emitVisualActivity(false);
          refreshTrayMenu();
        }
      } else if (response === 1) {
        if (checkboxChecked) setCloseBehavior('quit');
        isQuitting = true;
        app.quit();
      }
    }).catch(() => {
      closePromptOpen = false;
    });
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  await mainWindow.loadURL(appUrl);
  // HTML-in-Canvas can finish loading without emitting ready-to-show while
  // the initial window is hidden. Do not leave a running app with no window.
  revealMainWindow();
}

const handleMainIpc = createTrustedIpcRegistrar({
  ipcMain,
  getMainWebContents: () => mainWindow?.webContents,
  getAppOrigin: () => appOrigin,
});

handleMainIpc('orbit-open-qq-login', (event) => openQQMusicLoginWindow(BrowserWindow.fromWebContents(event.sender)));
handleMainIpc('orbit-refresh-qq-login', () => syncCurrentQQPlaybackCookie());
handleMainIpc('orbit-open-netease-login', event => openNeteaseLoginWindow(BrowserWindow.fromWebContents(event.sender)));
handleMainIpc('orbit-refresh-netease-login', () => syncCurrentNeteaseCookie());
function handleKugou(channel, fn) {
  handleMainIpc(`orbit-kugou-${channel}`, fn, {
    onUnauthorized: () => ({ ok: false }),
    onError: error => ({ ok: false, message: error?.message || '酷狗请求未完成，请检查网络或在官网确认登录状态。' }),
  });
}
handleKugou('login', event => showKugouLogin(BrowserWindow.fromWebContents(event.sender)));
handleKugou('qr-create', () => createKugouQrLogin(session.fromPartition(KUGOU_LOGIN_PARTITION)));
handleKugou('qr-poll', (_event, key, mid) => pollKugouQrLogin(session.fromPartition(KUGOU_LOGIN_PARTITION), key, mid));
handleKugou('playlists', () => getKugouSessionStatus(session.fromPartition(KUGOU_LOGIN_PARTITION)));
handleKugou('songs', (_event, id) => listKugouAccountSongs(session.fromPartition(KUGOU_LOGIN_PARTITION), id));
handleKugou('resolve-audio', (_event, hash, albumId, pageId, albumAudioId) => resolveKugouPlayback(hash, albumId, pageId, albumAudioId));
handleKugou('stop', stopKugouPlayer);
handleKugou('logout', async () => {
  kugouLoginWindow?.destroy();
  stopKugouPlayer();
  await session.fromPartition(KUGOU_LOGIN_PARTITION).clearStorageData();
  await clearKugouAudioSourceInBridge();
  return { ok: true };
});
handleMainIpc('orbit-set-keep-awake', (_event, enabled) => {
  if (enabled) {
    if (displaySleepBlockerId === null || !powerSaveBlocker.isStarted(displaySleepBlockerId)) {
      displaySleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else if (displaySleepBlockerId !== null) {
    if (powerSaveBlocker.isStarted(displaySleepBlockerId)) powerSaveBlocker.stop(displaySleepBlockerId);
    displaySleepBlockerId = null;
  }
  return { active: displaySleepBlockerId !== null && powerSaveBlocker.isStarted(displaySleepBlockerId) };
});
// ---- 远程更新 ----------------------------------------------------------------
// 只在打包后的应用里跑：开发模式（electron . 或 dev server）下 electron-updater
// 找不到 app-update.yml，会一路报错刷屏，所以这里直接关掉。
const updaterEnabled = !isDev && app.isPackaged;

function emitUpdateState(payload) {
  mainWindow?.webContents?.send('orbit-update-state', payload);
}

function prefersChinaUpdateMirrors() {
  const locale = app.getLocale?.() || '';
  const country = app.getLocaleCountryCode?.() || '';
  return /^zh(?:-|$)/i.test(locale) || String(country).toUpperCase() === 'CN';
}

function startVerifiedUpdateDownload(info = pendingUpdateInfo) {
  if (!info?.version) return Promise.reject(new Error('还没有可下载的更新'));
  const version = info.version;
  if (downloadedInstallerPath && downloadedInstallerVersion === version) {
    return Promise.resolve({ path: downloadedInstallerPath, source: 'cache' });
  }
  if (downloadedInstallerVersion && downloadedInstallerVersion !== version) {
    downloadedInstallerPath = '';
    downloadedInstallerVersion = '';
  }
  pendingUpdateInfo = info;
  return updateDownloadQueue.run(
    version,
    queuedVersion => pendingUpdateInfo?.version === queuedVersion,
    () => {
      emitUpdateState({ phase: 'downloading', percent: 0, version });
      return downloadVerifiedUpdate({
        updateInfo: info,
        destinationDir: path.join(app.getPath('temp'), 'orbit-music-updates', version),
        preferMirrors: prefersChinaUpdateMirrors(),
        onProgress: percent => {
          if (pendingUpdateInfo?.version === version) emitUpdateState({ phase: 'downloading', percent, version });
        },
        onRetry: state => {
          if (pendingUpdateInfo?.version === version) {
            emitUpdateState({ phase: 'downloading', percent: state.percent, reconnecting: true, version });
          }
        },
      }).then(result => {
        if (pendingUpdateInfo?.version !== version) return { ...result, superseded: true };
        downloadedInstallerPath = result.path;
        downloadedInstallerVersion = version;
        emitUpdateState({ phase: 'downloaded', version, source: result.source, resumed: result.resumed });
        return result;
      }).catch(error => {
        if (pendingUpdateInfo?.version === version) {
          emitUpdateState({ phase: 'error', message: error?.message || '更新下载失败', version });
        }
        throw error;
      });
    },
  );
}

async function checkForUpdates() {
  if (!updaterEnabled) return { ok: false, reason: 'dev' };
  if (updateCheckPromise) return updateCheckPromise;
  emitUpdateState({ phase: 'checking' });
  updateCheckPromise = checkForVerifiedUpdate({
    currentVersion: app.getVersion(),
    preferMirrors: prefersChinaUpdateMirrors(),
  }).then(result => {
    if (!result.available) {
      // 发布撤回或最新版本已不高于本机时，让仍在运行的旧下载失去 current 身份；
      // 它可以安全结束并保留缓存，但不能再把 UI 改回“可安装”。
      pendingUpdateInfo = null;
      downloadedInstallerPath = '';
      downloadedInstallerVersion = '';
      emitUpdateState({ phase: 'idle', version: result.info.version, source: result.source });
      return { ok: true, available: false, version: result.info.version, source: result.source };
    }
    pendingUpdateInfo = result.info;
    downloadedInstallerPath = '';
    downloadedInstallerVersion = '';
    emitUpdateState({ phase: 'available', version: result.info.version, source: result.source });
    // 检查成功后直接进入下载；中国区域的清单和安装包都优先使用镜像。
    startVerifiedUpdateDownload(result.info).catch(() => {});
    return { ok: true, available: true, version: result.info.version, source: result.source };
  }).catch(error => {
    emitUpdateState({ phase: 'error', message: error?.message || '检查更新失败' });
    return { ok: false, reason: error?.message || 'check-failed' };
  }).finally(() => { updateCheckPromise = null; });
  return updateCheckPromise;
}

handleMainIpc('orbit-app-version', () => ({ version: app.getVersion(), updaterEnabled }));
handleMainIpc('orbit-is-window-visible', () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()));
handleMainIpc('orbit-check-update', () => checkForUpdates());
handleMainIpc('orbit-download-update', async () => {
  if (!updaterEnabled) return { ok: false, reason: 'dev' };
  try {
    await startVerifiedUpdateDownload();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error?.message || 'download-failed' };
  }
});
let installingUpdate = false;
handleMainIpc('orbit-install-update', async () => {
  if (!updaterEnabled) return { ok: false, reason: 'dev' };
  if (installingUpdate) return { ok: false, reason: 'installing' };
  if (!downloadedInstallerPath || downloadedInstallerVersion !== pendingUpdateInfo?.version) {
    return { ok: false, reason: 'not-downloaded' };
  }
  installingUpdate = true;
  const installer = downloadedInstallerPath;
  const update = pendingUpdateInfo;
  const targetFile = update.files?.find(item => item?.sha512) || update;
  try {
    await verifyInstallerBeforeLaunch({
      filePath: installer,
      expectedSha512: targetFile?.sha512 || update.sha512,
      expectedSize: targetFile?.size || 0,
    });
  } catch (verifyError) {
    installingUpdate = false;
    downloadedInstallerPath = '';
    downloadedInstallerVersion = '';
    const message = verifyError?.message || '安装包安全校验未通过';
    emitUpdateState({ phase: 'error', message, version: pendingUpdateInfo?.version });
    return { ok: false, reason: message };
  }
  if (installer !== downloadedInstallerPath || update !== pendingUpdateInfo) {
    installingUpdate = false;
    return { ok: false, reason: 'superseded' };
  }
  try {
    await launchUpdate(installer, file => shell.openPath(file));
  } catch (error) {
    installingUpdate = false;
    const message = error?.message || '无法启动更新安装包';
    emitUpdateState({ phase: 'error', message, version: update.version });
    return { ok: false, reason: message };
  }
  isQuitting = true;
  setImmediate(() => app.quit());
  return { ok: true };
});

handleMainIpc('orbit-tray-state', (_event, next) => {
  trayPlaybackState = {
    playing: Boolean(next?.playing),
    title: String(next?.title || '').trim().slice(0, 120),
    artist: String(next?.artist || '').trim().slice(0, 80),
    hasTrack: Boolean(next?.hasTrack),
  };
  refreshTrayMenu();
  return { ok: true };
});

handleMainIpc('orbit-clear-qq-login', async () => {
  await session.fromPartition(QQ_LOGIN_PARTITION).clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage'] });
  await fetch(`${appUrl}/api/qq/logout`, { method: 'POST', headers: localApiHeaders() }).catch(() => {});
  return { ok: true };
});

handleMainIpc('orbit-clear-netease-login', async () => {
  await session.fromPartition(NETEASE_LOGIN_PARTITION).clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage'] });
  await fetch(`${appUrl}/api/netease/logout`, { method: 'POST', headers: localApiHeaders() }).catch(() => {});
  return { ok: true };
});

if (hasSingleInstanceLock) {
  app.on('second-instance', revealMainWindow);
  app.on('before-quit', () => {
    isQuitting = true;
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
  });
  app.whenReady().then(async () => {
    loadDesktopPrefs();
    watchQQPlaybackCookies();
    watchNeteaseCookies();
    ensureAppTray();
    await createWindow();
    // 窗口就绪后再检查更新，之前发的状态事件没有接收方会丢。
    if (updaterEnabled) checkForUpdates().catch(() => {});
  });
  app.on('window-all-closed', () => {
    cleanupKugouResolver();
    if (displaySleepBlockerId !== null && powerSaveBlocker.isStarted(displaySleepBlockerId)) powerSaveBlocker.stop(displaySleepBlockerId);
    displaySleepBlockerId = null;
    if (process.platform !== 'darwin') {
      localServerInstance?.server?.close?.();
      localServerInstance = null;
      localServerPromise = null;
      app.quit();
    }
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else revealMainWindow();
  });
}

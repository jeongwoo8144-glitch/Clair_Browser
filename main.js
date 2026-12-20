const { app, BrowserWindow, ipcMain, session, dialog, Menu, screen, webContents } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const { installChromeWebStore } = require('electron-chrome-web-store');

let mainWindow; // 마지막으로 포커스된 브라우저 창
const uiWindows = new Set();
const isUi = (contents) => [...uiWindows].some((win) => win.webContents === contents);
let extensions;
const privateSessions = new Map(); // Session -> partition 이름
let blockerReady;
let syncingTab = false; // 확장 시스템에 알리는 중에 되돌아오는 selectTab 콜백 무시
const adblockAllowlist = new Set(); // 사이트별 광고 차단 예외 도메인

function normalizeHost(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let h = raw.trim().toLowerCase();
  if (h.includes('://')) {
    try { h = new URL(h).hostname.toLowerCase(); } catch { return ''; }
  }
  return h.replace(/^www\./, '');
}

function isHostAllowlisted(host) {
  const h = normalizeHost(host);
  return !!h && adblockAllowlist.has(h);
}

async function loadAllowlist() {
  try {
    const file = path.join(app.getPath('userData'), 'adblock-allowlist.json');
    const list = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Array.isArray(list)) {
      for (const item of list) {
        const h = normalizeHost(item);
        if (h) adblockAllowlist.add(h);
      }
    }
  } catch {}
}

async function saveAllowlist() {
  const file = path.join(app.getPath('userData'), 'adblock-allowlist.json');
  await fs.writeFile(file, JSON.stringify([...adblockAllowlist], null, 2), 'utf8');
}

// 'Electron/…', 앱 이름이 들어간 UA는 일부 사이트(구글 로그인, 웹 스토어)가 거부함
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|clair)\/\S+/gi, '');

// 구글은 앱에 삽입된 Chromium 의 로그인을 거부하므로 로그인 페이지에서만 Firefox 로 알림
// shortcut: 헤더만 바꿈. 이동 중 setUserAgent 는 탐색이 무한 반복됨. 구글 정책이 바뀌면 다시 막힐 수 있음
const chromeMajor = process.versions.chrome.split('.')[0];
const LOGIN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${chromeMajor}.0) Gecko/20100101 Firefox/${chromeMajor}.0`;
const isGoogleLogin = (url) => url.startsWith('https://accounts.google.com/');

function spoofLoginHeaders(target) {
  target.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'page-preload.js') });
  target.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*'] }, ({ requestHeaders }, callback) => {
    for (const name of Object.keys(requestHeaders)) {
      if (/^(user-agent$|sec-ch-ua)/i.test(name)) delete requestHeaders[name];
    }
    callback({ requestHeaders: { ...requestHeaders, 'User-Agent': LOGIN_UA } });
  });
}

function sync(fn) {
  syncingTab = true;
  try { fn(); } finally { syncingTab = false; }
}

function createExtensionHost() {
  ElectronChromeExtensions.handleCRXProtocol(session.defaultSession); // 툴바 아이콘
  extensions = new ElectronChromeExtensions({
    session: session.defaultSession,
    createTab: (details) => new Promise((resolve, reject) => {
      const win = mainWindow;
      const onAttach = (_e, contents) => { clearTimeout(timer); resolve([contents, win]); };
      const timer = setTimeout(() => {
        win.webContents.removeListener('did-attach-webview', onAttach);
        reject(new Error('탭을 만들지 못했습니다'));
      }, 10000);
      win.webContents.once('did-attach-webview', onAttach);
      win.webContents.send('open-url-in-new-tab', details.url || 'https://www.google.com/');
    }),
    selectTab: (tab) => { if (!syncingTab) tab.hostWebContents?.send('select-tab', tab.id); },
    removeTab: (tab) => {
      if (!tab.isDestroyed()) tab.hostWebContents?.send('close-tab', tab.id);
    }
  });
}

function showContextMenu(contents, params) {
  const host = contents.hostWebContents;
  const openTab = (url) => host.send('open-url-in-new-tab', url, privateSessions.get(contents.session));
  const items = [];
  if (/^https?:/i.test(params.linkURL)) items.push({ label: '새 탭에서 링크 열기', click: () => openTab(params.linkURL) });
  if (params.selectionText) {
    items.push({ role: 'copy', label: '복사' });
    items.push({ label: '선택한 글 번역 (한국어)', click: () => openTab(`https://translate.google.com/?sl=auto&tl=ko&op=translate&text=${encodeURIComponent(params.selectionText)}`) });
  }
  if (params.isEditable) items.push({ role: 'paste', label: '붙여넣기' });
  items.push({ label: '새로고침', click: () => contents.reload() });
  const menu = Menu.buildFromTemplate(items);
  if (!privateSessions.has(contents.session)) {
    for (const item of extensions.getContextMenuItems(contents, params)) menu.append(item);
  }
  menu.popup({ window: BrowserWindow.fromWebContents(host) });
}

ipcMain.on('tab:activated', (event, id) => {
  const contents = webContents.fromId(id);
  if (isUi(event.sender) && contents?.getType() === 'webview' && contents.session === session.defaultSession) sync(() => extensions.selectTab(contents));
});

async function createWindow({ width = 1360, height = 860, x, y, query } = {}) {
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 800,
    minHeight: 560,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0f172a',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.bundle.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: true,
      spellcheck: false
    }
  });
  uiWindows.add(win);
  mainWindow = win;
  win.on('focus', () => { mainWindow = win; });
  win.on('closed', () => {
    uiWindows.delete(win);
    if (mainWindow === win) mainWindow = [...uiWindows].at(-1);
    // 창을 X 로 닫으면 탭 닫기를 거치지 않으므로 남은 비공개 저장 공간을 여기서 삭제
    for (const partition of privateSessions.values()) disposePrivate(partition);
  });

  // 탭(webview)마다 맞춤법 사전을 띄우지 않고, 안 보이는 탭은 CPU/타이머를 줄임
  win.webContents.on('will-attach-webview', (_e, webPreferences, params) => {
    if (params.partition?.startsWith('private-')) preparePrivateSession(params.partition);
    // 삽입된 <webview>가 Node 권한을 얻지 못하도록 강제
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.spellcheck = false;
    webPreferences.backgroundThrottling = true;
  });

  win.webContents.on('did-attach-webview', (_e, contents) => {
    // 비공개 탭은 확장 프로그램에 알리지 않음
    if (contents.session === session.defaultSession) sync(() => extensions.addTab(contents, win));
    forwardShortcuts(contents, win);
    contents.on('context-menu', (_e, params) => showContextMenu(contents, params));
    // 새 창 열기 요청(target="_blank" 등)을 렌더러의 새 탭 생성으로 전달
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) && !win.isDestroyed()) {
        win.webContents.send('open-url-in-new-tab', url, privateSessions.get(contents.session));
      }
      return { action: 'deny' };
    });
  });

  // 뒤로/앞으로를 Windows 명령으로 보내는 마우스·키보드 (버튼 신호로 오는 마우스는 page-preload.js)
  win.on('app-command', (_e, command) => {
    const key = { 'browser-backward': 'ArrowLeft', 'browser-forward': 'ArrowRight' }[command];
    if (key) win.webContents.send('shortcut', { key, altKey: true });
  });

  win.on('maximize', () => win.webContents.send('window-maximized', true));
  win.on('unmaximize', () => win.webContents.send('window-maximized', false));

  await win.loadFile(path.join(__dirname, 'index.html'), { query });
  return win;
}

const senderWindow = (event) => BrowserWindow.fromWebContents(event.sender);

ipcMain.handle('window:minimize', (event) => senderWindow(event)?.minimize());

ipcMain.handle('window:maximize', (event) => {
  const win = senderWindow(event);
  if (!win) return false;
  if (win.isMaximized()) {
    win.unmaximize();
    return false;
  }
  win.maximize();
  return true;
});

ipcMain.handle('window:close', (event) => senderWindow(event)?.close());

// 탭을 끌어내면 같은 주소(비공개 탭은 같은 저장 공간)를 여는 새 창을 만듦
const activeTabDrags = new Map();
let nextDragId = 1;

function findDropTargetWindow(excludeWin, cursor) {
  for (const w of uiWindows) {
    if (w === excludeWin || w.isDestroyed() || !w.isVisible() || w.isMinimized()) continue;
    const b = w.getBounds();
    // 상단 타이틀바 / 탭 스트립 영역 (여유 있게 56px)
    if (cursor.x >= b.x && cursor.x <= b.x + b.width && cursor.y >= b.y - 12 && cursor.y <= b.y + 56) {
      return w;
    }
  }
  return null;
}

function setDropHighlight(drag, targetWin) {
  if (drag.hoverWin === targetWin) return;
  if (drag.hoverWin && !drag.hoverWin.isDestroyed()) {
    drag.hoverWin.webContents.send('tab-drop-target', false);
  }
  drag.hoverWin = targetWin;
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.webContents.send('tab-drop-target', true);
  }
}

ipcMain.handle('tab:detach', async (event, url, partition) => {
  if (!isUi(event.sender)) return false;
  if (!/^(https?:\/\/|chrome-extension:\/\/|clair:\/\/newtab$)/i.test(url)) return false;
  if (partition && !String(partition).startsWith('private-')) return false;
  const { width, height } = senderWindow(event).getNormalBounds();
  const cursor = screen.getCursorScreenPoint();
  await createWindow({ width, height, x: cursor.x - 100, y: cursor.y - 20, query: partition ? { url, partition } : { url } });
  return true;
});

// 실시간 탭 드래그 분리 또는 단일 탭 창 이동 시작
ipcMain.handle('tab:drag-start', async (event, { mode, url, partition, offsetX = 100, offsetY = 20 }) => {
  if (!isUi(event.sender)) return null;
  if (!/^(https?:\/\/|chrome-extension:\/\/|clair:\/\/newtab$)/i.test(url)) return null;
  if (partition && !String(partition).startsWith('private-')) return null;

  const srcWin = senderWindow(event);
  const { width, height } = srcWin.getNormalBounds();
  const cursor = screen.getCursorScreenPoint();
  const dragId = nextDragId++;

  if (mode === 'window') {
    if (srcWin.isMaximized()) {
      srcWin.unmaximize();
      srcWin.setBounds({ x: Math.round(cursor.x - offsetX), y: Math.round(cursor.y - offsetY), width, height });
    }
    const bounds = srcWin.getBounds();
    const ox = Math.max(24, Math.min(bounds.width - 120, cursor.x - bounds.x));
    const oy = Math.max(8, Math.min(36, cursor.y - bounds.y));
    activeTabDrags.set(dragId, { win: srcWin, url, partition, offsetX: ox, offsetY: oy, width: bounds.width, height: bounds.height, hoverWin: null, mode: 'window' });
    return dragId;
  }

  // 멀티 탭에서 분리: 즉시 새 창 생성 후 커서 위치에 배치
  const newWin = await createWindow({
    width,
    height,
    x: Math.round(cursor.x - offsetX),
    y: Math.round(cursor.y - offsetY),
    query: partition ? { url, partition } : { url }
  });
  activeTabDrags.set(dragId, { win: newWin, url, partition, offsetX, offsetY, width, height, hoverWin: null, mode: 'detach' });
  return dragId;
});

ipcMain.on('tab:drag-move', (event, dragId) => {
  if (!isUi(event.sender)) return;
  const drag = activeTabDrags.get(dragId);
  if (!drag || drag.win.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const x = Math.round(cursor.x - drag.offsetX);
  const y = Math.round(cursor.y - drag.offsetY);
  drag.win.setPosition(x, y, false);

  const target = findDropTargetWindow(drag.win, cursor);
  setDropHighlight(drag, target);
  // 다른 창 탭 바 위로 올라가면 반투명하게 프리뷰
  drag.win.setOpacity(target ? 0.72 : 1);
});

ipcMain.handle('tab:drag-end', async (event, dragId) => {
  if (!isUi(event.sender)) return { merged: false };
  const drag = activeTabDrags.get(dragId);
  if (!drag) return { merged: false };
  activeTabDrags.delete(dragId);

  const target = drag.hoverWin;
  setDropHighlight(drag, null);

  if (!drag.win.isDestroyed()) {
    drag.win.setOpacity(1);
  }

  if (target && !target.isDestroyed()) {
    const cursor = screen.getCursorScreenPoint();
    const tb = target.getBounds();
    const relX = cursor.x - tb.x;
    // 대상 창에 탭을 먼저 붙인 뒤 드래그 창을 닫아야 비공개 파티션이 유지됨
    target.webContents.send('attach-tab', { url: drag.url, partition: drag.partition, clientX: relX });
    target.focus();
    setTimeout(() => {
      if (!drag.win.isDestroyed()) drag.win.close();
    }, 120);
    return { merged: true };
  }

  if (!drag.win.isDestroyed()) drag.win.focus();
  return { merged: false };
});

// 광고·추적 차단. 필터 목록은 캐시하고 일주일이 지나면 새로 받음
async function enableAdBlocking() {
  await loadAllowlist();
  const file = path.join(app.getPath('userData'), 'adblock-engine.bin');
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  let blocker;
  try {
    blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: file,
      read: async (p) => {
        if (Date.now() - (await fs.stat(p)).mtimeMs > WEEK_MS) throw new Error('stale');
        return fs.readFile(p);
      },
      write: fs.writeFile
    });
  } catch {
    blocker = ElectronBlocker.deserialize(await fs.readFile(file)); // 오프라인이면 지난 목록 사용
  }
  // 사이트별 예외 도메인은 네트워크·코스메틱 차단을 모두 건너뜀
  const origOnBeforeRequest = blocker.onBeforeRequest.bind(blocker);
  blocker.onBeforeRequest = (details, callback) => {
    const pageUrl = details.webContents && !details.webContents.isDestroyed() ? details.webContents.getURL() : details.referrer;
    if (isHostAllowlisted(pageUrl) || isHostAllowlisted(details.url)) {
      callback({ cancel: false });
      return;
    }
    return origOnBeforeRequest(details, callback);
  };
  const origMatch = blocker.match.bind(blocker);
  blocker.match = (request) => {
    if (isHostAllowlisted(request.sourceHostname) || isHostAllowlisted(request.hostname)) {
      return { match: false, redirect: undefined };
    }
    return origMatch(request);
  };
  // 차단 스크립트들이 같은 전역 이름을 선언해 서로 실패하므로 하나씩 함수로 감쌈
  const getCosmetics = blocker.getCosmeticsFilters.bind(blocker);
  blocker.getCosmeticsFilters = (options) => {
    if (isHostAllowlisted(options?.hostname)) {
      return { active: false, styles: '', scripts: [] };
    }
    const result = getCosmetics(options);
    return { ...result, scripts: result.scripts.map((s) => `(() => {\n${s}\n})();`) };
  };
  blockInSession(blocker, session.defaultSession);
  return blocker;
}

ipcMain.handle('adblock:get-allowlist', (event) => {
  if (!isUi(event.sender)) return [];
  return [...adblockAllowlist];
});

ipcMain.handle('adblock:toggle-host', async (event, host) => {
  if (!isUi(event.sender)) return { allowed: false, list: [] };
  const h = normalizeHost(host);
  if (!h) return { allowed: false, list: [...adblockAllowlist] };
  let allowed;
  if (adblockAllowlist.has(h)) {
    adblockAllowlist.delete(h);
    allowed = false;
  } else {
    adblockAllowlist.add(h);
    allowed = true;
  }
  await saveAllowlist().catch(() => {});
  const list = [...adblockAllowlist];
  for (const w of uiWindows) {
    if (!w.isDestroyed()) w.webContents.send('adblock-allowlist-updated', list);
  }
  return { allowed, host: h, list };
});

ipcMain.handle('data:export', async (event, { defaultName, htmlContent, jsonContent }) => {
  if (!isUi(event.sender)) return { ok: false };
  const win = senderWindow(event);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: '북마크 및 설정 내보내기',
    defaultPath: defaultName || 'clair-bookmarks.html',
    filters: [
      { name: 'HTML 북마크 (크롬/엣지 호환)', extensions: ['html'] },
      { name: 'Clair JSON 백업 (북마크+메모+설정)', extensions: ['json'] }
    ]
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  const isJson = filePath.toLowerCase().endsWith('.json');
  const payload = isJson ? String(jsonContent ?? '') : String(htmlContent ?? '');
  await fs.writeFile(filePath, payload, 'utf8');
  return { ok: true, filePath, format: isJson ? 'json' : 'html' };
});

ipcMain.handle('data:import', async (event) => {
  if (!isUi(event.sender)) return { ok: false };
  const win = senderWindow(event);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '북마크 또는 Clair 백업 가져오기',
    properties: ['openFile'],
    filters: [
      { name: '북마크 및 백업 파일 (*.html, *.json)', extensions: ['html', 'htm', 'json'] }
    ]
  });
  if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
  const stat = await fs.stat(filePaths[0]);
  if (stat.size > 10 * 1024 * 1024) return { ok: false, error: '파일이 너무 큽니다 (최대 10MB).' };
  const content = await fs.readFile(filePaths[0], 'utf8');
  return { ok: true, filePath: filePaths[0], content };
});

function blockInSession(blocker, target) {
  // 차단기는 세션마다 같은 IPC 핸들러를 다시 등록하려다 실패하므로 먼저 해제
  ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters');
  ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled');
  blocker.enableBlockingInSession(target);
}

// 비공개 탭: 'persist:' 없는 partition 은 메모리에만 존재. 캐시와 모든 권한 요청을 끔
function preparePrivateSession(partition) {
  const target = session.fromPartition(partition, { cache: false });
  if (privateSessions.has(target)) return;
  privateSessions.set(target, partition);
  spoofLoginHeaders(target);
  target.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  blockerReady.then((blocker) => blocker && blockInSession(blocker, target));
}

// 다른 창의 탭이 아직 쓰는 저장 공간은 남김
async function disposePrivate(partition) {
  for (const win of uiWindows) {
    const used = await win.webContents.executeJavaScript(`tabs.some((t) => t.partition === ${JSON.stringify(partition)})`);
    if (used) return;
  }
  const target = session.fromPartition(partition);
  await target.closeAllConnections();
  await Promise.all([target.clearStorageData(), target.clearCache(), target.clearAuthCache(), target.clearHostResolverCache()]);
}

ipcMain.handle('private:dispose', (event, partition) => {
  if (isUi(event.sender) && String(partition).startsWith('private-')) return disposePrivate(partition);
});

// 페이지에 포커스가 있어도 브라우저 단축키가 동작하게 함 (기본 메뉴의 Ctrl+W 창 닫기도 막음)
function forwardShortcuts(contents, win) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    const ctrl = input.control && !input.alt;
    const matched = (ctrl && input.shift && input.code === 'KeyN')
      || (ctrl && !input.shift && ['t', 'w', 'l', 'r'].includes(key))
      || key === 'f5' || (input.alt && (key === 'arrowleft' || key === 'arrowright'));
    if (!matched) return;
    event.preventDefault();
    if (ctrl && (key === 't' || key === 'l' || input.shift)) win.webContents.focus();
    win.webContents.send('shortcut', {
      key: input.code === 'KeyN' ? 'n' : input.key, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt
    });
  });
}

app.whenReady().then(async () => {
  blockerReady = enableAdBlocking().catch((err) => console.error('광고 차단을 켜지 못했습니다:', err.message));
  createExtensionHost();
  spoofLoginHeaders(session.defaultSession);
  await installChromeWebStore({
    session: session.defaultSession,
    allowUnpackedExtensions: true, // userData/Extensions 에 직접 넣은 폴더도 불러옴
    beforeInstall: async ({ localizedName, manifest }) => {
      const wants = [...(manifest.permissions || []), ...(manifest.host_permissions || [])];
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['설치', '취소'],
        defaultId: 1,
        cancelId: 1,
        message: `'${localizedName}' 확장 프로그램을 설치할까요?`,
        detail: `요청 권한: ${wants.join(', ') || '없음'}`
      });
      return { action: response === 0 ? 'allow' : 'deny' };
    }
  }).catch((err) => console.error('확장 프로그램:', err.message));
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});


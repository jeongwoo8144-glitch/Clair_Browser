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

function createWindow({ width = 1360, height = 860, x, y, query } = {}) {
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

  return win.loadFile(path.join(__dirname, 'index.html'), { query });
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
ipcMain.handle('tab:detach', async (event, url, partition) => {
  if (!isUi(event.sender)) return false;
  if (!/^(https?:\/\/|chrome-extension:\/\/|clair:\/\/newtab$)/i.test(url)) return false;
  if (partition && !String(partition).startsWith('private-')) return false;
  const { width, height } = senderWindow(event).getNormalBounds();
  const cursor = screen.getCursorScreenPoint();
  await createWindow({ width, height, x: cursor.x - 100, y: cursor.y - 20, query: partition ? { url, partition } : { url } });
  return true;
});

// 광고·추적 차단. 필터 목록은 캐시하고 일주일이 지나면 새로 받음
async function enableAdBlocking() {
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
  // 차단 스크립트들이 같은 전역 이름을 선언해 서로 실패하므로 하나씩 함수로 감쌈
  const getCosmetics = blocker.getCosmeticsFilters.bind(blocker);
  blocker.getCosmeticsFilters = (options) => {
    const result = getCosmetics(options);
    return { ...result, scripts: result.scripts.map((s) => `(() => {\n${s}\n})();`) };
  };
  blockInSession(blocker, session.defaultSession);
  return blocker;
}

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


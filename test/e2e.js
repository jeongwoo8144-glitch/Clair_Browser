const { app, BrowserWindow, webContents, session } = require('electron');
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
// shortcut: 마지막 실행의 프로필 폴더 하나는 %TEMP% 에 남음
const data = process.env.CLAIR_DATA || path.join(os.tmpdir(), 'clair-e2e');
if (!process.env.CLAIR_DATA) fs.rmSync(data, { recursive: true, force: true });
let rejections = 0;
process.on('unhandledRejection', (e) => { rejections++; console.log('REJECT', e.message); });
app.setPath('userData', data);
const ext = path.join(data, 'extensions', 'mark');
fs.mkdirSync(ext, { recursive: true });
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'mark', version: '1', action: { default_title: 'mark', default_popup: 'p.html' }, content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['c.js'] }] }));
fs.writeFileSync(path.join(ext, 'p.html'), '<title>popup</title>popup-ok');
fs.writeFileSync(path.join(ext, 'c.js'), "document.documentElement.dataset.ext='1'");
require(path.join(__dirname, '..', 'main.js'));

const TITLE = '<b id=pwn>x</b><img src=x onerror="window.pwned=1">';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, extra); };
async function until(fn, ms = 60000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await sleep(500); } return false; }

app.whenReady().then(async () => {
  const server = http.createServer((req, res) => { if (req.url.startsWith('/priv')) { res.setHeader('content-type', 'text/html'); res.setHeader('cache-control', 'max-age=3600'); return res.end('<title>privpage</title>private'); } res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(`<title>${TITLE.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title><body>ok</body>`); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const errors = [];
  app.on('web-contents-created', (_, c) => c.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); }));
  const win = await until(() => BrowserWindow.getAllWindows()[0]);
  const ui = (js) => win.webContents.executeJavaScript(js);
  await until(() => ui('tabs.length === 1'));
  const actions = "[...(document.querySelector('browser-action-list').shadowRoot?.querySelectorAll('[part=action]') ?? [])]";
  check('toolbar shows extension button', await until(() => ui(`${actions}.length === 1`), 10000));
  check('UA looks like Chrome', !/Electron|clair/i.test(app.userAgentFallback), app.userAgentFallback);
  check('adblock engine cached', await until(() => fs.existsSync(path.join(data, 'adblock-engine.bin')), 90000));
  await sleep(1000);
  await ui(`createTab('${url}', true); 1`);
  const page = await until(() => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.getURL() === url && !c.isLoading()));
  check('page loaded', !!page);
  check('extension content script ran', await until(() => page.executeJavaScript("document.documentElement.dataset.ext === '1'"), 10000));
  check('web page cannot reach store install API', await page.executeJavaScript("typeof chrome === 'undefined' || !chrome.webstorePrivate"));
  const probe = (u) => page.executeJavaScript(`fetch('${u}', {mode:'no-cors'}).then(() => 'loaded', () => 'blocked')`);
  check('ad request blocked', (await probe('https://securepubads.g.doubleclick.net/tag/js/gpt.js')) === 'blocked');
  check('normal request allowed', (await probe('https://example.com/')) === 'loaded');

  await until(() => ui('sidebarHistoryList.children.length > 0'), 10000);
  const h = await ui(`({ t: sidebarHistoryList.querySelector('.item-title').textContent, injected: !!document.getElementById('pwn'), pwned: !!window.pwned })`);
  check('history title is plain text', h.t === TITLE && !h.injected && !h.pwned, JSON.stringify(h));
  await ui('bookmarkStarBtn.click(); 1');
  await sleep(500);
  check('bookmark title is plain text', await ui(`!document.getElementById('pwn') && !window.pwned && bookmarks.at(-1).url === '${url}'`));

  const before = await ui('tabs.length');
  await page.executeJavaScript("window.open('file:///C:/'); 1", true);
  await sleep(1000);
  check('file:// popup ignored', (await ui('tabs.length')) === before);
  await page.executeJavaScript(`window.open('${url}?popup'); 1`, true);
  check('http popup opens tab', await until(() => ui(`tabs.length === ${before + 1}`), 5000));

  await ui(`(() => { const w = document.createElement('webview'); w.id = 'evil'; w.setAttribute('nodeintegration', ''); w.setAttribute('disablewebsecurity', ''); w.src = 'data:text/html,x'; document.body.appendChild(w); })(); 1`);
  const evil = await until(() => webContents.getAllWebContents().find((c) => c.getURL() === 'data:text/html,x' && !c.isLoading()));
  check('injected webview has no node', (await evil.executeJavaScript('typeof require + typeof process')) === 'undefinedundefined');

  // 확장 팝업: 활성 탭 기준으로 열려야 함
  await ui(`${actions}[0].click(); 1`);
  check('extension popup opens', await until(() => webContents.getAllWebContents().some((c) => c.getURL().endsWith('/p.html')), 10000));
  await ui('urlInput.focus(); 1');
  // chrome.tabs 가 보는 활성 탭이 화면의 활성 탭과 같아야 함
  const worker = await ui(`window.browserAPI && tabs.find((t) => t.id === activeTabId).wcId`);
  check('active tab has contents id', Number.isInteger(worker), String(worker));

  // 비공개 탭 (페이지에 포커스가 있는 상태에서 Ctrl+Shift+N)
  const key = (c, keyCode, modifiers) => { c.focus(); c.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); c.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); };
  const count = await ui('tabs.length');
  key(page, 'N', ['control', 'shift']);
  check('Ctrl+Shift+N from page opens private tab', await until(() => ui(`tabs.length === ${count + 1} && !!tabs.at(-1).partition`), 5000));
  const guest = (u) => until(() => webContents.getAllWebContents().find((c) => c.getURL() === u && !c.isLoading()), 15000);
  const MARK = 'zzSECRETzz';
  await ui(`navigateTab(tabs.at(-1), '${url}priv-${MARK}'); 1`);
  const a = await guest(`${url}priv-${MARK}`);
  await a.executeJavaScript(`document.cookie = 'k=${MARK}; max-age=9999'; localStorage.setItem('k', '${MARK}'); 1`);
  await a.executeJavaScript(`window.open('${url}priv-child'); 1`, true);
  const child = await guest(`${url}priv-child`);
  check('link from private tab stays in its session', child.session === a.session && a.session !== page.session);
  check('private session is memory only', a.session.storagePath === null);
  check('ad blocked in private tab', (await a.executeJavaScript("fetch('https://securepubads.g.doubleclick.net/tag/js/gpt.js',{mode:'no-cors'}).then(()=>'loaded',()=>'blocked')")) === 'blocked');
  await ui('createPrivateTab(); 1');
  await ui(`navigateTab(tabs.at(-1), '${url}priv-other'); 1`);
  const b = await guest(`${url}priv-other`);
  check('private tabs do not share data', (await b.executeJavaScript("document.cookie + String(localStorage.getItem('k'))")) === 'null');
  check('normal tab cannot see private data', (await page.executeJavaScript("document.cookie + String(localStorage.getItem('k'))")) === 'null');
  check('private visit not in history', await ui("!historyList.some((h) => h.url.includes('priv'))"));
  await ui('tabs.forEach((t) => (t.lastActive = 0)); 1');
  const kept = a.session;
  key(b, 'W', ['control']);
  check('Ctrl+W from page closes only the tab', await until(() => ui(`tabs.length === ${count + 2}`), 5000) && !win.isDestroyed());
  await ui("tabs.filter((t) => t.partition).forEach((t) => closeTab(t.id)); 1");
  await sleep(1500);
  check('closing private tabs wipes cookies', (await kept.cookies.get({})).length === 0);
  await session.defaultSession.cookies.flushStore();
  session.defaultSession.flushStorageData();
  await sleep(2000);
  const leaked = fs.readdirSync(data, { recursive: true }).filter((f) => { try { const s = fs.readFileSync(path.join(data, f)); return s.includes(MARK) || s.includes(Buffer.from(MARK, 'utf16le')); } catch { return false; } });
  check('nothing from private tab on disk', leaked.length === 0, leaked.join(','));

  // 구글 로그인 요청만 Firefox 헤더, 이동이 반복되지 않아야 함 (네트워크 필요)
  const sent = [];
  let starts = 0;
  session.defaultSession.webRequest.onSendHeaders({ urls: ['https://accounts.google.com/*', 'http://127.0.0.1/*'] }, (d) => sent.push(d));
  app.on('web-contents-created', (_, c) => c.on('did-start-navigation', (e) => { if (e.isMainFrame && e.url.startsWith('https://accounts.google.com/')) starts++; }));
  await ui(`createTab('https://accounts.google.com/', true); 1`);
  await sleep(10000);
  const uaOf = (prefix) => sent.filter((d) => d.url.startsWith(prefix)).map((d) => d.requestHeaders['User-Agent']);
  check('Google login request says Firefox', uaOf('https://accounts.google.com/').length > 0 && uaOf('https://accounts.google.com/').every((u) => /Firefox\//.test(u)));
  const login = webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.getURL().startsWith('https://accounts.google.com/'));
  check('login page navigator says Firefox', !!login && await login.executeJavaScript("/Firefox/.test(navigator.userAgent) && !navigator.userAgentData"));
  check('login navigation does not loop', starts > 0 && starts < 6, String(starts));
  await ui(`navigateTab(tabs.at(-1), '${url}again'); 1`);
  await sleep(2000);
  check('other requests still say Chrome', uaOf(`${url}again`).some((u) => /Chrome\//.test(u)));
  await ui('closeTab(tabs.at(-1).id); 1');

  // 방향키(영상 넘기기): 클릭 없이도 키보드 포커스가 페이지에 있어야 함
  // 실제 키 전달은 자동으로 못 보냄. 포커스 위치를 확인
  const focused = (c) => until(async () => webContents.getFocusedWebContents() === c && await ui("document.activeElement === getActiveTab().webview"), 5000);
  win.setAlwaysOnTop(true); win.show(); win.focus(); // 가려진 창은 페이지가 입력을 받지 않음
  await ui(`createTab('${url}k1', true); 1`);
  const k = await guest(`${url}k1`);
  check('new page has keyboard focus', !!await focused(k));
  await ui('urlInput.focus(); selectTab(tabs[0].id); selectTab(tabs.at(-1).id); 1');
  check('page focused after tab switch', !!await focused(k));
  await ui(`urlInput.focus(); urlInput.value = '${url}k2'; omniboxForm.requestSubmit(); 1`);
  await guest(`${url}k2`);
  check('page focused after address bar', !!await focused(k));
  // 마우스 옆면 버튼
  k.debugger.attach();
  const click = async (button) => { for (const type of ['mousePressed', 'mouseReleased']) await k.debugger.sendCommand('Input.dispatchMouseEvent', { type, button, x: 50, y: 50, clickCount: 1 }); };
  await click('back');
  check('mouse back button goes back', !!await until(() => k.getURL() === `${url}k1`, 5000));
  await sleep(500);
  await click('forward');
  check('mouse forward button goes forward', !!await until(() => k.getURL() === `${url}k2`, 5000));
  k.debugger.detach();
  win.emit('app-command', {}, 'browser-backward');
  check('Windows back command goes back', !!await until(() => k.getURL() === `${url}k1`, 5000));
  win.setAlwaysOnTop(false);
  await ui('closeTab(tabs.at(-1).id); 1');

  // 절전 후 복귀
  await ui(`tabs[1].lastActive = 0; sleepIdleTabs(); 1`);
  check('idle tab sleeps', await ui(`tabs[1].sleeping === true && !tabs[1].webview.getAttribute('src')`));
  await ui('selectTab(tabs[1].id); 1');
  check('sleeping tab wakes', await until(() => ui(`!tabs[1].sleeping && tabs[1].webview.getAttribute('src') === '${url}'`), 10000));
  check('window controls bridge', await ui("typeof window.browserAPI?.minimizeWindow === 'function'"));

  // 탭 끌어내기 -> 새 창
  const windows = () => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes('index.html'));
  const drag = async (w, id) => {
    const p = await w.webContents.executeJavaScript(`(() => { const t = tabs.find((t) => t.id === '${id}').tabBtn; t.scrollIntoView(); const r = t.getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`);
    w.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...p });
    w.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', modifiers: ['leftbuttondown'], x: p.x, y: p.y + 300 });
    w.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: p.x, y: p.y + 300 });
  };
  await ui(`createPrivateTab(); navigateTab(tabs.at(-1), '${url}priv-a'); 1`);
  const src = await guest(`${url}priv-a`);
  await src.executeJavaScript("document.cookie = 'k=keep'; 1");
  const part = await ui('tabs.at(-1).partition');
  await ui(`createTab('${url}priv-sib', true, '${part}'); 1`);
  await guest(`${url}priv-sib`);
  const moved = await ui('tabs.at(-2).id');
  const n = await ui('tabs.length');
  await drag(win, moved);
  const winB = await until(() => windows().length === 2 && windows().find((w) => w !== win), 10000);
  const ui2 = (js) => winB.webContents.executeJavaScript(js);
  check('dragged tab opens a new window', !!winB && await until(() => ui2(`tabs.length === 1 && tabs[0].url === '${url}priv-a' && tabs[0].partition === '${part}'`), 10000));
  check('dragged tab leaves the source window', await until(() => ui(`tabs.length === ${n - 1} && !tabs.some((t) => t.id === '${moved}')`), 5000));
  const inB = () => until(() => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.hostWebContents === winB.webContents && !c.isLoading()), 15000);
  const pageB = await inB();
  const cookie = async () => (await session.fromPartition(part).cookies.get({})).length;
  await ui('closeTab(tabs.at(-1).id); 1'); await sleep(2000);
  check('private cookie survives the move and closing the sibling', (await cookie()) === 1 && (await pageB.executeJavaScript('document.cookie')) === 'k=keep');
  const na = await ui('tabs.length');
  await pageB.executeJavaScript(`window.open('${url}fromB'); 1`, true);
  check('popup opens in its own window', await until(async () => (await ui2('tabs.length')) === 2, 5000) && (await ui('tabs.length')) === na);
  key(pageB, 'N', ['control', 'shift']);
  check('shortcut goes to its own window', await until(async () => (await ui2('tabs.length')) === 3, 5000) && (await ui('tabs.length')) === na);
  await ui2(`(() => { const w = document.createElement('webview'); w.setAttribute('nodeintegration', ''); w.src = 'data:text/html,y'; document.body.appendChild(w); })(); 1`);
  const evil2 = await until(() => webContents.getAllWebContents().find((c) => c.getURL() === 'data:text/html,y' && !c.isLoading()));
  check('new window webview has no node', (await evil2.executeJavaScript('typeof require + typeof process')) === 'undefinedundefined');
  await ui2(`bookmarks.push({ title: 'fromB', url: 'https://b.example/' }); saveStorage('nova_bookmarks', bookmarks); 1`);
  check('bookmarks sync across windows', await until(() => ui("bookmarks.some((x) => x.title === 'fromB')"), 5000));
  await ui2('window.browserAPI.closeWindow(); 1').catch(() => {});
  check('closing the window wipes its private data', await until(async () => windows().length === 1 && (await cookie()) === 0, 10000));
  await ui(`createTab('${url}plain', true); 1`);
  await guest(`${url}plain`);
  await drag(win, await ui('tabs.at(-1).id'));
  check('normal tab can be dragged out', !!await until(() => windows().length === 2, 10000));
  for (const w of windows()) if (w !== win) w.close();
  await sleep(1000);

  // Top 3 신기능 검증: 사이트별 광고 차단 토글, 세로 탭, 읽기 모드, 북마크 HTML 생성
  const top3Url = `${url}top3-check`;
  await ui(`createTab('${top3Url}', true); 1`);
  const top3Page = await guest(top3Url);
  await until(() => ui('getActiveTab()?.webviewReady === true'), 5000);
  await ui("window.browserAPI.toggleAdblockHost('127.0.0.1')");
  check('adblock shield allowlist lets ad load', (await top3Page.executeJavaScript("fetch('https://securepubads.g.doubleclick.net/tag/js/gpt.js', {mode:'no-cors'}).then(() => 'loaded', () => 'blocked')")) === 'loaded');
  await ui("window.browserAPI.toggleAdblockHost('127.0.0.1')");
  check('adblock shield re-enables blocking', (await top3Page.executeJavaScript("fetch('https://securepubads.g.doubleclick.net/tag/js/gpt.js', {mode:'no-cors'}).then(() => 'loaded', () => 'blocked')")) === 'blocked');

  await ui('verticalTabsBtn.click(); 1');
  check('vertical tabs layout toggles on', await ui("browserShell.classList.contains('vertical-tabs') && verticalTabRail.contains(tabStrip)"));
  await ui('verticalTabsBtn.click(); 1');
  check('vertical tabs layout toggles off', await ui("!browserShell.classList.contains('vertical-tabs') && !verticalTabRail.contains(tabStrip)"));

  await ui('readerModeBtn.click(); 1');
  check('reader mode renders article safely', await until(() => ui("!readerView.hidden && readerArticle.textContent.includes('ok') && !document.getElementById('pwn')"), 5000));
  await ui('readerModeBtn.click(); 1');
  check('reader mode closes cleanly', await ui('readerView.hidden === true'));
  check('bookmark HTML export format valid', await ui("buildNetscapeBookmarksHtml([{title:'Clair',url:'https://example.com'}]).includes('NETSCAPE-Bookmark-file-1')"));

  // 차단기의 숨김 규칙이 브라우저 화면(UI)에는 적용되지 않아야 함
  await win.webContents.reload(); await until(() => ui('tabs.length === 1')); await sleep(2000);
  await ui(`document.body.insertAdjacentHTML('beforeend', '<ins class="adsbygoogle" id="probe" style="width:10px;height:10px">a</ins><div id="ad-banner">a</div>'); 1`);
  await sleep(3000);
  check('UI not filtered', await ui(`['probe','ad-banner'].every((id) => getComputedStyle(document.getElementById(id)).display !== 'none')`));
  check('no unhandled rejections', rejections === 0, String(rejections));
  console.log('console errors:', JSON.stringify(errors.slice(0, 8)));
  console.log(`${results.filter(Boolean).length}/${results.length} passed; electron ${process.versions.electron}`);
  app.exit(results.every(Boolean) ? 0 : 1);
});

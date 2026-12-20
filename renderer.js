// 검색엔진 설정 목록 (Google, Naver, DuckDuckGo)
const SEARCH_ENGINES = [
  { id: 'google', name: 'Google', badge: 'G', searchUrl: 'https://www.google.com/search?q=' },
  { id: 'naver', name: 'NAVER', badge: 'N', searchUrl: 'https://search.naver.com/search.naver?query=' },
  { id: 'duckduckgo', name: 'DuckDuckGo', badge: 'D', searchUrl: 'https://duckduckgo.com/?q=' }
];

const DEFAULT_BOOKMARKS = [
  { title: 'NAVER', url: 'https://www.naver.com', icon: 'N' },
  { title: 'Google', url: 'https://www.google.com', icon: 'G' },
  { title: 'YouTube', url: 'https://www.youtube.com', icon: 'Y' },
  { title: 'GitHub', url: 'https://github.com', icon: 'GH' },
  { title: 'Wikipedia', url: 'https://ko.wikipedia.org', icon: 'W' },
  { title: 'Hacker News', url: 'https://news.ycombinator.com', icon: 'HN' }
];

const NEW_TAB_URL = 'clair://newtab';

// 브라우저 상태
let tabs = [];
let activeTabId = null;
let tabCounter = 0;
let currentEngineIndex = 0;
let bookmarks = loadStorage('nova_bookmarks', DEFAULT_BOOKMARKS);
let historyList = loadStorage('nova_history', []);
let adblockAllowlist = new Set();
let verticalTabsEnabled = localStorage.getItem('clair_vertical_tabs') === '1';
let readerFontSize = Number(localStorage.getItem('clair_reader_font_size')) || 18;
let readerTheme = localStorage.getItem('clair_reader_theme') || 'dark';

// DOM 참조
const browserShell = document.querySelector('.browser-shell');
const titlebar = document.querySelector('.titlebar');
const brandBadge = document.querySelector('.brand-badge');
const verticalTabRail = document.getElementById('vertical-tab-rail');
const tabStrip = document.getElementById('tab-strip');
const newTabBtn = document.getElementById('new-tab-btn');
const viewportsContainer = document.getElementById('viewports-container');
const newTabDashboard = document.getElementById('new-tab-dashboard');
const readerView = document.getElementById('reader-view');
const readerSite = document.getElementById('reader-site');
const readerArticle = document.getElementById('reader-article');
const readerModeBtn = document.getElementById('reader-mode-btn');
const verticalTabsBtn = document.getElementById('vertical-tabs-btn');
const adblockShieldBtn = document.getElementById('adblock-shield-btn');
const exportBookmarksBtn = document.getElementById('export-bookmarks-btn');
const importBookmarksBtn = document.getElementById('import-bookmarks-btn');
const bookmarkIoStatus = document.getElementById('bookmark-io-status');
const omniboxForm = document.getElementById('omnibox-form');
const urlInput = document.getElementById('url-input');
const engineBtn = document.getElementById('engine-btn');
const engineBadge = document.getElementById('engine-badge');
const ntpEngineLabel = document.getElementById('ntp-engine-label');
const ntpSearchForm = document.getElementById('ntp-search-form');
const ntpSearchInput = document.getElementById('ntp-search-input');
const ntpShortcuts = document.getElementById('ntp-shortcuts');
const backBtn = document.getElementById('back-btn');
const forwardBtn = document.getElementById('forward-btn');
const reloadBtn = document.getElementById('reload-btn');
const homeBtn = document.getElementById('home-btn');
const bookmarkStarBtn = document.getElementById('bookmark-star-btn');
const bookmarksBar = document.getElementById('bookmarks-bar');
const loadingBar = document.getElementById('loading-bar');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomLevelBadge = document.getElementById('zoom-level');
const devtoolsBtn = document.getElementById('devtools-btn');
const sidebarToggleBtn = document.getElementById('sidebar-toggle-btn');
const whaleSidebar = document.getElementById('whale-sidebar');
const quickMemoArea = document.getElementById('quick-memo-area');
const sidebarBookmarksList = document.getElementById('sidebar-bookmarks-list');
const sidebarHistoryList = document.getElementById('sidebar-history-list');
const clearHistoryBtn = document.getElementById('clear-history-btn');
const a11yStatus = document.getElementById('a11y-status');

function loadStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function announce(msg) {
  if (a11yStatus) a11yStatus.textContent = msg;
}

// 입력 문자열을 URL 또는 검색어로 판별하여 최종 URL 반환
function resolveInputToUrl(rawInput) {
  const input = rawInput.trim();
  if (!input) return NEW_TAB_URL;
  if (input === NEW_TAB_URL) return NEW_TAB_URL;

  // 이미 프로토콜이 있는 경우
  if (/^(https?|file|chrome-extension):\/\//i.test(input)) {
    return input;
  }

  // localhost 또는 IP 주소 형태
  if (/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?(\/.*)?$/i.test(input)) {
    return `http://${input}`;
  }

  // 공백이 없고 도메인 형태(예: naver.com, github.com/explore)인 경우
  if (!input.includes(' ') && /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/.*)?$/.test(input)) {
    return `https://${input}`;
  }

  // 그 외에는 현재 선택된 검색엔진 쿼리로 이동
  const engine = SEARCH_ENGINES[currentEngineIndex];
  return `${engine.searchUrl}${encodeURIComponent(input)}`;
}

// 비공개 탭: 탭마다 따로인 메모리 전용 저장 공간
function createPrivateTab() {
  createTab(NEW_TAB_URL, true, `private-${crypto.randomUUID()}`);
  urlInput.focus();
  announce('비공개 탭을 열었습니다. 탭을 닫으면 쿠키와 저장 데이터가 삭제됩니다.');
}

// 새 탭 생성
function createTab(initialUrl = NEW_TAB_URL, activate = true, partition = null) {
  const id = `tab-${++tabCounter}`;

  // 탭 버튼 생성
  const tabBtn = document.createElement('button');
  tabBtn.type = 'button';
  tabBtn.id = id;
  tabBtn.className = 'tab-item';
  tabBtn.setAttribute('role', 'tab');
  tabBtn.setAttribute('aria-selected', 'false');

  const favicon = document.createElement('img');
  favicon.className = 'tab-favicon';
  favicon.alt = '';
  favicon.draggable = false; // 기본 이미지 끌기가 탭 끌기를 끊지 않게
  favicon.hidden = true;

  const titleSpan = document.createElement('span');
  titleSpan.className = 'tab-title';
  titleSpan.textContent = partition ? '🕶 비공개 탭' : '새 탭';
  tabBtn.classList.toggle('tab-private', !!partition);

  const closeBtn = document.createElement('span');
  closeBtn.className = 'tab-close-btn';
  closeBtn.setAttribute('role', 'button');
  closeBtn.setAttribute('aria-label', '탭 닫기');
  closeBtn.title = '탭 닫기 (Ctrl+W)';
  closeBtn.innerHTML = `<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

  tabBtn.append(favicon, titleSpan, closeBtn);
  tabStrip.appendChild(tabBtn);

  // Electron <webview> 요소 생성 (src가 없으면 프로세스를 만들지 않음)
  const webview = makeWebview(partition);

  const tabObj = {
    id,
    url: initialUrl,
    partition,
    title: '새 탭',
    faviconUrl: '',
    isLoading: false,
    zoomFactor: 1.0,
    tabBtn,
    faviconEl: favicon,
    titleEl: titleSpan,
    webview,
    webviewReady: false,
    lastActive: Date.now(),
    sleeping: false
  };

  tabs.push(tabObj);
  wireTabEvents(tabObj, closeBtn);

  if (activate) {
    selectTab(id);
  }

  if (initialUrl !== NEW_TAB_URL) {
    navigateTab(tabObj, initialUrl);
  }

  return tabObj;
}

function animateTabFlip(el, prevPos, vertical = false) {
  const rect = el.getBoundingClientRect();
  const shift = prevPos - (vertical ? rect.top : rect.left);
  if (Math.abs(shift) < 1) return;
  el.style.transition = 'none';
  el.style.transform = vertical ? `translate3d(0, ${shift}px, 0)` : `translate3d(${shift}px, 0, 0)`;
  el.getBoundingClientRect();
  el.style.transition = 'transform 0.16s cubic-bezier(0.2, 0, 0, 1)';
  el.style.transform = '';
  const clear = () => { el.style.transition = ''; };
  el.addEventListener('transitionend', clear, { once: true });
  setTimeout(clear, 200);
}

function wireTabEvents(tab, closeBtn) {
  let drag = null;

  const resetTabVisual = () => {
    tab.tabBtn.classList.remove('is-dragging', 'is-detaching');
    tabStrip.classList.remove('is-reordering');
    tab.tabBtn.style.transform = '';
    tab.tabBtn.style.transition = '';
  };

  const finalizeDetach = async (state) => {
    if (state.finalized) return;
    state.finalized = true;
    const id = state.dragId;
    if (drag === state) drag = null;
    resetTabVisual();
    if (id != null) {
      await window.browserAPI?.endTabDrag(id);
      closeTab(tab.id);
    }
  };

  const finalizeWindowDrag = async (state) => {
    if (state.finalized) return;
    state.finalized = true;
    const id = state.dragId;
    if (drag === state) drag = null;
    if (id != null) await window.browserAPI?.endTabDrag(id);
  };

  tab.tabBtn.addEventListener('click', (e) => {
    if (closeBtn.contains(e.target)) return;
    selectTab(tab.id);
  });

  // 크롬 스타일 부드러운 탭 드래그: 스트립 내 FLIP 순서 변경 + 밖으로 끌면 즉시 창 분리 + 다른 창 합치기
  tab.tabBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || closeBtn.contains(e.target)) return;
    selectTab(tab.id);
    const rect = tab.tabBtn.getBoundingClientRect();
    tab.tabBtn.setPointerCapture(e.pointerId);
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      dragging: false,
      mode: null,
      starting: false,
      dragId: null,
      released: false,
      finalized: false,
      rafId: null
    };
  });

  tab.tabBtn.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;

    if (drag.mode === 'detach' || drag.mode === 'window') {
      if (drag.dragId != null && !drag.rafId) {
        const id = drag.dragId;
        drag.rafId = requestAnimationFrame(() => {
          if (drag) drag.rafId = null;
          window.browserAPI?.moveTabDrag(id);
        });
      }
      return;
    }

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      if (tabs.length === 1) {
        drag.mode = 'window';
        drag.starting = true;
        const state = drag;
        window.browserAPI?.startTabDrag({
          mode: 'window',
          url: tab.url,
          partition: tab.partition,
          offsetX: Math.round(e.clientX),
          offsetY: Math.round(e.clientY)
        }).then((id) => {
          state.dragId = id;
          if (state.released) finalizeWindowDrag(state);
          else if (id != null) window.browserAPI?.moveTabDrag(id);
        });
        return;
      }
      drag.dragging = true;
      tab.tabBtn.classList.add('is-dragging');
      tabStrip.classList.add('is-reordering');
    }

    const strip = tabStrip.getBoundingClientRect();
    const outside = verticalTabsEnabled
      ? (e.clientX > strip.right + 44 || e.clientX < strip.left - 30 || e.clientY < -20 || e.clientY > window.innerHeight + 20)
      : (e.clientY > strip.bottom + 36 || e.clientY < strip.top - 36 || e.clientX < -20 || e.clientX > window.innerWidth + 20);
    if (outside && !drag.starting) {
      drag.mode = 'detach';
      drag.starting = true;
      tab.tabBtn.style.transform = '';
      tab.tabBtn.classList.add('is-detaching');
      const state = drag;
      window.browserAPI?.startTabDrag({
        mode: 'detach',
        url: tab.url,
        partition: tab.partition,
        offsetX: Math.round(state.offsetX + 44),
        offsetY: Math.round(state.offsetY + 6)
      }).then((id) => {
        state.dragId = id;
        if (state.released) finalizeDetach(state);
        else if (id != null) window.browserAPI?.moveTabDrag(id);
      });
      return;
    }

    // 탭 스트립 내 실시간 이동 + FLIP 이웃 탭 스왑 (가로/세로 탭 모두 지원)
    const idx = tabs.indexOf(tab);
    if (verticalTabsEnabled) {
      tab.tabBtn.style.transform = `translate3d(0, ${dy}px, 0)`;
      const curRect = tab.tabBtn.getBoundingClientRect();
      const center = curRect.top + curRect.height / 2;
      let swapped = false;
      if (idx > 0) {
        const prev = tabs[idx - 1];
        const prevRect = prev.tabBtn.getBoundingClientRect();
        if (center < prevRect.top + prevRect.height / 2) {
          tabs[idx] = prev;
          tabs[idx - 1] = tab;
          const beforeSwap = tab.tabBtn.getBoundingClientRect().top;
          tabStrip.insertBefore(tab.tabBtn, prev.tabBtn);
          const afterSwap = tab.tabBtn.getBoundingClientRect().top;
          drag.startY += (afterSwap - beforeSwap);
          tab.tabBtn.style.transform = `translate3d(0, ${e.clientY - drag.startY}px, 0)`;
          animateTabFlip(prev.tabBtn, prevRect.top, true);
          swapped = true;
        }
      }
      if (!swapped && idx < tabs.length - 1) {
        const next = tabs[idx + 1];
        const nextRect = next.tabBtn.getBoundingClientRect();
        if (center > nextRect.top + nextRect.height / 2) {
          tabs[idx] = next;
          tabs[idx + 1] = tab;
          const beforeSwap = tab.tabBtn.getBoundingClientRect().top;
          tabStrip.insertBefore(next.tabBtn, tab.tabBtn);
          const afterSwap = tab.tabBtn.getBoundingClientRect().top;
          drag.startY += (afterSwap - beforeSwap);
          tab.tabBtn.style.transform = `translate3d(0, ${e.clientY - drag.startY}px, 0)`;
          animateTabFlip(next.tabBtn, nextRect.top, true);
        }
      }
    } else {
      tab.tabBtn.style.transform = `translate3d(${dx}px, 0, 0)`;
      const curRect = tab.tabBtn.getBoundingClientRect();
      const center = curRect.left + curRect.width / 2;
      let swapped = false;
      if (idx > 0) {
        const prev = tabs[idx - 1];
        const prevRect = prev.tabBtn.getBoundingClientRect();
        if (center < prevRect.left + prevRect.width / 2) {
          tabs[idx] = prev;
          tabs[idx - 1] = tab;
          const beforeSwap = tab.tabBtn.getBoundingClientRect().left;
          tabStrip.insertBefore(tab.tabBtn, prev.tabBtn);
          const afterSwap = tab.tabBtn.getBoundingClientRect().left;
          drag.startX += (afterSwap - beforeSwap);
          tab.tabBtn.style.transform = `translate3d(${e.clientX - drag.startX}px, 0, 0)`;
          animateTabFlip(prev.tabBtn, prevRect.left, false);
          swapped = true;
        }
      }
      if (!swapped && idx < tabs.length - 1) {
        const next = tabs[idx + 1];
        const nextRect = next.tabBtn.getBoundingClientRect();
        if (center > nextRect.left + nextRect.width / 2) {
          tabs[idx] = next;
          tabs[idx + 1] = tab;
          const beforeSwap = tab.tabBtn.getBoundingClientRect().left;
          tabStrip.insertBefore(next.tabBtn, tab.tabBtn);
          const afterSwap = tab.tabBtn.getBoundingClientRect().left;
          drag.startX += (afterSwap - beforeSwap);
          tab.tabBtn.style.transform = `translate3d(${e.clientX - drag.startX}px, 0, 0)`;
          animateTabFlip(next.tabBtn, nextRect.left, false);
        }
      }
    }
  });

  const onPointerEnd = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const state = drag;
    state.released = true;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (tab.tabBtn.hasPointerCapture(e.pointerId)) {
      tab.tabBtn.releasePointerCapture(e.pointerId);
    }

    if (state.mode === 'detach') {
      if (state.dragId != null) finalizeDetach(state);
      return;
    }
    if (state.mode === 'window') {
      if (state.dragId != null) finalizeWindowDrag(state);
      else drag = null;
      return;
    }

    drag = null;
    if (state.dragging) {
      tab.tabBtn.style.transition = 'transform 0.14s cubic-bezier(0.2, 0, 0, 1)';
      tab.tabBtn.style.transform = 'translate3d(0, 0, 0)';
      setTimeout(resetTabVisual, 150);
    } else {
      resetTabVisual();
    }
  };

  tab.tabBtn.addEventListener('pointerup', onPointerEnd);
  tab.tabBtn.addEventListener('pointercancel', onPointerEnd);

  // 마우스 휠 클릭(가운데 버튼)으로 탭 닫기
  tab.tabBtn.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      closeTab(tab.id);
    }
  });

  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTab(tab.id);
  });

  wireWebviewEvents(tab);
}

// ---- 메모리 최적화: webview 생성/정리/탭 절전 ----
const TAB_SLEEP_MS = 2 * 60 * 1000; // 2분 동안 안 본 탭은 절전(메모리 해제)

function makeWebview(partition) {
  const w = document.createElement('webview');
  w.className = 'browser-webview';
  w.setAttribute('allowpopups', '');
  if (partition) w.setAttribute('partition', partition);
  w.hidden = true;
  viewportsContainer.appendChild(w);
  return w;
}

// 탭의 webview를 빈 webview로 교체해 페이지 프로세스와 메모리를 해제
function discardWebview(tab) {
  if (!tab.webview.getAttribute('src')) return;
  const old = tab.webview;
  const fresh = makeWebview(tab.partition);
  fresh.hidden = old.hidden;
  old.remove();
  tab.webview = fresh;
  tab.wcId = null;
  tab.webviewReady = false;
  tab.isLoading = false;
  wireWebviewEvents(tab);
}

function sleepIdleTabs() {
  const now = Date.now();
  for (const t of tabs) {
    if (t.id === activeTabId || t.partition || t.sleeping || t.url === NEW_TAB_URL) continue;
    if (now - t.lastActive < TAB_SLEEP_MS) continue;
    let audible = false;
    try {
      audible = t.webviewReady && t.webview.isCurrentlyAudible();
    } catch {
      // ignore
    }
    if (audible) continue; // 음악/영상 재생 중인 탭은 유지
    discardWebview(t);
    t.sleeping = true;
    t.tabBtn.classList.add('tab-sleeping');
  }
}
setInterval(sleepIdleTabs, 30000);

function wireWebviewEvents(tab) {
  const wv = tab.webview;

  wv.addEventListener('dom-ready', () => {
    tab.webviewReady = true;
    tab.wcId = wv.getWebContentsId();
    if (tab.id === activeTabId) window.browserAPI?.tabActivated(tab.wcId);
    if (tab.zoomFactor !== 1.0) wv.setZoomFactor(tab.zoomFactor);
    if (tab.id === activeTabId) {
      // 처음 붙는 webview 는 앞선 focus() 가 안 먹음. 주소창 입력 중이면 뺏지 않음
      if (document.activeElement === document.body || document.activeElement === wv) {
        wv.blur();
        focusPage(tab);
      }
      updateToolbarState();
    }
  });

  wv.addEventListener('did-start-loading', () => {
    tab.isLoading = true;
    if (tab.id === activeTabId) {
      loadingBar.hidden = false;
      updateToolbarState();
    }
  });

  wv.addEventListener('did-stop-loading', () => {
    tab.isLoading = false;
    if (tab.id === activeTabId) {
      loadingBar.hidden = true;
      updateToolbarState();
    }
  });

  wv.addEventListener('page-title-updated', (e) => {
    tab.title = e.title || tab.url;
    tab.titleEl.textContent = tab.partition ? `🕶 ${tab.title}` : tab.title;
    tab.tabBtn.title = tab.title;
    if (tab.id === activeTabId) {
      document.title = `${tab.title} - Clair`;
    }
    if (!tab.partition) recordHistory(tab.title, tab.url);
  });

  wv.addEventListener('page-favicon-updated', (e) => {
    if (!tab.partition && e.favicons && e.favicons.length > 0) {
      tab.faviconUrl = e.favicons[0];
      tab.faviconEl.src = tab.faviconUrl;
      tab.faviconEl.hidden = false;
    }
  });

  const handleUrlChange = (url) => {
    if (!url || url === 'about:blank') return;
    tab.url = url;
    if (tab.id === activeTabId) {
      urlInput.value = url;
      updateToolbarState();
    }
  };

  wv.addEventListener('did-navigate', (e) => handleUrlChange(e.url));
  wv.addEventListener('did-navigate-in-page', (e) => {
    if (e.isMainFrame) handleUrlChange(e.url);
  });
}

// 키보드(영상 방향키 등)는 webview 에 포커스가 있어야 페이지로 감
function focusPage(tab) {
  if (tab.url !== NEW_TAB_URL) tab.webview.focus();
}

function selectTab(tabId) {
  const target = tabs.find((t) => t.id === tabId);
  if (!target) return;

  const prev = getActiveTab();
  if (prev) prev.lastActive = Date.now();
  activeTabId = tabId;
  if (target.webviewReady) window.browserAPI?.tabActivated(target.wcId);

  for (const t of tabs) {
    const isSelected = t.id === tabId;
    t.tabBtn.setAttribute('aria-selected', String(isSelected));
    t.tabBtn.toggleAttribute('focusgroupstart', isSelected);

    if (isSelected) {
      const isNewTab = t.url === NEW_TAB_URL;
      t.lastActive = Date.now();
      if (t.sleeping) {
        // 절전 탭 깨우기: 마지막 주소를 다시 불러옴
        t.sleeping = false;
        t.tabBtn.classList.remove('tab-sleeping');
        if (!isNewTab) t.webview.src = t.url;
      }
      newTabDashboard.hidden = !isNewTab;
      t.webview.hidden = isNewTab || !!t.readerMode;
      t.tabBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      t.webview.hidden = true;
    }
  }

  syncReaderOverlay(target);
  focusPage(target);
  updateToolbarState();
}

function closeTab(tabId) {
  const index = tabs.findIndex((t) => t.id === tabId);
  if (index === -1) return;

  const [removed] = tabs.splice(index, 1);
  removed.tabBtn.remove();
  removed.webview.remove();
  // 같은 저장 공간을 쓰는 탭이 더 없으면 즉시 삭제
  if (removed.partition && !tabs.some((t) => t.partition === removed.partition)) {
    window.browserAPI?.disposePrivate(removed.partition);
  }

  if (tabs.length === 0) {
    createTab(NEW_TAB_URL, true);
    return;
  }

  if (activeTabId === tabId) {
    const nextTab = tabs[Math.min(index, tabs.length - 1)];
    selectTab(nextTab.id);
  }
}

// 페이지를 새 창에서 다시 여는 방식이라 입력 중이던 내용·재생 위치·뒤로 기록은 넘어가지 않음
async function detachTab(tab) {
  if (tabs.length < 2) return;
  // 새 창이 탭을 만든 뒤에 닫아야 비공개 저장 공간이 유지됨
  if (await window.browserAPI?.detachTab(tab.url, tab.partition)) closeTab(tab.id);
}

function navigateTab(tab, rawInput) {
  const targetUrl = resolveInputToUrl(rawInput);
  tab.url = targetUrl;
  tab.readerMode = false;
  tab.readerData = null;
  if (tab.id === activeTabId) readerView.hidden = true;

  if (targetUrl === NEW_TAB_URL) {
    discardWebview(tab); // 홈으로 가면 이전 페이지를 메모리에서 내림
    tab.title = '새 탭';
    tab.titleEl.textContent = tab.partition ? '🕶 비공개 탭' : '새 탭';
    tab.faviconEl.hidden = true;
    newTabDashboard.hidden = false;
    tab.webview.hidden = true;
    urlInput.value = '';
    loadingBar.hidden = true;
    updateToolbarState();
    return;
  }

  newTabDashboard.hidden = true;
  tab.webview.hidden = false;
  urlInput.value = targetUrl;
  tab.webview.src = targetUrl;
  focusPage(tab);
  updateToolbarState();
}

function getActiveTab() {
  return tabs.find((t) => t.id === activeTabId) || null;
}

function updateToolbarState() {
  const tab = getActiveTab();
  if (!tab) return;

  const isNewTab = tab.url === NEW_TAB_URL;
  urlInput.value = isNewTab ? '' : tab.url;
  loadingBar.hidden = !tab.isLoading;

  let canGoBack = false;
  let canGoForward = false;
  if (!isNewTab && tab.webviewReady) {
    try {
      canGoBack = tab.webview.canGoBack();
      canGoForward = tab.webview.canGoForward();
    } catch {
      // ignore if webview not attached yet
    }
  }

  backBtn.setAttribute('aria-disabled', String(!canGoBack));
  forwardBtn.setAttribute('aria-disabled', String(!canGoForward));

  // 북마크 여부 확인
  const isBookmarked = bookmarks.some((b) => b.url === tab.url);
  bookmarkStarBtn.setAttribute('aria-pressed', String(isBookmarked));

  // 사이트별 광고 차단 방패 상태
  const host = getNormalizedHost(tab.url);
  if (!host) {
    adblockShieldBtn.disabled = true;
    adblockShieldBtn.classList.remove('is-off');
    adblockShieldBtn.setAttribute('aria-pressed', 'true');
    adblockShieldBtn.title = '웹 페이지에서 사이트별 광고 차단을 제어할 수 있습니다';
  } else {
    const isOff = adblockAllowlist.has(host);
    adblockShieldBtn.disabled = false;
    adblockShieldBtn.classList.toggle('is-off', isOff);
    adblockShieldBtn.setAttribute('aria-pressed', String(!isOff));
    adblockShieldBtn.title = isOff
      ? `${host}: 광고 차단 꺼짐 (클릭하여 다시 켜기)`
      : `${host}: 광고 차단 켜짐 (클릭하여 이 사이트 예외 추가)`;
  }

  // 읽기 모드 상태
  const canRead = /^https?:\/\//i.test(tab.url);
  readerModeBtn.disabled = !canRead;
  readerModeBtn.setAttribute('aria-pressed', String(!!tab.readerMode));

  // 배율 표시
  zoomLevelBadge.textContent = `${Math.round(tab.zoomFactor * 100)}%`;
}

function getNormalizedHost(url) {
  if (!/^https?:\/\//i.test(url || '')) return '';
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---- 세로 탭 레이아웃 전환 ----
function applyVerticalTabs(enabled) {
  verticalTabsEnabled = !!enabled;
  localStorage.setItem('clair_vertical_tabs', verticalTabsEnabled ? '1' : '0');
  browserShell.classList.toggle('vertical-tabs', verticalTabsEnabled);
  verticalTabRail.hidden = !verticalTabsEnabled;
  verticalTabsBtn.setAttribute('aria-pressed', String(verticalTabsEnabled));
  if (verticalTabsEnabled) {
    verticalTabRail.appendChild(tabStrip);
    verticalTabRail.appendChild(newTabBtn);
  } else {
    brandBadge.after(tabStrip, newTabBtn);
  }
}

// ---- 읽기 모드 (Reader Mode) ----
function applyReaderAppearance() {
  readerView.dataset.theme = readerTheme;
  readerArticle.style.setProperty('--reader-font-size', `${readerFontSize}px`);
  document.querySelectorAll('.reader-theme-btn').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.readerTheme === readerTheme));
  });
}

function syncReaderOverlay(tab) {
  if (!tab || !tab.readerMode || !tab.readerData) {
    readerView.hidden = true;
    return;
  }
  renderReaderData(tab.readerData);
  readerView.hidden = false;
}

function renderReaderData(data) {
  readerSite.textContent = data.site || data.url || '';
  readerArticle.textContent = '';
  const h1 = document.createElement('h1');
  h1.textContent = data.title || '제목 없음';
  readerArticle.appendChild(h1);

  if (data.meta) {
    const meta = document.createElement('p');
    meta.className = 'reader-meta';
    meta.textContent = data.meta;
    readerArticle.appendChild(meta);
  }

  for (const block of data.blocks || []) {
    if (block.type === 'img') {
      if (!/^https?:\/\//i.test(block.src || '')) continue;
      const img = document.createElement('img');
      img.src = block.src;
      img.alt = block.alt || '';
      img.loading = 'lazy';
      readerArticle.appendChild(img);
    } else if (block.type === 'list') {
      const list = document.createElement(block.ordered ? 'ol' : 'ul');
      for (const item of block.items || []) {
        const li = document.createElement('li');
        li.textContent = item;
        list.appendChild(li);
      }
      readerArticle.appendChild(list);
    } else {
      const tag = ['h2', 'h3', 'blockquote', 'pre'].includes(block.type) ? block.type : 'p';
      const el = document.createElement(tag);
      el.textContent = block.text || '';
      readerArticle.appendChild(el);
    }
  }
  readerArticle.scrollTop = 0;
}

async function toggleReaderMode() {
  const tab = getActiveTab();
  if (!tab || !/^https?:\/\//i.test(tab.url) || !tab.webviewReady) return;

  if (tab.readerMode) {
    tab.readerMode = false;
    readerView.hidden = true;
    tab.webview.hidden = false;
    updateToolbarState();
    return;
  }

  try {
    const extracted = await tab.webview.executeJavaScript(`(() => {
      const pickRoot = () => {
        const direct = document.querySelector('article, main, [role="main"]');
        if (direct && (direct.innerText || '').trim().length > 200) return direct;
        let best = document.body;
        let bestScore = 0;
        for (const el of document.querySelectorAll('article, main, section, div')) {
          const textLen = (el.innerText || '').trim().length;
          if (textLen < 200 || textLen > 200000) continue;
          const pCount = el.querySelectorAll('p').length;
          const linkLen = [...el.querySelectorAll('a')].reduce((s, a) => s + (a.innerText || '').length, 0);
          const score = pCount * 40 + textLen * (1 - Math.min(0.9, linkLen / Math.max(1, textLen)));
          if (score > bestScore) { bestScore = score; best = el; }
        }
        return best || document.body;
      };
      const root = pickRoot();
      const blocks = [];
      const seen = new Set();
      const skip = 'nav, header, footer, aside, script, style, noscript, form, button, [aria-hidden="true"]';
      for (const el of root.querySelectorAll('h2, h3, p, blockquote, pre, ul, ol, img')) {
        if (el.closest(skip)) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'img') {
          const src = el.currentSrc || el.src || '';
          if (src && (el.naturalWidth || 300) >= 180) blocks.push({ type: 'img', src, alt: el.alt || '' });
          continue;
        }
        if (tag === 'ul' || tag === 'ol') {
          const items = [...el.children].map((li) => (li.innerText || '').trim()).filter(Boolean);
          if (items.length) blocks.push({ type: 'list', ordered: tag === 'ol', items });
          continue;
        }
        if (tag === 'p' && el.closest('blockquote, li')) continue;
        const text = (el.innerText || '').trim();
        if (!text || text.length < (tag === 'p' ? 20 : 2) || seen.has(text)) continue;
        seen.add(text);
        blocks.push({ type: tag, text });
        if (blocks.length >= 250) break;
      }
      if (blocks.length === 0) {
        const fallback = (document.body?.innerText || '').trim().slice(0, 12000);
        if (fallback) blocks.push({ type: 'p', text: fallback });
      }
      const h1 = document.querySelector('h1')?.innerText?.trim();
      const byline = document.querySelector('meta[name="author"]')?.content || '';
      return {
        title: h1 || document.title || location.hostname,
        site: location.hostname,
        url: location.href,
        meta: [byline, location.hostname].filter(Boolean).join(' · '),
        blocks
      };
    })()`);

    tab.readerData = extracted;
    tab.readerMode = true;
    tab.webview.hidden = true;
    syncReaderOverlay(tab);
    updateToolbarState();
    announce('읽기 모드가 켜졌습니다.');
  } catch {
    announce('이 페이지에서는 읽기 모드를 추출할 수 없습니다.');
  }
}

// ---- 북마크 & 설정 내보내기 / 가져오기 (HTML & JSON) ----
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildNetscapeBookmarksHtml(list) {
  const items = list
    .filter((b) => /^https?:\/\//i.test(b.url || ''))
    .map((b) => `        <DT><A HREF="${escapeHtml(b.url)}">${escapeHtml(b.title || b.url)}</A>`)
    .join('\n');
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Clair Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n    <DT><H3>Clair 북마크</H3>\n    <DL><p>\n${items}\n    </DL><p>\n</DL><p>\n`;
}

function showBookmarkIoStatus(msg) {
  bookmarkIoStatus.textContent = msg;
  bookmarkIoStatus.hidden = false;
  clearTimeout(showBookmarkIoStatus._t);
  showBookmarkIoStatus._t = setTimeout(() => { bookmarkIoStatus.hidden = true; }, 4000);
}

async function exportBookmarksAndSettings() {
  if (!window.browserAPI?.exportDataFile) return;
  const jsonPayload = JSON.stringify({
    app: 'Clair',
    version: 1,
    exportedAt: new Date().toISOString(),
    bookmarks,
    quickMemo: localStorage.getItem('nova_quick_memo') || '',
    searchEngine: SEARCH_ENGINES[currentEngineIndex]?.id || 'google',
    verticalTabs: verticalTabsEnabled
  }, null, 2);
  const res = await window.browserAPI.exportDataFile({
    defaultName: 'clair-bookmarks.html',
    htmlContent: buildNetscapeBookmarksHtml(bookmarks),
    jsonContent: jsonPayload
  });
  if (res?.ok) {
    showBookmarkIoStatus(res.format === 'json' ? 'Clair JSON 백업을 저장했습니다.' : 'HTML 북마크 파일을 저장했습니다.');
  }
}

async function importBookmarksAndSettings() {
  if (!window.browserAPI?.importDataFile) return;
  const res = await window.browserAPI.importDataFile();
  if (!res?.ok || !res.content) return;

  const existing = new Set(bookmarks.map((b) => b.url));
  let added = 0;

  if (res.filePath.toLowerCase().endsWith('.json')) {
    try {
      const data = JSON.parse(res.content);
      const list = Array.isArray(data) ? data : (Array.isArray(data.bookmarks) ? data.bookmarks : []);
      for (const b of list) {
        if (!b || !/^https?:\/\//i.test(b.url || '') || existing.has(b.url)) continue;
        existing.add(b.url);
        bookmarks.push({ title: String(b.title || b.url).slice(0, 80), url: b.url, icon: String(b.icon || b.title || '?').slice(0, 2).toUpperCase() });
        added++;
      }
      if (typeof data.quickMemo === 'string' && data.quickMemo && !quickMemoArea.value) {
        quickMemoArea.value = data.quickMemo;
        localStorage.setItem('nova_quick_memo', data.quickMemo);
      }
      if (typeof data.verticalTabs === 'boolean') applyVerticalTabs(data.verticalTabs);
      if (typeof data.searchEngine === 'string') {
        const idx = SEARCH_ENGINES.findIndex((e) => e.id === data.searchEngine);
        if (idx !== -1) {
          currentEngineIndex = idx;
          engineBadge.textContent = SEARCH_ENGINES[idx].badge;
          ntpEngineLabel.textContent = SEARCH_ENGINES[idx].name;
        }
      }
    } catch {
      showBookmarkIoStatus('JSON 파일 형식이 올바르지 않습니다.');
      return;
    }
  } else {
    const doc = new DOMParser().parseFromString(res.content, 'text/html');
    for (const a of doc.querySelectorAll('a[href]')) {
      const url = a.getAttribute('href') || '';
      if (!/^https?:\/\//i.test(url) || existing.has(url)) continue;
      const title = (a.textContent || url).trim().slice(0, 80);
      existing.add(url);
      bookmarks.push({ title, url, icon: title.slice(0, 2).toUpperCase() });
      added++;
    }
  }

  saveStorage('nova_bookmarks', bookmarks);
  renderBookmarks();
  updateToolbarState();
  showBookmarkIoStatus(added > 0 ? `북마크 ${added}개를 가져왔습니다.` : '새로 추가할 북마크가 없습니다 (이미 존재).');
}

// 검색엔진 전환
function cycleSearchEngine() {
  currentEngineIndex = (currentEngineIndex + 1) % SEARCH_ENGINES.length;
  const engine = SEARCH_ENGINES[currentEngineIndex];
  engineBadge.textContent = engine.badge;
  ntpEngineLabel.textContent = engine.name;
  announce(`기본 검색엔진이 ${engine.name}(으)로 변경되었습니다.`);
}

// 북마크 렌더링
function renderBookmarks() {
  bookmarksBar.innerHTML = '';
  sidebarBookmarksList.innerHTML = '';
  ntpShortcuts.innerHTML = '';

  bookmarks.forEach((bm, idx) => {
    // 상단 북마크 바 칩
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'bookmark-chip';
    chip.textContent = bm.title;
    chip.title = bm.url;
    chip.addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab) navigateTab(tab, bm.url);
    });
    bookmarksBar.appendChild(chip);

    // 새 탭 바로가기 카드
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'shortcut-card';
    card.innerHTML = '<div class="shortcut-icon"></div><span class="shortcut-label"></span>';
    card.querySelector('.shortcut-icon').textContent = bm.icon || bm.title.slice(0, 2).toUpperCase();
    card.querySelector('.shortcut-label').textContent = bm.title;
    card.addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab) navigateTab(tab, bm.url);
    });
    ntpShortcuts.appendChild(card);

    // 사이드바 북마크 목록
    const li = document.createElement('li');
    li.className = 'sidebar-list-item';
    li.innerHTML = `
      <div class="item-meta">
        <span class="item-title"></span>
        <span class="item-url"></span>
      </div>
      <button type="button" class="tab-close-btn" aria-label="북마크 삭제" title="삭제">✕</button>
    `;
    li.querySelector('.item-title').textContent = bm.title;
    li.querySelector('.item-url').textContent = bm.url;
    li.querySelector('.item-meta').addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab) navigateTab(tab, bm.url);
    });
    li.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      bookmarks.splice(idx, 1);
      saveStorage('nova_bookmarks', bookmarks);
      renderBookmarks();
      updateToolbarState();
    });
    sidebarBookmarksList.appendChild(li);
  });
}

// 방문 기록 저장 및 렌더링
function recordHistory(title, url) {
  if (!url || url === NEW_TAB_URL || url === 'about:blank') return;
  historyList = historyList.filter((item) => item.url !== url);
  historyList.unshift({
    title: title || url,
    url,
    time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
  });
  if (historyList.length > 60) historyList.length = 60;
  saveStorage('nova_history', historyList);
  renderHistory();
}

function renderHistory() {
  sidebarHistoryList.innerHTML = '';
  historyList.forEach((item) => {
    const li = document.createElement('li');
    li.className = 'sidebar-list-item';
    li.innerHTML = `
      <div class="item-meta">
        <span class="item-title"></span>
        <span class="item-url"></span>
      </div>
    `;
    li.querySelector('.item-title').textContent = item.title;
    li.querySelector('.item-url').textContent = `${item.time} · ${item.url}`;
    li.addEventListener('click', () => {
      const tab = getActiveTab();
      if (tab) navigateTab(tab, item.url);
    });
    sidebarHistoryList.appendChild(li);
  });
}

// 새 탭 시계 업데이트
function updateClock() {
  const now = new Date();
  const clockEl = document.getElementById('ntp-clock');
  const dateEl = document.getElementById('ntp-date');
  if (clockEl) {
    clockEl.textContent = now.toLocaleTimeString('ko-KR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }
  if (dateEl) {
    dateEl.textContent = now.toLocaleDateString('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long'
    });
  }
}

// 툴바 및 UI 이벤트 바인딩
function initEvents() {
  newTabBtn.addEventListener('click', () => createTab(NEW_TAB_URL, true));
  engineBtn.addEventListener('click', cycleSearchEngine);

  omniboxForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const tab = getActiveTab();
    if (tab) navigateTab(tab, urlInput.value);
    urlInput.blur();
  });

  urlInput.addEventListener('focus', () => urlInput.select());

  ntpSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const tab = getActiveTab();
    if (tab && ntpSearchInput.value.trim()) {
      navigateTab(tab, ntpSearchInput.value);
      ntpSearchInput.value = '';
    }
  });

  backBtn.addEventListener('click', () => {
    if (backBtn.getAttribute('aria-disabled') === 'true') return;
    const tab = getActiveTab();
    if (tab && tab.webviewReady && tab.webview.canGoBack()) {
      tab.webview.goBack();
      focusPage(tab);
    }
  });

  forwardBtn.addEventListener('click', () => {
    if (forwardBtn.getAttribute('aria-disabled') === 'true') return;
    const tab = getActiveTab();
    if (tab && tab.webviewReady && tab.webview.canGoForward()) {
      tab.webview.goForward();
      focusPage(tab);
    }
  });

  reloadBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab || tab.url === NEW_TAB_URL) return;
    if (tab.isLoading) {
      tab.webview.stop();
    } else {
      tab.webview.reload();
    }
    focusPage(tab);
  });

  homeBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab) navigateTab(tab, NEW_TAB_URL);
  });

  bookmarkStarBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab || tab.url === NEW_TAB_URL) return;

    const existingIdx = bookmarks.findIndex((b) => b.url === tab.url);
    if (existingIdx >= 0) {
      bookmarks.splice(existingIdx, 1);
      announce('북마크가 해제되었습니다.');
    } else {
      bookmarks.push({
        title: (tab.title || tab.url).slice(0, 18),
        url: tab.url,
        icon: (tab.title || 'W').slice(0, 2).toUpperCase()
      });
      announce('북마크에 추가되었습니다.');
    }
    saveStorage('nova_bookmarks', bookmarks);
    renderBookmarks();
    updateToolbarState();
  });

  // 화면 확대 / 축소
  const adjustZoom = (delta) => {
    const tab = getActiveTab();
    if (!tab || !tab.webviewReady || tab.url === NEW_TAB_URL) return;
    tab.zoomFactor = Math.min(2.5, Math.max(0.5, +(tab.zoomFactor + delta).toFixed(2)));
    tab.webview.setZoomFactor(tab.zoomFactor);
    updateToolbarState();
  };

  zoomInBtn.addEventListener('click', () => adjustZoom(0.1));
  zoomOutBtn.addEventListener('click', () => adjustZoom(-0.1));
  zoomLevelBadge.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab || !tab.webviewReady) return;
    tab.zoomFactor = 1.0;
    tab.webview.setZoomFactor(1.0);
    updateToolbarState();
  });

  devtoolsBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (tab && tab.webviewReady && tab.url !== NEW_TAB_URL) {
      if (tab.webview.isDevToolsOpened()) {
        tab.webview.closeDevTools();
      } else {
        tab.webview.openDevTools();
      }
    }
  });

  // 웨일 스타일 사이드바 토글
  sidebarToggleBtn.addEventListener('click', () => {
    const isOpen = sidebarToggleBtn.getAttribute('aria-pressed') === 'true';
    const nextState = !isOpen;
    sidebarToggleBtn.setAttribute('aria-pressed', String(nextState));
    whaleSidebar.hidden = !nextState;
  });

  // 사이드바 탭 전환
  document.querySelectorAll('.sidebar-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetPanel = btn.dataset.panel;
      document.querySelectorAll('.sidebar-tab').forEach((b) => {
        b.setAttribute('aria-selected', String(b === btn));
      });
      document.getElementById('panel-memo').hidden = targetPanel !== 'memo';
      document.getElementById('panel-bookmarks').hidden = targetPanel !== 'bookmarks';
      document.getElementById('panel-history').hidden = targetPanel !== 'history';
    });
  });

  // 퀵 메모 자동 저장
  quickMemoArea.value = localStorage.getItem('nova_quick_memo') || '';
  quickMemoArea.addEventListener('input', () => {
    localStorage.setItem('nova_quick_memo', quickMemoArea.value);
  });

  clearHistoryBtn.addEventListener('click', () => {
    historyList = [];
    saveStorage('nova_history', historyList);
    renderHistory();
    announce('방문 기록이 모두 삭제되었습니다.');
  });

  // 창 제어 버튼 연동
  if (window.browserAPI) {
    document.getElementById('win-min-btn').addEventListener('click', () => window.browserAPI.minimizeWindow());
    document.getElementById('win-max-btn').addEventListener('click', () => window.browserAPI.maximizeWindow());
    document.getElementById('win-close-btn').addEventListener('click', () => window.browserAPI.closeWindow());

    const byContentsId = (id) => tabs.find((t) => t.wcId === id);
    window.browserAPI.onSelectTab((id) => { const t = byContentsId(id); if (t) selectTab(t.id); });
    window.browserAPI.onCloseTab((id) => { const t = byContentsId(id); if (t) closeTab(t.id); });

    window.browserAPI.onShortcut(handleShortcut);

    window.browserAPI.onOpenUrlInNewTab((url, partition) => {
      createTab(url, true, partition);
    });

    window.browserAPI.getAdblockAllowlist?.().then((list) => {
      adblockAllowlist = new Set(list || []);
      updateToolbarState();
    });
    window.browserAPI.onAdblockAllowlistUpdated?.((list) => {
      adblockAllowlist = new Set(list || []);
      updateToolbarState();
    });

    window.browserAPI.onDropTarget((active) => {
      tabStrip.classList.toggle('is-drop-target', !!active);
    });

    window.browserAPI.onAttachTab(({ url, partition, clientX }) => {
      tabStrip.classList.remove('is-drop-target');
      const newTab = createTab(url, true, partition);
      if (typeof clientX === 'number' && tabs.length > 1) {
        const targetIdx = tabs.findIndex((t) => {
          if (t === newTab) return false;
          const r = t.tabBtn.getBoundingClientRect();
          return clientX < r.left + r.width / 2;
        });
        if (targetIdx !== -1) {
          const curIdx = tabs.indexOf(newTab);
          tabs.splice(curIdx, 1);
          tabs.splice(targetIdx, 0, newTab);
          tabStrip.insertBefore(newTab.tabBtn, tabs[targetIdx + 1].tabBtn);
        }
      }
    });
  }

  // 단축키 지원 (Ctrl+T, Ctrl+W, Ctrl+L, Ctrl+R, Alt+Left/Right)
  adblockShieldBtn?.addEventListener('click', async () => {
    const tab = getActiveTab();
    const host = getNormalizedHost(tab?.url);
    if (!host || !window.browserAPI?.toggleAdblockHost) return;
    const res = await window.browserAPI.toggleAdblockHost(host);
    adblockAllowlist = new Set(res.list || []);
    updateToolbarState();
    announce(res.allowed ? `${host}에서 광고 차단을 껐습니다.` : `${host}에서 광고 차단을 켰습니다.`);
    if (tab.webviewReady) tab.webview.reload();
  });

  readerModeBtn?.addEventListener('click', toggleReaderMode);
  document.getElementById('reader-close-btn')?.addEventListener('click', toggleReaderMode);
  document.getElementById('reader-font-dec')?.addEventListener('click', () => {
    readerFontSize = Math.max(13, readerFontSize - 2);
    localStorage.setItem('clair_reader_font_size', String(readerFontSize));
    applyReaderAppearance();
  });
  document.getElementById('reader-font-inc')?.addEventListener('click', () => {
    readerFontSize = Math.min(28, readerFontSize + 2);
    localStorage.setItem('clair_reader_font_size', String(readerFontSize));
    applyReaderAppearance();
  });
  document.querySelectorAll('.reader-theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      readerTheme = btn.dataset.readerTheme || 'dark';
      localStorage.setItem('clair_reader_theme', readerTheme);
      applyReaderAppearance();
    });
  });

  verticalTabsBtn?.addEventListener('click', () => applyVerticalTabs(!verticalTabsEnabled));
  exportBookmarksBtn?.addEventListener('click', exportBookmarksAndSettings);
  importBookmarksBtn?.addEventListener('click', importBookmarksAndSettings);

  window.addEventListener('keydown', handleShortcut);

  function handleShortcut(e) {
    e.preventDefault ??= () => {};
    if (e.ctrlKey && e.shiftKey && (e.code === 'KeyN' || e.key.toLowerCase() === 'n')) {
      e.preventDefault();
      createPrivateTab();
    } else if (e.ctrlKey && e.key.toLowerCase() === 't') {
      e.preventDefault();
      createTab(NEW_TAB_URL, true);
      urlInput.focus();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      if (activeTabId) closeTab(activeTabId);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      urlInput.focus();
      urlInput.select();
    } else if ((e.ctrlKey && e.key.toLowerCase() === 'r') || e.key === 'F5') {
      e.preventDefault();
      reloadBtn.click();
    } else if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      backBtn.click();
    } else if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      forwardBtn.click();
    }
  }

  // focusgroup 미지원 환경을 위한 Roving Tabindex 폴백
  const toolbarEl = document.getElementById('nav-toolbar');
  if (!('focusGroup' in HTMLElement.prototype) && toolbarEl) {
    const items = Array.from(toolbarEl.querySelectorAll('button'));
    items.forEach((b, i) => (b.tabIndex = i ? -1 : 0));
    toolbarEl.addEventListener('focusin', ({ target }) => {
      if (items.includes(target)) {
        items.forEach((b) => (b.tabIndex = b === target ? 0 : -1));
      }
    });
    toolbarEl.addEventListener('keydown', (e) => {
      const idx = items.indexOf(document.activeElement);
      if (idx === -1) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      }
    });
  }
}

// 다른 창에서 바꾼 북마크·기록·메모를 반영 (안 하면 나중에 저장한 창이 덮어씀)
window.addEventListener('storage', () => {
  bookmarks = loadStorage('nova_bookmarks', DEFAULT_BOOKMARKS);
  historyList = loadStorage('nova_history', []);
  renderBookmarks();
  renderHistory();
  updateToolbarState();
  if (document.activeElement !== quickMemoArea) quickMemoArea.value = localStorage.getItem('nova_quick_memo') || '';
});

// 초기화 실행
applyReaderAppearance();
applyVerticalTabs(verticalTabsEnabled);
updateClock();
setInterval(updateClock, 15000);
renderBookmarks();
renderHistory();
initEvents();
const startup = new URLSearchParams(location.search); // 탭을 끌어내 만든 창
createTab(startup.get('url') || NEW_TAB_URL, true, startup.get('partition'));


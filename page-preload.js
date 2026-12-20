// 구글 로그인 페이지의 navigator 를 요청 헤더(Firefox)와 같게 맞춤
const { contextBridge } = require('electron');

if (location.hostname === 'accounts.google.com') {
  contextBridge.executeInMainWorld({
    func: (major) => {
      const ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${major}.0) Gecko/20100101 Firefox/${major}.0`;
      Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true });
      delete Navigator.prototype.userAgentData; // Firefox 에는 없음
    },
    args: [process.versions.chrome.split('.')[0]]
  });
}

// 마우스 옆면 버튼: Electron 은 페이지 위에서 눌러도 이동하지 않으므로 직접 처리
window.addEventListener('mouseup', (e) => {
  if (!e.isTrusted || e.defaultPrevented) return;
  if (e.button === 3) history.back();
  if (e.button === 4) history.forward();
});

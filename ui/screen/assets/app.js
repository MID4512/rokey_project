/* 진입점. 주소가 /dev 이거나 #dev 이면 개발자 화면, 아니면 서비스 화면 */
const App = {
  mode: 'service',
  view() { return this.mode === 'dev' ? Dev : Service; },
  async start() {
    this.mode = /\/dev\/?$/.test(location.pathname) || location.hash === '#dev' ? 'dev' : 'service';
    await API.init(this.mode);
    this.view().mount();
    API.on((s, net) => { if (!s) return; Shell.update(s, net); this.view().update(s); });
    Shell.update(API.state, API.net);
    window.addEventListener('hashchange', () => { const m = location.hash === '#dev' ? 'dev' : 'service'; if (API.local && m !== this.mode) this.go(m); });
  },
  go(m) {
    if (!API.local) { location.href = m === 'dev' ? 'dev' : './'; return; }
    this.mode = m; API.setRole(m); try { history.replaceState(null, '', m === 'dev' ? '#dev' : location.pathname + location.search); } catch (e) { }
    Shell._ok = Shell._bk = undefined; document.querySelectorAll('#safety,#banner,.drawer').forEach(e => e.remove());
    this.view().mount(); Shell.update(API.state, API.net);
  }
};
App.start();

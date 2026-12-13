/* 서버 연결 계층. 서버가 있으면 REST + WebSocket, 없으면 브라우저 내장 엔진으로 동작한다. */
const API = (() => {
  let engine = null, ws = null, hb = null, state = null, role = 'service', token = null;
  const subs = new Set(), net = { server: false, online: false };
  const emit = () => subs.forEach(f => f(state, net));
  const J = async (url) => (await fetch(url, { cache: 'no-store' })).json();

  async function init(r) {
    role = r; try { token = sessionStorage.getItem('tc_token'); } catch (e) { }
    const [schema, rooms] = await Promise.all([J('assets/settings.schema.json'), J('assets/rooms.json')]);
    API.schema = schema; API.rooms = rooms;
    if (location.protocol.startsWith('http')) {
      try { const c = new AbortController(); setTimeout(() => c.abort(), 1500); const p = await (await fetch('api/ping', { signal: c.signal, cache: 'no-store' })).json(); net.server = p.app === 'tilecut'; } catch (e) { }
    }
    if (net.server) { state = await J('api/state'); connect(); }
    else { engine = LocalEngine.create(schema); engine.seed(rooms, Planner); net.online = true; engine.subscribe(s => { state = s; emit(); }); }
    return state;
  }
  function connect() {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=${role}`);
    ws.onopen = () => { net.online = true; clearInterval(hb); hb = setInterval(() => ws.readyState === 1 && ws.send('hb'), 400); emit(); };
    ws.onmessage = e => { state = JSON.parse(e.data); emit(); };
    ws.onclose = () => { net.online = false; clearInterval(hb); emit(); setTimeout(connect, 1000); };
  }
  async function req(method, path, body) {
    if (engine) return engine.request(method, path, body, role);
    try {
      const r = await fetch(path.slice(1), { method, headers: { 'Content-Type': 'application/json', 'X-Role': role, 'X-Token': token || '' }, body: body ? JSON.stringify(body) : undefined });
      return await r.json();
    } catch (e) { return { error: '서버에 연결할 수 없습니다' }; }
  }
  return {
    init, net, schema: null, rooms: null,
    get state() { return state; }, get local() { return !!engine; }, get role() { return role; },
    on: f => { subs.add(f); return () => subs.delete(f); },
    get: p => req('GET', p), post: (p, b) => req('POST', p, b || {}), put: (p, b) => req('PUT', p, b),
    cmd: (c, extra) => req('POST', '/api/cmd', Object.assign({ cmd: c }, extra)),
    setRole: r => { role = r; },
    setToken: t => { token = t; try { sessionStorage.setItem('tc_token', t); } catch (e) { } },
    hasToken: () => !!token
  };
})();

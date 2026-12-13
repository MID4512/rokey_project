/* 개발자 화면: 조그 · 티칭 · 보정 · 시험 절단 · 파라미터 · 데이터 · 시스템 */
const Dev = (() => {
  let tab = 'jog', root, S, timer = null, ros = null, rosState = '미연결', rosTopics = [];
  const J = { mode: 'joint', frame: 'base', step: 0 };
  const T = { length: 60, passes: 3, depth_step: 2, speed: 8, cur: null };
  const TABS = [['jog', '조그', 'joy'], ['teach', '티칭', 'pin'], ['calib', '보정', 'target'], ['test', '시험 절단', 'knife'], ['param', '파라미터', 'sliders'], ['data', '데이터', 'db'], ['sys', '시스템', 'cpu']];
  const AX = { joint: ['J1', 'J2', 'J3', 'J4', 'J5', 'J6'], task: ['X', 'Y', 'Z', 'A', 'B', 'C'] };
  const mine = s => s.control.owner === 'dev';
  const canMove = s => mine(s) && (s.status === 'idle' || s.status === 'jog');
  const set = (id, v) => { const e = $(id); if (e && e._v !== v) { e.innerHTML = v; e._v = v; } };

  function gate() {
    Shell.mount([], '', () => { }, true);
    $('#main').innerHTML = `<div class="pin"><form class="card" id="pinF"><div class="lock">${IC('lock')}</div><h2>개발자 모드</h2><input id="pinI" type="password" inputmode="numeric" maxlength="8" autocomplete="off" aria-label="PIN"><button class="btn lg pri block">확인</button></form></div>`;
    $('#pinI').focus();
    $('#pinF').onsubmit = async e => { e.preventDefault(); const r = await call(API.post('/api/auth', { pin: $('#pinI').value })); if (r) { API.setToken(r.token); mount(); } else { $('#pinI').value = ''; $('#pinI').focus(); } };
  }
  function mount() {
    if (!API.hasToken()) return gate();
    S = API.state.settings; Shell.mount([], '', () => { }, true);
    $('#main').innerHTML = `<div class="view dev"><nav class="devnav">${TABS.map(t => `<button data-t="${t[0]}">${IC(t[2])}${t[1]}</button>`).join('')}<div class="own"><span class="lbl">제어권</span><b id="dOwn"></b><button class="btn sm block" id="dOwnB"></button></div></nav><div class="devmain" id="dMain"></div></div>`;
    $('.devnav').onclick = e => { const b = e.target.closest('[data-t]'); if (b) setTab(b.dataset.t); };
    $('#dOwnB').onclick = () => call(API.cmd(mine(API.state) ? 'release_control' : 'take_control'));
    root = $('#dMain'); setTab(tab);
  }
  function setTab(t) { tab = t; $$('.devnav [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t)); root.className = 'devmain' + (t === 'jog' ? ' fill' : ''); VIEWS[t](); update(API.state); }

  /* ── 조그 ── */
  function jogView() {
    root.innerHTML = `<div class="jogwrap">
      <div class="card jogctl scroll">
        <div class="grid3"><div class="field"><span class="lbl">모드</span><div class="seg" id="jMode"><button data-v="joint">관절</button><button data-v="task">작업</button></div></div>
          <div class="field"><span class="lbl">좌표계</span><div class="seg" id="jFrame"><button data-v="base">베이스</button><button data-v="tool">툴</button><button data-v="jig">지그</button></div></div>
          <div class="field"><span class="lbl">이동</span><div class="seg" id="jStep"><button data-v="0">연속</button><button data-v="1">1</button><button data-v="10">10</button></div></div></div>
        <div class="field"><span class="lbl" style="display:flex;justify-content:space-between">속도<b id="jSpdV" style="color:var(--text)"></b></span><input type="range" id="jSpd" min="1" max="${S.jog_speed_max}" step="1" aria-label="조그 속도"></div>
        <div id="jRows" style="display:grid;gap:8px"></div>
        <div class="grid2"><button class="btn" data-pose="home">${IC('home')}홈</button><button class="btn" data-pose="safe">${IC('back')}안전 자세</button></div>
        <div class="field"><span class="lbl">RG2 그리퍼</span><div style="display:grid;grid-template-columns:1fr 1fr auto auto;gap:8px"><div class="input"><input type="number" id="gW" value="60" min="0" max="110" aria-label="폭"><span>mm</span></div><div class="input"><input type="number" id="gF" value="20" min="3" max="40" aria-label="힘"><span>N</span></div><button class="btn" id="gOpen">열기</button><button class="btn" id="gClose">닫기</button></div></div>
      </div>
      <div style="display:grid;grid-template-rows:minmax(0,1fr) auto auto;gap:14px;min-height:0">
        <div class="card robotview" id="jRobot"></div>
        <div class="readout" id="jJ"></div><div class="readout" id="jT"></div>
      </div></div>`;
    const seg = (id, k, num) => $(id).onclick = e => { const b = e.target.closest('[data-v]'); if (!b || b.disabled) return; J[k] = num ? +b.dataset.v : b.dataset.v; jogRows(); };
    seg('#jMode', 'mode'); seg('#jFrame', 'frame'); seg('#jStep', 'step', true);
    $('#jSpd').oninput = e => API.cmd('jog_speed', { v: +e.target.value });
    root.querySelectorAll('[data-pose]').forEach(b => b.onclick = () => call(API.cmd('move_pose', { name: b.dataset.pose })));
    $('#gOpen').onclick = () => call(API.cmd('gripper', { width: 110, force: +$('#gF').value }));
    $('#gClose').onclick = () => call(API.cmd('gripper', { width: +$('#gW').value, force: +$('#gF').value }));
    const stop = () => { if (timer) { clearInterval(timer); timer = null; API.cmd('jog_stop'); $$('.jb.act').forEach(b => b.classList.remove('act')); } };
    $('#jRows').onpointerdown = e => {
      const b = e.target.closest('.jb'); if (!b || b.disabled) return; e.preventDefault();
      const c = { mode: J.mode, frame: J.frame, axis: +b.dataset.a, dir: +b.dataset.d };
      if (J.step) return call(API.cmd('jog_step', Object.assign(c, { step: J.step })));
      b.classList.add('act'); b.setPointerCapture(e.pointerId); API.cmd('jog', c); timer = setInterval(() => API.cmd('jog', c), 100);
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => $('#jRows').addEventListener(n, stop)); window.addEventListener('blur', stop);
    jogRows();
  }
  function jogRows() {
    [['#jMode', 'mode'], ['#jFrame', 'frame'], ['#jStep', 'step']].forEach(([id, k]) => $$(id + ' button').forEach(b => { b.classList.toggle('on', b.dataset.v === String(J[k])); if (k === 'frame') b.disabled = J.mode === 'joint'; }));
    $('#jRows').innerHTML = AX[J.mode].map((a, i) => `<div class="jogrow"><span class="ax">${a}</span><button class="jb" data-a="${i}" data-d="-1" aria-label="${a} 감소">${IC('minus')}</button><div class="val" id="jv${i}"></div><button class="jb" data-a="${i}" data-d="1" aria-label="${a} 증가">${IC('plus')}</button></div>`).join('');
  }
  function robotSvg(j) {
    const D = Math.PI / 180, B = 135, L1 = 411, L2 = 368, TL = 250, p2 = (j[1] + j[2]) * D, p3 = p2 + j[4] * D;
    const e = [L1 * Math.sin(j[1] * D), B + L1 * Math.cos(j[1] * D)], w = [e[0] + L2 * Math.sin(p2), e[1] + L2 * Math.cos(p2)], t = [w[0] + TL * Math.sin(p3), w[1] + TL * Math.cos(p3)];
    const Y = z => 900 - z, P = p => `${p[0].toFixed(0)} ${Y(p[1]).toFixed(0)}`;
    let g = ''; for (let x = -200; x <= 900; x += 100) g += `<line class="rv-grid" x1="${x}" y1="${Y(900)}" x2="${x}" y2="${Y(0)}"/>`; for (let z = 100; z <= 900; z += 100) g += `<line class="rv-grid" x1="-300" y1="${Y(z)}" x2="950" y2="${Y(z)}"/>`;
    const a1 = j[0] * D, r = Math.max(0, t[0]);
    return `<svg viewBox="-280 40 1120 880" preserveAspectRatio="xMidYMid meet">${g}<line class="rv-floor" x1="-300" y1="${Y(0)}" x2="950" y2="${Y(0)}"/>
      <rect x="-70" y="${Y(B * .55)}" width="140" height="${B * .55}" rx="10" fill="#566174"/>
      <path class="rv-link b" d="M0 ${Y(40)}L0 ${Y(B)}"/><path class="rv-link" d="M0 ${Y(B)}L${P(e)}"/><path class="rv-link b" d="M${P(e)}L${P(w)}"/><path class="rv-tool" d="M${P(w)}L${P(t)}"/>
      <circle class="rv-joint" cx="0" cy="${Y(B)}" r="28"/><circle class="rv-joint" cx="${e[0]}" cy="${Y(e[1])}" r="25"/><circle class="rv-joint" cx="${w[0]}" cy="${Y(w[1])}" r="21"/><circle cx="${t[0]}" cy="${Y(t[1])}" r="9" fill="#f2a93b"/>
      <text class="rv-txt" x="-265" y="78">측면</text>
      <g transform="translate(720 160)"><circle r="92" fill="#0e1319" stroke="#313b4b" stroke-width="2"/><line x1="-92" x2="92" class="rv-grid"/><line y1="-92" y2="92" class="rv-grid"/><line x2="${(Math.cos(a1) * r / 9).toFixed(1)}" y2="${(-Math.sin(a1) * r / 9).toFixed(1)}" stroke="#cfd6e0" stroke-width="9" stroke-linecap="round"/><circle r="10" class="rv-joint"/><circle cx="${(Math.cos(a1) * r / 9).toFixed(1)}" cy="${(-Math.sin(a1) * r / 9).toFixed(1)}" r="7" fill="#f2a93b"/><text class="rv-txt" x="-90" y="126">평면</text></g></svg>`;
  }
  function jogUpdate(s) {
    const ok = canMove(s), v = J.mode === 'joint' ? s.joints : s.tcp;
    AX[J.mode].forEach((a, i) => set('#jv' + i, `${v[i].toFixed(1)}<small>${J.mode === 'joint' || i > 2 ? '°' : 'mm'}</small>`));
    $$('#jRows .jb').forEach(b => b.disabled = !ok); root.querySelectorAll('[data-pose],#gOpen,#gClose').forEach(b => b.disabled = !ok);
    const sp = $('#jSpd'); if (document.activeElement !== sp) sp.value = s.jog_speed; set('#jSpdV', s.jog_speed + '%');
    set('#jRobot', robotSvg(s.joints));
    set('#jJ', s.joints.map((x, i) => `<div><span class="lbl">J${i + 1}</span><b>${x.toFixed(1)}</b></div>`).join(''));
    set('#jT', ['X', 'Y', 'Z'].map((a, i) => `<div><span class="lbl">${a}</span><b>${s.tcp[i].toFixed(1)}</b></div>`).join('') + ['Fx', 'Fy', 'Fz'].map((a, i) => `<div><span class="lbl">${a}</span><b>${s.force[i].toFixed(1)}</b></div>`).join(''));
  }

  /* ── 티칭 ── */
  async function teachView() {
    const poses = await API.get('/api/poses'); if (tab !== 'teach') return;
    root.innerHTML = `<div class="card scroll"><table class="tb"><thead><tr><th>자세</th><th class="r">X</th><th class="r">Y</th><th class="r">Z</th><th class="r">A</th><th class="r">B</th><th class="r">C</th><th>저장</th><th></th></tr></thead><tbody>${Object.entries(poses).map(([k, p]) => `<tr><td class="id">${p.label}</td>${p.tcp.map(v => `<td class="r">${v.toFixed(1)}</td>`).join('')}<td class="muted">${p.t ? F.md(p.t) : '기본값'}</td><td class="r"><button class="btn sm" data-go="${k}">이동</button> <button class="btn sm pri" data-save="${k}">현재 자세 저장</button></td></tr>`).join('')}</tbody></table></div>`;
    root.onclick = async e => { if (tab !== 'teach') return; const g = e.target.closest('[data-go]'), sv = e.target.closest('[data-save]'); if (g) call(API.cmd('move_pose', { name: g.dataset.go })); if (sv) { if (await call(API.post('/api/poses', { name: sv.dataset.save }))) { toast('저장됨', 'ok'); teachView(); } } };
  }

  /* ── 보정 ── */
  function calibView() {
    root.innerHTML = `<div class="grid2"><div class="card"><header><b>지그 사용자 좌표계</b><span class="sp"></span><span id="cFr"></span></header><div class="pad" id="cPts"></div></div>
      <div style="display:grid;gap:14px;align-content:start"><div class="card"><header><b>공구 TCP</b><span class="sp"></span><span class="tag">칼끝 · 45°</span></header><div class="pad"><div class="readout" id="cTcp"></div></div></div>
      <div class="card"><header><b>표면 z 프로빙</b><span class="sp"></span><span id="cDev"></span></header><div class="pad"><div class="zgrid" id="cZ"></div><button class="btn" id="cProbe">${IC('probe')}프로빙 실행</button></div></div></div></div>`;
    root.onclick = async e => { if (tab !== 'calib') return; const b = e.target.closest('[data-pt]'); if (b) await call(API.post('/api/calib/point', { i: +b.dataset.pt })); if (e.target.closest('#cFrame') && await call(API.post('/api/calib/frame'))) toast('좌표계 갱신됨', 'ok'); if (e.target.closest('#cProbe')) await call(API.post('/api/calib/probe')); };
  }
  function calibUpdate(s) {
    const c = s.calib, ok = canMove(s), n = ['원점', 'X축 방향', 'XY 평면'];
    set('#cFr', `<span class="tag ${c.frame_ok ? 'ok' : 'warn'}">${c.frame_ok ? '설정됨' : '미설정'}${c.frame_t ? ' · ' + F.md(c.frame_t) : ''}</span>`);
    set('#cPts', n.map((l, i) => `<div class="pt${c.points[i] ? ' set' : ''}"><i>${i + 1}</i><div><b>${l}</b><div class="muted">${c.points[i] ? c.points[i].map(v => v.toFixed(1)).join(' , ') : '–'}</div></div><span></span><button class="btn sm" data-pt="${i}" ${ok ? '' : 'disabled'}>현재 위치 저장</button></div>`).join('') + `<button class="btn pri" id="cFrame" ${c.points.every(Boolean) && mine(s) ? '' : 'disabled'}>좌표계 계산</button>`);
    set('#cTcp', ['X', 'Y', 'Z', 'A', 'B', 'C'].map((a, i) => `<div><span class="lbl">${a}</span><b>${c.tcp[i].toFixed(1)}</b></div>`).join(''));
    const z = c.surface_z, dv = Math.max(...z) - Math.min(...z);
    set('#cZ', ['좌상', '우상', '좌하', '우하'].map((l, i) => `<div><span class="lbl">${l}</span><b>${z[i].toFixed(2)}<small class="muted" style="font-size:12px"> mm</small></b></div>`).join(''));
    set('#cDev', `<span class="tag ${dv > .5 ? 'warn' : 'ok'}">편차 ${dv.toFixed(2)} mm</span>`); const pb = $('#cProbe'); if (pb) pb.disabled = !ok;
  }

  /* ── 시험 절단 ── */
  async function testView() {
    const num = (k, l, u, st) => `<div class="field"><label class="lbl" for="t_${k}">${l}</label><div class="input"><input type="number" id="t_${k}" data-k="${k}" value="${T[k]}" step="${st}" min="0"><span>${u}</span></div></div>`;
    root.innerHTML = `<div class="grid2" style="grid-template-columns:320px minmax(0,1fr)"><div class="card pad" id="tForm">${num('length', '길이', 'mm', 1)}${num('passes', '패스 수', '회', 1)}${num('depth_step', '패스당 깊이', 'mm', .5)}${num('speed', '속도', 'mm/s', 1)}<button class="btn lg pri" id="tRun">${IC('knife')}시험 절단</button></div>
      <div class="card"><header><b>절삭력</b><span class="sp"></span><div class="legend" id="tLeg"></div></header><div style="padding:12px 14px" id="tChart"></div><div class="pad" style="padding-top:0;grid-template-columns:auto minmax(0,1fr) auto;align-items:end" id="tQ"></div></div></div>
      <div class="card scroll" id="tHist" style="max-height:300px"></div>`;
    $('#tForm').oninput = e => { if (e.target.dataset.k) T[e.target.dataset.k] = +e.target.value; };
    $('#tRun').onclick = async () => { const r = await call(API.post('/api/test_cuts', { length: T.length, passes: T.passes, depth_step: T.depth_step, speed: T.speed })); if (r) { T.cur = r; testDraw(); testHist(); } };
    testDraw(); testHist();
  }
  function testDraw() {
    const c = T.cur; if (!$('#tChart')) return;
    if (!c) { $('#tChart').innerHTML = `<div class="empty" style="height:200px">${IC('knife')}</div>`; $('#tLeg').innerHTML = $('#tQ').innerHTML = ''; return; }
    const by = {}; c.series.forEach(([k, t, f]) => (by[k] = by[k] || []).push([t, f])); const ks = Object.keys(by);
    $('#tLeg').innerHTML = ks.map((k, i) => `<span><i class="sw" style="background:${PASS_COLORS[i % 6]}"></i>${k}패스</span>`).join('') + '<span class="muted">N · s</span>';
    $('#tChart').innerHTML = lineChart(ks.map((k, i) => ({ color: PASS_COLORS[i % 6], pts: by[k] })), { x0: 0 });
    $('#tQ').innerHTML = `<div class="field"><span class="lbl">절단 품질</span><div class="seg" id="tQs">${['절단', '부분', '미절단'].map(q => `<button data-v="${q}" class="${c.quality === q ? 'on' : ''}">${q}</button>`).join('')}</div></div><div class="field"><label class="lbl" for="tNote">메모</label><div class="input"><input id="tNote" value="${esc(c.note || '')}"></div></div><button class="btn pri" id="tSave">저장</button>`;
    $('#tQs').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { c.quality = b.dataset.v; $$('#tQs button').forEach(x => x.classList.toggle('on', x === b)); } };
    $('#tSave').onclick = async () => { if (await call(API.put('/api/test_cuts/' + c.id, { quality: c.quality, note: $('#tNote').value }))) { toast('저장됨', 'ok'); testHist(); } };
  }
  async function testHist() {
    const rows = await API.get('/api/test_cuts'); if (tab !== 'test') return;
    $('#tHist').innerHTML = rows.length ? `<table class="tb"><thead><tr><th>#</th><th>시각</th><th class="r">길이 mm</th><th class="r">패스</th><th class="r">깊이 mm</th><th class="r">속도 mm/s</th><th>품질</th><th>메모</th></tr></thead><tbody>${rows.map(r => `<tr class="click" data-id="${r.id}"><td class="id">${r.id}</td><td>${F.md(r.t)}</td><td class="r">${r.params.length}</td><td class="r">${r.params.passes}</td><td class="r">${r.params.depth_step}</td><td class="r">${r.params.speed}</td><td>${r.quality ? `<span class="tag ${r.quality === '절단' ? 'ok' : r.quality === '부분' ? 'warn' : 'crit'}">${r.quality}</span>` : '<span class="faint">–</span>'}</td><td>${esc(r.note || '')}</td></tr>`).join('')}</tbody></table>` : '';
    $('#tHist').hidden = !rows.length;
    $('#tHist').onclick = async e => { const t = e.target.closest('[data-id]'); if (t) { T.cur = await API.get('/api/test_cuts/' + t.dataset.id); testDraw(); } };
  }

  /* ── 파라미터 ── */
  function paramView() {
    root.innerHTML = `<div class="toolbar"><span class="sp"></span><button class="btn" id="pReset">기본값</button><button class="btn pri" id="pSave">${IC('check')}저장</button></div>` + API.schema.map(g => `<div class="card"><header><b>${g.group}</b></header><div class="pad"><div class="params">${g.items.map(i => `<div class="field"><label class="lbl" for="p_${i.key}">${i.label}</label><div class="input"><input id="p_${i.key}" data-k="${i.key}" type="${i.type === 'text' ? 'text' : 'number'}" value="${esc(S[i.key])}" ${i.type === 'text' ? '' : `min="${i.min}" max="${i.max}" step="${i.step}"`}><span>${i.unit}</span></div></div>`).join('')}</div></div></div>`).join('');
    $('#pReset').onclick = () => API.schema.forEach(g => g.items.forEach(i => $('#p_' + i.key).value = i.default));
    $('#pSave').onclick = async () => { const b = {}; let bad = null; API.schema.forEach(g => g.items.forEach(i => { const e = $('#p_' + i.key); if (i.type === 'text') b[i.key] = e.value; else { const v = +e.value; if (!(v >= i.min && v <= i.max)) bad = i.label; b[i.key] = v; } })); if (bad) return toast(`${bad} 범위 오류`, 'error'); if (await call(API.put('/api/settings', b))) toast('저장됨', 'ok'); };
  }

  /* ── 데이터 ── */
  async function dataView() {
    const [jobs, passes, events] = await Promise.all([API.get('/api/jobs'), API.get('/api/passes?limit=2000'), API.get('/api/events?limit=120')]); if (tab !== 'data') return;
    const done = jobs.reduce((a, j) => a + j.done, 0), secs = jobs.reduce((a, j) => a + j.secs, 0), by = {};
    passes.forEach(p => { const b = by[p.pass_no] = by[p.pass_no] || { n: 0, mx: 0, mean: 0 }; b.n++; b.mx += p.f_max; b.mean += p.f_mean; });
    const ks = Object.keys(by).map(Number).sort((a, b) => a - b), k = (l, v, u = '') => `<div class="kpi"><span class="lbl">${l}</span><b>${v}<small>${u}</small></b></div>`;
    const cyc = jobs.filter(j => j.done).slice(0, 20).reverse();
    root.innerHTML = `<div class="kpis" style="grid-template-columns:repeat(5,1fr)">${k('작업', jobs.length, '건')}${k('재단 조각', done, '개')}${k('조각당 평균', done ? F.clock(secs / done) : '–')}${k('패스 기록', F.n(passes.length), '행')}${k('평균 최대 절삭력', passes.length ? (passes.reduce((a, p) => a + p.f_max, 0) / passes.length).toFixed(1) : '–', 'N')}</div>
      <div class="grid2"><div class="card"><header><b>패스 번호별 절삭력</b><span class="sp"></span><div class="legend"><span><i class="sw" style="background:#f0463c"></i>최대</span><span><i class="sw" style="background:#3d8bff"></i>평균</span><span class="muted">N</span></div></header><div style="padding:12px 14px">${lineChart([{ color: '#f0463c', dots: 1, pts: ks.map(x => [x, by[x].mx / by[x].n]) }, { color: '#3d8bff', dots: 1, area: 1, pts: ks.map(x => [x, by[x].mean / by[x].n]) }], { xt: ks, xf: v => v + '패스' })}</div></div>
      <div class="card"><header><b>작업별 조각당 사이클</b><span class="sp"></span><div class="legend"><span class="muted">초</span></div></header><div style="padding:12px 14px">${lineChart([{ color: '#37c8b8', dots: 1, area: 1, pts: cyc.map((j, i) => [i + 1, j.secs / j.done]) }], { xt: cyc.map((j, i) => i + 1), xf: v => '#' + cyc[v - 1].id })}</div></div></div>
      <div class="card"><header><b>이벤트 로그</b><span class="sp"></span>${API.local ? '' : `<a class="btn sm" href="api/export/passes.csv" download>${IC('down')}패스 CSV</a><a class="btn sm" href="api/export/jobs.csv" download>${IC('down')}작업 CSV</a>`}</header><div class="scroll" style="max-height:360px"><table class="tb"><tbody>${events.map(e => `<tr><td class="muted">${F.md(e.t)}</td><td><span class="tag ${e.level === 'error' ? 'crit' : e.level === 'warn' ? 'warn' : ''}">${e.code}</span></td><td>${esc(e.text)}</td><td class="muted r">${e.job_id ? '#' + e.job_id : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  /* ── 시스템 ── */
  function sysView() {
    root.innerHTML = `<div class="grid2"><div class="card"><header><b>연결</b></header><div class="pad"><div class="dlg" style="padding:0;border:0;box-shadow:none;width:auto;background:none"><div class="rows" id="sConn"></div></div><div class="field" id="sSimF"><span class="lbl">시뮬레이션 속도</span><div class="seg" id="sSim">${[1, 5, 10, 30, 60].map(v => `<button data-v="${v}">${v}×</button>`).join('')}</div></div></div></div>
      <div class="card"><header><b>소모품</b></header><div class="pad" id="sTools"></div></div></div><div class="card" id="sRos" hidden><header><b>ROS 토픽</b><span class="sp"></span><span id="sRosN"></span></header><div class="scroll" style="max-height:320px" id="sRosL"></div></div>`;
    $('#sSim').onclick = e => { const b = e.target.closest('[data-v]'); if (b) API.cmd('sim_speed', { v: +b.dataset.v }); };
    root.onclick = async e => { if (tab !== 'sys') return; const b = e.target.closest('[data-tool]'); if (b && await call(API.post('/api/tools/reset', { tool: b.dataset.tool }))) toast('초기화됨', 'ok'); };
    rosConnect();
  }
  function rosConnect() {
    if (API.local || ros || !window.ROSLIB) return;
    try {
      ros = new ROSLIB.Ros({ url: `ws://${location.hostname}:9090` }); rosState = '연결 중';
      ros.on('connection', () => { rosState = '연결됨'; ros.getTopics(r => { rosTopics = r.topics.map((t, i) => [t, r.types[i]]); if (tab === 'sys') sysUpdate(API.state); }); });
      ros.on('error', () => { rosState = '미연결'; }); ros.on('close', () => { rosState = '미연결'; ros = null; });
    } catch (e) { rosState = '미연결'; ros = null; }
  }
  function sysUpdate(s) {
    const row = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
    set('#sConn', row('로봇', s.mode === 'sim' ? '시뮬레이션' : 'Doosan M0609 · dsr_ros2') + row('서버', API.local ? '브라우저 내장 엔진' : (API.net.online ? location.host : '끊김')) + row('접속', `서비스 ${s.clients.service} · 개발자 ${s.clients.dev}`) + row('rosbridge :9090', API.local ? '–' : rosState) + row('서보', s.servo ? 'ON' : 'OFF') + row('상태', STATUS[s.status][0]));
    $('#sSimF').hidden = s.mode !== 'sim'; $$('#sSim button').forEach(b => b.classList.toggle('on', +b.dataset.v === s.sim_speed));
    const g = (l, v, lim, u, key) => { const r = v / lim; return `<div class="gauge ${r >= 1 ? 'crit' : r >= .8 ? 'warn' : ''}"><div class="top"><span class="lbl">${l}</span><span><b>${F.n(v, u === 'm' ? 1 : 0)}</b> <span class="muted">/ ${lim} ${u}</span></span></div><div class="track"><span style="width:${Math.min(100, r * 100)}%"></span></div><button class="btn sm" data-tool="${key}" style="justify-self:start">교체 완료</button></div>`; };
    set('#sTools', g('칼날 누적 절단', s.tools.blade_mm / 1000, s.settings.blade_limit_m, 'm', 'blade_mm') + g('양면테이프 사용', s.tools.tape_count, s.settings.tape_limit, '회', 'tape_count'));
    $('#sRos').hidden = !rosTopics.length; set('#sRosN', rosTopics.length + ''); set('#sRosL', `<table class="tb"><tbody>${rosTopics.map(t => `<tr><td class="id">${esc(t[0])}</td><td class="muted">${esc(t[1])}</td></tr>`).join('')}</tbody></table>`);
  }

  const VIEWS = { jog: jogView, teach: teachView, calib: calibView, test: testView, param: paramView, data: dataView, sys: sysView };
  function update(s) {
    if (!$('#dOwn')) return; S = s.settings;
    set('#dOwn', mine(s) ? '개발자' : '서비스'); set('#dOwnB', mine(s) ? '제어권 반환' : '제어권 가져오기'); $('#dOwnB').className = 'btn sm block' + (mine(s) ? '' : ' pri');
    if (tab === 'jog' && $('#jRows')) jogUpdate(s); if (tab === 'calib') calibUpdate(s); if (tab === 'sys') sysUpdate(s);
  }
  return { mount, update };
})();

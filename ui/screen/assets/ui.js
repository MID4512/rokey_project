/* 공통 UI: 아이콘, 포맷, 상단 바, 안전 오버레이, 도면 렌더러, 차트 */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICONS = {
  plan: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.2"/><path d="M13.5 21v-7.5H21z"/>',
  run: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5.5 3.5-5.5 3.5z"/>', ruler: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>', play: '<path d="M7 5l12 7-12 7z"/>', pause: '<path d="M8 5v14M16 5v14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', cog: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-2-3.5a1.5 1.5 0 0 1 2.5-1.6L8 15"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>', layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', down: '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/>', joy: '<circle cx="12" cy="6" r="3"/><path d="M12 9v7M5 20h14M8 16h8"/>', pin: '<path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', knife: '<path d="M4 20l5-5M9 15L20 4v6l-9 7z"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  db: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>', cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', probe: '<path d="M12 3v11M8 10l4 4 4-4M4 20h16"/>', grip: '<path d="M7 4v7a5 5 0 0 0 10 0V4M7 4h3M14 4h3M12 16v5"/>', box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>'
};
const IC = n => `<svg class="ic" viewBox="0 0 24 24">${ICONS[n]}</svg>`;
const LOGO = '<svg viewBox="0 0 28 28"><rect x="1" y="1" width="26" height="26" rx="7" fill="#3d8bff"/><path d="M7.5 7.5h13v6.2l-6.8 6.8H7.5z" fill="#fff"/><path d="M20.5 16.8v3.7h-3.7z" fill="#fff" opacity=".55"/></svg>';
const F = {
  clock: s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; },
  min: s => s < 60 ? `${Math.round(s)}초` : s < 3600 ? `${Math.round(s / 60)}분` : `${Math.floor(s / 3600)}시간 ${Math.round(s % 3600 / 60)}분`,
  hm: t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; },
  md: t => { const d = new Date(t); return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${F.hm(t)}`; },
  n: (v, d = 0) => Number(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }),
  day: (k = 0) => { const d = new Date(); d.setDate(d.getDate() - k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
};
const TYPE = { line: '직선', diag: '사선', hole: '따내기', poly: '다각 근사' };
const STATUS = { idle: ['대기', 'ok'], run: ['작동 중', 'run'], pause: ['일시정지', 'warn'], wait: ['작업자 대기', 'warn'], estop: ['비상정지', 'crit'], jog: ['조그', 'run'] };
const PAUSE = { user: '', estop: '비상정지 해제됨', heartbeat: '통신 끊김', dev: '개발자 제어', fault: '오류' };
const specLabel = (S, k) => k === 'A' ? `${S.spec_a_w}×${S.spec_a_h}` : `${S.spec_b_w}×${S.spec_b_h}`;

function toast(msg, level = '') { let t = $('#toasts'); if (!t) { t = document.createElement('div'); t.id = 'toasts'; document.body.append(t); } const e = document.createElement('div'); e.className = 'toast ' + level; e.innerHTML = (level === 'error' ? IC('alert') : level === 'ok' ? IC('check') : '') + esc(msg); t.append(e); setTimeout(() => e.remove(), 2800); }
async function call(p) { const r = await p; if (r && r.error) { toast(r.error, 'error'); return null; } return r; }
function dialog(html, cls = '') { const v = document.createElement('div'); v.className = 'veil'; v.innerHTML = `<div class="dlg ${cls}">${html}</div>`; document.body.append(v); v.addEventListener('click', e => { if (e.target === v || e.target.closest('[data-close]')) v.remove(); }); return v; }

/* ── 상단 바 + 안전 오버레이 ── */
const Shell = {
  mount(tabs, cur, onTab, dev) {
    this.dev = dev; this.onTab = onTab;
    $('#app').innerHTML = `<header class="bar">
      <div class="brand">${LOGO}<span>TileCut</span>${dev ? '<small>DEV</small>' : ''}</div>
      <nav class="nav">${tabs.map(t => `<button data-tab="${t[0]}">${IC(t[2])}<span>${t[1]}</span></button>`).join('')}</nav>
      <div class="sp"></div>
      <div class="cluster">
        <button class="chip opt" id="cSim" hidden></button>
        <span class="chip opt" id="cTool" hidden></span>
        <span class="chip stock opt" id="cStock"></span>
        <span class="chip" id="cOwner" hidden></span>
        <span class="chip" id="cStat"></span>
        <button class="iconbtn" id="bPause" title="일시정지" hidden>${IC('pause')}</button>
        <button class="iconbtn" id="bMode" title="${dev ? '서비스 화면' : '개발자'}">${IC(dev ? 'back' : 'cog')}</button>
        <button class="estop" id="bEstop"><span class="ring"></span>비상정지</button>
      </div></header><main id="main" style="min-height:0;display:grid"></main>`;
    $('.nav').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) onTab(b.dataset.tab); };
    $('#bEstop').onclick = () => API.cmd('estop');
    $('#bPause').onclick = () => API.cmd('pause');
    $('#bMode').onclick = () => App.go(dev ? 'service' : 'dev');
    $('#cSim').onclick = () => { const v = API.state.sim_speed; API.cmd('sim_speed', { v: v < 5 ? 10 : v < 20 ? 30 : 1 }); };
    this.tab(cur);
  },
  tab(id) { $$('.nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === id)); },
  update(s, net) {
    const S = s.settings, [txt, cls] = net.online ? STATUS[s.status] : ['연결 끊김', 'crit'];
    const set = (id, html, c) => { const e = $(id); if (!e) return; if (e._h !== html) { e.innerHTML = html; e._h = html; } if (c !== undefined && e._c !== c) { e.className = c; e._c = c; } };
    set('#cStat', `<i></i>${txt}`, 'chip ' + cls);
    set('#cStock', `소재 <b>${s.stock}</b><span class="meter"><span style="width:${s.stock / S.stock_cap * 100}%"></span></span>`, 'chip stock opt' + (s.stock <= 3 ? ' low' : ''));
    $('#cSim').hidden = s.mode !== 'sim'; set('#cSim', `시뮬레이션 <b>${s.sim_speed}×</b>`);
    const blade = s.tools.blade_mm / 1000 >= S.blade_limit_m, tape = s.tools.tape_count >= S.tape_limit;
    $('#cTool').hidden = !(blade || tape); set('#cTool', `<i></i>${blade ? '칼날' : ''}${blade && tape ? ' · ' : ''}${tape ? '테이프' : ''} 교체`, 'chip warn opt');
    const od = s.control.owner === 'dev'; $('#cOwner').hidden = !od; set('#cOwner', `<i></i>개발자 제어`, 'chip ' + (this.dev ? 'run' : 'warn'));
    $('#bPause').hidden = s.status !== 'run';
    const jt = $('.nav [data-tab="run"]'); if (jt) { const on = !!s.job; if (jt._d !== on) { jt._d = on; jt.querySelector('.dot')?.remove(); if (on) jt.insertAdjacentHTML('beforeend', '<i class="dot"></i>'); } }
    this.overlay(s, net);
  },
  overlay(s, net) {
    const mine = s.control.owner === API.role;
    const key = s.status === 'estop' ? 'estop' : s.countdown ? 'count' : (s.confirm && mine) ? 'confirm:' + s.confirm.action + (s.confirm.kind || '') : '';
    let v = $('#safety');
    if (key !== this._ok) {
      this._ok = key; v?.remove(); v = null;
      if (key) {
        v = document.createElement('div'); v.id = 'safety'; v.className = 'veil' + (key === 'estop' ? ' red' : ''); document.body.append(v);
        if (key === 'estop') { v.innerHTML = `<div class="dlg estopped"><div class="sign"></div><h3>비상정지</h3><button class="btn lg block" id="bReset">비상정지 해제</button></div>`; $('#bReset').onclick = () => API.cmd('reset'); }
        else if (key === 'count') { v.innerHTML = `<div class="dlg count"><div class="ringc"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52"/><circle class="p" cx="60" cy="60" r="52" stroke-dasharray="327" stroke-dashoffset="0"/></svg><b id="cntN"></b></div><h3>${s.countdown.action === 'resume' ? '작업 재개' : '로봇 동작 시작'}</h3><button class="btn lg block" id="bCancel">취소</button></div>`; $('#bCancel').onclick = () => API.cmd('cancel'); }
        else { const r = s.confirm.action === 'resume'; v.innerHTML = `<div class="dlg"><h3>${r ? '작업 재개' : '작업 영역 확인'}</h3><label class="check"><input type="checkbox" id="ckSafe">손과 도구가 작업 영역 밖에 있음</label><div class="acts"><button class="btn lg" id="bNo">취소</button><button class="btn lg ok" id="bYes" disabled>${IC('play')}${r ? '재개' : '로봇 동작'}</button></div></div>`; $('#ckSafe').onchange = e => $('#bYes').disabled = !e.target.checked; $('#bNo').onclick = () => API.cmd('cancel'); $('#bYes').onclick = () => call(API.cmd('confirm')); }
      }
    }
    if (key === 'count' && v) { $('#cntN').textContent = Math.ceil(s.countdown.left); $('.ringc .p').style.strokeDashoffset = 327 * (1 - s.countdown.left / s.countdown.total); }
    const bk = !net.online ? 'off' : (s.control.owner === 'dev' && !this.dev) ? 'dev' : (s.status === 'pause' && s.pause_reason === 'heartbeat') ? 'hb' : '';
    if (bk !== this._bk) { this._bk = bk; $('#banner')?.remove(); if (bk) { const b = document.createElement('div'); b.id = 'banner'; b.className = 'banner' + (bk === 'off' ? ' crit' : ''); b.innerHTML = IC(bk === 'dev' ? 'lock' : 'alert') + { off: '서버 연결 끊김 · 재연결 중', dev: '개발자 제어 중', hb: '통신 끊김으로 일시정지됨' }[bk]; document.body.append(b); } }
  }
};

/* ── 도면 ── */
const Draw = {
  path: p => 'M' + p.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z',
  thumb(room) { const [x0, y0, x1, y1] = Planner.bbox(room.outer), m = Math.max(x1 - x0, y1 - y0) * .04; return `<svg viewBox="${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}"><path d="${this.path(room.outer)}"/></svg>`; },
  room(room, plan, S, o = {}) {
    const [x0, y0, x1, y1] = Planner.bbox(room.outer), W = x1 - x0, H = y1 - y0, M = Math.max(W, H), pad = o.dims ? M * .085 : M * .03, fs = M * .021;
    const cols = room.cols.map(c => Planner.poly(c, S.circle_segments));
    let h = `<svg viewBox="${x0 - pad} ${y0 - pad} ${W + 2 * pad} ${H + 2 * pad}" preserveAspectRatio="xMidYMid meet"><defs><pattern id="hatch" width="${M * .012}" height="${M * .012}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${M * .003}" height="${M * .012}" fill="#566174"/></pattern></defs>`;
    h += `<path class="floor" d="${this.path(room.outer)}"/>`;
    if (plan) {
      h += `<g class="tiles${o.anim ? ' in' : ''}">`;
      plan.tiles.forEach((t, i) => {
        const d = this.path(t.po) + t.holes.map(x => this.path(x)).join(''), dl = o.anim ? ` style="animation-delay:${Math.min(600, (t.y - y0) / H * 420 + (t.x - x0) / W * 180).toFixed(0)}ms"` : '';
        if (t.kind === 'cut') { const st = o.status ? ' ' + (o.status[t.piece.id] || 'todo') : ''; h += `<path class="t-cut ${t.piece.type}${st}" fill-rule="evenodd" data-p="${t.piece.id}" d="${d}"${dl}/>`; }
        else h += `<path class="t-${t.kind}" fill-rule="evenodd" d="${d}"${dl}/>`;
      });
      h += '</g>';
      if (o.labels) plan.tiles.forEach(t => { if (t.kind !== 'cut') return; const b = Planner.bbox(t.po), w = b[2] - b[0], hh = b[3] - b[1]; if (Math.min(w, hh) < M * .03 || t.piece.area < t.w * t.h * .2) return; let cx = 0, cy = 0, A = 0; t.po.forEach((q, i) => { const n = t.po[(i + 1) % t.po.length], c = q[0] * n[1] - n[0] * q[1]; A += c; cx += (q[0] + n[0]) * c; cy += (q[1] + n[1]) * c; }); h += `<text class="pno" x="${cx / (3 * A)}" y="${cy / (3 * A)}" font-size="${Math.min(fs * (o.fsK || 1.05), Math.min(w, hh) * .5)}">${t.piece.no}</text>`; });
    }
    room.cols.forEach((c, i) => { h += `<path class="col" d="${this.path(cols[i])}"/>`; if (c.circle) h += `<circle class="col-x" fill="none" stroke-dasharray="${M * .008}" cx="${c.circle[0]}" cy="${c.circle[1]}" r="${c.circle[2]}"/>`; else { const b = Planner.bbox(c); h += `<path class="col-x" d="M${b[0]} ${b[1]}L${b[2]} ${b[3]}M${b[2]} ${b[1]}L${b[0]} ${b[3]}"/>`; } });
    h += `<path class="wall" d="${this.path(room.outer)}"/>`;
    room.doors.forEach(([ax, ay, bx, by, nx, ny]) => { const w = Math.hypot(bx - ax, by - ay), lx = ax + nx * w, ly = ay + ny * w, sw = (nx * (by - ay) - ny * (bx - ax)) > 0 ? 1 : 0; h += `<path class="door-gap" d="M${ax} ${ay}L${bx} ${by}"/><path class="door" d="M${ax} ${ay}L${lx} ${ly}A${w} ${w} 0 0 ${sw} ${bx} ${by}"/>`; });
    if (o.dims) {
      const a = y0 - pad * .5, b = x0 - pad * .5, t = pad * .14;
      h += `<g class="dim"><line x1="${x0}" y1="${a}" x2="${x1}" y2="${a}"/><line x1="${x0}" y1="${a - t}" x2="${x0}" y2="${a + t}"/><line x1="${x1}" y1="${a - t}" x2="${x1}" y2="${a + t}"/><text x="${(x0 + x1) / 2}" y="${a - t * 1.6}" font-size="${fs}">${F.n(W)}</text>
        <line x1="${b}" y1="${y0}" x2="${b}" y2="${y1}"/><line x1="${b - t}" y1="${y0}" x2="${b + t}" y2="${y0}"/><line x1="${b - t}" y1="${y1}" x2="${b + t}" y2="${y1}"/><text transform="translate(${b - t * 1.6} ${(y0 + y1) / 2}) rotate(-90)" font-size="${fs}">${F.n(H)}</text></g>`;
    }
    return h + '</svg>';
  },
  /* 지그 위 한 장: 남길 조각, 절단선, 칼 위치 (모형 mm) */
  jig(p, S, j) {
    const k = S.scale, W = S.jig_w, H = S.jig_h, tw = p.tw / k, th = p.th / k, ox = (W - tw) / 2, oy = (H - th) / 2, m = 8;
    const pt = q => `${(q[0] / k).toFixed(2)} ${(q[1] / k).toFixed(2)}`, path = a => 'M' + a.map(pt).join('L') + 'Z';
    let h = `<svg viewBox="${-m} ${-m} ${W + 2 * m} ${H + 2 * m}"><defs><pattern id="perf" width="10" height="10" patternUnits="userSpaceOnUse"><circle class="perf" cx="5" cy="5" r="1.5"/></pattern></defs>
      <rect x="${-m + 1}" y="${-m + 1}" width="${W + 2 * m - 2}" height="${H + 2 * m - 2}" rx="4" fill="#0e1319" stroke="#232a36" stroke-width=".6"/><rect x="${-m + 1}" y="${-m + 1}" width="${W + 2 * m - 2}" height="${H + 2 * m - 2}" fill="url(#perf)"/>`;
    const onJig = !j || (j.phase >= 2 && j.phase <= 4 && !(j.phase === 4 && j.phase_p > .25));
    h += `<g transform="translate(${ox} ${oy})">`;
    if (onJig) {
      h += `<rect class="board" width="${tw}" height="${th}" rx=".6"/><path class="board-keep" fill-rule="evenodd" d="${path(p.lo)}${p.lh.map(path).join('')}"/>`;
      p.segs.forEach(([a, b], i) => { const c = !j ? 'cur' : j.phase > 3 || (j.phase === 3 && i < j.seg) ? 'done' : ''; h += `<path class="cutline ${c}" d="M${pt(a)}L${pt(b)}"/>`; });
      if (j && j.phase === 3 && j.knife) { const a = p.segs[j.seg][0]; h += `<path class="cutline cur" d="M${pt(a)}L${pt(j.knife)}"/><g class="knife" transform="translate(${pt(j.knife)}) rotate(${j.ang})"><path d="M-9 -2.2h7.5l3 2.2-3 2.2H-9z"/><circle r="1.5"/></g>`; }
    }
    h += `</g><path d="M${ox - 3} ${oy + th + 3}h${tw * .5}M${ox - 3} ${oy + th + 3}v${-th * .5}" stroke="#3d8bff" stroke-width="1.6" fill="none" stroke-linecap="round"/>`;
    return h + '</svg>';
  },
  piece(p, S) { const k = S.scale, tw = p.tw / k, th = p.th / k, pt = q => `${(q[0] / k).toFixed(1)} ${(q[1] / k).toFixed(1)}`, path = a => 'M' + a.map(pt).join('L') + 'Z', m = Math.max(tw, th) * .06; return `<svg viewBox="${-m} ${-m} ${tw + 2 * m} ${th + 2 * m}"><rect width="${tw}" height="${th}" fill="#232a36" rx="1"/><path fill="#e9e6df" fill-rule="evenodd" d="${path(p.lo)}${p.lh.map(path).join('')}"/></svg>`; }
};

/* ── 꺾은선 차트 ── */
function lineChart(series, o = {}) {
  const W = 640, H = 210, L = 34, R = 26, T = 12, B = 24, all = series.flatMap(s => s.pts);
  if (!all.length) return `<svg class="chart" viewBox="0 0 ${W} ${H}"></svg>`;
  const xm = Math.max(...all.map(p => p[0])) || 1, x0 = o.x0 ?? Math.min(...all.map(p => p[0])), ymRaw = Math.max(...all.map(p => p[1])) * 1.12 || 1, st = ymRaw > 40 ? 10 : ymRaw > 16 ? 5 : ymRaw > 8 ? 2 : 1, ym = Math.ceil(ymRaw / st) * st;
  const X = v => L + (v - x0) / ((xm - x0) || 1) * (W - L - R), Y = v => T + (1 - v / ym) * (H - T - B);
  let h = `<svg class="chart" viewBox="0 0 ${W} ${H}">`;
  for (let v = 0; v <= ym; v += st) h += `<line class="gl" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 7}" y="${Y(v) + 3.5}" text-anchor="end">${v}</text>`;
  (o.xt || [x0, (x0 + xm) / 2, xm]).forEach(v => h += `<text x="${X(v)}" y="${H - 6}" text-anchor="middle">${o.xf ? o.xf(v) : Math.round(v * 10) / 10}</text>`);
  series.forEach(s => { const d = s.pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(''); if (s.area) h += `<path d="${d}L${X(s.pts.at(-1)[0])} ${Y(0)}L${X(s.pts[0][0])} ${Y(0)}Z" fill="${s.color}" opacity=".12"/>`; h += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`; if (s.dots) s.pts.forEach(p => h += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.2" fill="${s.color}"/>`); });
  return h + '</svg>';
}
const PASS_COLORS = ['#5aa9ff', '#b58cff', '#37c8b8', '#f08bb4', '#f2a93b', '#9fd356'];

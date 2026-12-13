/* 서비스 화면: 시공 계획 · 작업 · 수동 재단 · 기록 */
const Service = (() => {
  let tab = 'plan', root, S, lastJobId = null;
  const P = { room: 'lv2', cat: '전체', spec: 'A', ori: 'v', pattern: 'grid', origin: 'corner', plan: null, sel: null };
  const M = { spec: 'A', w: 45, h: 60, corner: '', ca: 15, cb: 15, hole: false, d: 12, hx: 22, hy: 30, qty: 1, list: [], mode: 'dim', gsegs: [], gp: null, jig: null };
  const H = { period: 'all', result: '', rows: [] };
  const R = { key: '', spark: [], pile: -1, idx: -1 };
  const room = () => API.rooms.find(r => r.id === P.room);
  const opts = () => ({ spec: P.spec, ori: P.ori, pattern: P.pattern, origin: P.origin });
  const busy = s => !!s.job || s.status !== 'idle' || s.control.owner !== 'service';

  /* ── 시공 계획 ── */
  function planView() {
    const cats = ['전체', ...new Set(API.rooms.map(r => r.cat))];
    root.className = 'view plan';
    root.innerHTML = `
      <aside class="card rooms"><div class="filter"><div class="seg" id="pCat">${cats.map(c => `<button data-v="${c}" class="${c === P.cat ? 'on' : ''}">${c}</button>`).join('')}</div></div><div class="list scroll" id="pRooms"></div></aside>
      <section class="card stage"><div class="head" id="pHead"></div><div class="canvas" id="pCanvas"></div><div class="foot" id="pFoot"></div></section>
      <aside class="side">
        <div class="cta"><button class="btn lg" id="pPrev">${IC('eye')}미리보기</button><button class="btn lg pri" id="pStart">${IC('play')}작업 시작</button></div>
        <div class="card opts">
          <div class="field"><span class="lbl">타일 규격</span><div class="spec2" id="pSpec"></div></div>
          <div class="row2"><div class="field"><span class="lbl">방향</span><div class="seg" id="pOri"><button data-v="v">세로</button><button data-v="h">가로</button></div></div>
          <div class="field"><span class="lbl">시작점</span><div class="seg" id="pOrg"><button data-v="corner">모서리</button><button data-v="center">중앙</button></div></div></div>
          <div class="field"><span class="lbl">패턴</span><div class="seg" id="pPat"><button data-v="grid">정렬</button><button data-v="half">반칸 엇갈림</button></div></div>
        </div>
        <div class="kpis" id="pKpi"></div>
        <div class="card pieces"><header><b>재단 조각</b><span id="pCnt"></span></header><div class="scroll" id="pList"></div></div>
      </aside>`;
    const segBind = (id, key) => $(id).onclick = e => { const b = e.target.closest('[data-v]'); if (!b || b.disabled) return; P[key] = b.dataset.v; if (key === 'cat') return rooms(); if (P.plan) compute(false); controls(); };
    segBind('#pCat', 'cat'); segBind('#pOri', 'ori'); segBind('#pOrg', 'origin'); segBind('#pPat', 'pattern');
    $('#pSpec').onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; P.spec = b.dataset.v; if (P.plan) compute(false); controls(); };
    $('#pRooms').onclick = e => { const b = e.target.closest('[data-id]'); if (!b) return; P.room = b.dataset.id; P.plan = null; P.sel = null; rooms(); stage(false); side(); };
    $('#pPrev').onclick = () => compute(true);
    $('#pStart').onclick = startRoom;
    const cv = $('#pCanvas');
    cv.onmousemove = e => { const t = e.target.closest('[data-p]'); let tip = $('.tip', cv); if (!t || !P.plan) { tip?.remove(); return; } const p = P.plan.pieces.find(x => x.id === t.dataset.p); if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; cv.append(tip); } tip.innerHTML = `<b>${p.id}</b><span class="muted">${TYPE[p.type]} · ${F.n(p.bw / S.scale, 1)} × ${F.n(p.bh / S.scale, 1)} mm</span>`; const r = cv.getBoundingClientRect(); tip.style.left = Math.min(r.width - 190, e.clientX - r.left + 14) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; };
    cv.onmouseleave = () => $('.tip', cv)?.remove();
    cv.onclick = e => { const t = e.target.closest('[data-p]'); if (t) select(t.dataset.p, true); };
    $('#pList').onclick = e => { const t = e.target.closest('[data-p]'); if (t) select(t.dataset.p, false); };
    rooms(); controls(); stage(false); side();
  }
  function rooms() {
    $$('#pCat button').forEach(b => b.classList.toggle('on', b.dataset.v === P.cat));
    $('#pRooms').innerHTML = API.rooms.filter(r => P.cat === '전체' || r.cat === P.cat).map(r => `<button class="room${r.id === P.room ? ' on' : ''}" data-id="${r.id}"><div class="th">${Draw.thumb(r)}</div><div><b>${r.name}</b><span>${r.size}</span></div></button>`).join('');
  }
  function controls() {
    const sq = k => { const [w, h] = Planner.specDims(S, k, 'v'); return w === h; };
    $('#pSpec').innerHTML = ['A', 'B'].map(k => { const [w, h] = Planner.specDims(S, k, 'v'), m = 26 / Math.max(w, h); return `<button class="spec${P.spec === k ? ' on' : ''}" data-v="${k}"><i style="width:${w * m}px;height:${h * m}px"></i><div><b>${w} × ${h}</b><span>모형 ${w / S.scale} × ${h / S.scale} mm</span></div></button>`; }).join('');
    [['#pOri', 'ori'], ['#pOrg', 'origin'], ['#pPat', 'pattern']].forEach(([id, k]) => $$(id + ' button').forEach(b => { b.classList.toggle('on', b.dataset.v === P[k]); if (k === 'ori') b.disabled = sq(P.spec); }));
  }
  function compute(anim) { P.plan = Planner.compute(room(), opts(), S); P.sel = null; stage(anim); side(); }
  function stage(anim) {
    const r = room(), pl = P.plan;
    $('#pHead').innerHTML = `<span class="code">${r.code}</span><h2>${r.name}</h2><span class="muted">${r.size}</span>${r.tags.map(t => `<span class="tag">${t}</span>`).join('')}
      <div class="legend">${pl ? `<span><i class="sw full"></i>온장</span>${['line', 'diag', 'hole', 'poly'].filter(t => pl.pieces.some(p => p.type === t)).map(t => `<span><i class="sw ${t}"></i>${TYPE[t]}</span>`).join('')}${pl.thin ? '<span><i class="sw thin"></i>최소 폭 미만</span>' : ''}` : ''}</div>`;
    $('#pCanvas').innerHTML = Draw.room(r, pl, S, { dims: true, labels: true, anim });
    $('#pFoot').innerHTML = pl ? pl.warn.map(w => `<span class="tag ${w.level === 'info' ? '' : w.level === 'block' ? 'crit' : 'warn'}">${IC('alert').replace('class="ic"', 'class="ic" style="width:13px;height:13px"')}${w.text}</span>`).join('') : '';
  }
  function side() {
    const pl = P.plan, s = API.state, blocked = pl && pl.warn.some(w => w.level === 'block');
    $('#pStart').disabled = !pl || !pl.pieces.length || blocked || busy(s);
    const k = (l, v, u) => `<div class="kpi"><span class="lbl">${l}</span><b>${v}<small>${u}</small></b></div>`;
    $('#pKpi').innerHTML = pl ? k('바닥 면적', F.n(pl.areaM2, 1), 'm²') + k('온장 · 작업자 준비', pl.full, '장') + k('재단 조각', pl.pieces.length, '개') + k('예상 시간', F.min(pl.time).replace(/[^\d ]+/g, m => `<small>${m}</small>`), '') + k('절단 길이', F.n(pl.len / S.scale / 1000, 2), 'm') + k('필요 소재', pl.pieces.length, '장')
      : ['바닥 면적', '온장 · 작업자 준비', '재단 조각', '예상 시간', '절단 길이', '필요 소재'].map(l => `<div class="kpi"><span class="lbl">${l}</span><b class="faint">–</b></div>`).join('');
    $('#pCnt').textContent = pl ? pl.pieces.length : '';
    $('#pList').innerHTML = pl ? `<table class="tb"><thead><tr><th>번호</th><th>유형</th><th class="r">치수 mm</th><th class="r">절단 mm</th></tr></thead><tbody>${pl.pieces.map(p => `<tr class="click" data-p="${p.id}"><td class="id">${p.id}</td><td><span class="tag"><i class="sw ${p.type}"></i>${TYPE[p.type]}</span></td><td class="r">${F.n(p.bw / S.scale, 1)} × ${F.n(p.bh / S.scale, 1)}</td><td class="r">${F.n(p.len / S.scale)}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${IC('eye')}</div>`;
  }
  function select(id, scroll) { P.sel = id; $$('#pCanvas .t-cut').forEach(e => e.classList.toggle('on', e.dataset.p === id)); $$('#pList tr').forEach(e => { const on = e.dataset.p === id; e.classList.toggle('on', on); if (on && scroll) e.scrollIntoView({ block: 'nearest' }); }); }
  function startDialog(rows, go) {
    const s = API.state, v = dialog(`<h3>작업 시작</h3><div class="rows">${rows.map(r => `<div><span>${r[0]}</span><b>${r[1]}</b></div>`).join('')}</div><div class="acts"><button class="btn lg" data-close>취소</button><button class="btn lg pri" id="dGo">${IC('play')}시작</button></div>`);
    $('#dGo', v).onclick = async () => { v.remove(); const r = await call(go()); if (r) setTab('run'); };
  }
  function startRoom() {
    const pl = P.plan, r = room(), s = API.state;
    startDialog([['시공 구역', r.name], ['타일', specLabel(S, P.spec)], ['재단 조각', pl.pieces.length + '개'], ['온장 · 작업자 준비', pl.full + '장'], ['소재', `${s.stock}장 적재 / ${pl.pieces.length}장 필요`], ['예상 시간', F.min(pl.time)]],
      () => API.post('/api/jobs', { kind: 'room', room_id: r.id, title: r.name, spec: P.spec, full: pl.full, pieces: pl.pieces, plan: { room_id: r.id, opts: opts() } }));
  }

  /* ── 작업 ── */
  const STEPS = [['소재 확인', 'probe'], ['집기', 'grip'], ['소재 떼기', 'hand'], ['재단', 'knife'], ['적재', 'layers'], ['조각 떼기', 'hand']];
  const OPS = {
    peel_jig: ['소재 떼기', id => ['블럭에서 소재 분리', '지그 핀에 밀착']], peel_stack: ['조각 떼기', id => ['블럭에서 조각 분리', `조각에 ${id} 기입`, '지그 자투리 제거']],
    collect: ['조각 수거', id => ['지그에서 조각 수거', `조각에 ${id} 기입`, '지그 자투리 제거']], refill: ['소재 보충', () => ['소재 더미에 폼보드 적재', '모서리 정렬']], unload: ['적재 더미 비우기', () => ['적재 더미 수거', '번호 순서 유지']]
  };
  function runView() {
    const s = API.state, j = s.job; R.key = j ? 'job' + j.id : s.last_job ? 'last' + s.last_job.id : 'none'; R.pile = R.idx = -1; R.now = ''; R.spark = [];
    if (!j) {
      root.className = 'view'; const l = s.last_job;
      root.innerHTML = l ? `<div class="card donebox"><div class="big${l.result === '완료' ? '' : ' stop'}">${IC(l.result === '완료' ? 'check' : 'stop')}</div><h2>${esc(l.title)} · ${l.result}</h2>
        <div class="kpis"><div class="kpi"><span class="lbl">재단</span><b>${l.done}<small>/ ${l.total}</small></b></div><div class="kpi"><span class="lbl">소요</span><b>${F.clock(l.secs)}</b></div><div class="kpi"><span class="lbl">온장 준비</span><b>${l.full}<small>장</small></b></div><div class="kpi"><span class="lbl">적재</span><b>${l.pile.length}<small>장</small></b></div></div>
        <div style="display:flex;gap:8px"><button class="btn lg" id="rHist">${IC('list')}기록</button><button class="btn lg pri" id="rOk">${IC('check')}확인</button></div></div>`
        : `<div class="card"><div class="empty">${IC('run')}<button class="btn" id="rPlan">${IC('plan')}시공 계획</button></div></div>`;
      $('#rOk') && ($('#rOk').onclick = async () => { await API.cmd('dismiss'); setTab('plan'); }); $('#rHist') && ($('#rHist').onclick = () => setTab('hist')); $('#rPlan') && ($('#rPlan').onclick = () => setTab('plan'));
      return;
    }
    root.className = 'view run';
    root.innerHTML = `
      <div class="card jobhead"><div><h2>${esc(j.title)}<span class="tag acc">#${j.id}</span><span id="rTag"></span></h2><div class="sub">${j.kind === 'manual' ? '수동 재단' : specLabel(S, j.spec) + ' · 온장 ' + j.full + '장 작업자 준비'}</div></div>
        <div class="prog"><div class="nums"><b id="rDone"></b><span>/ ${j.total} 조각</span><em id="rPhase"></em></div><div class="track"><span id="rBar"></span></div></div>
        <div class="times"><div><span class="lbl">경과</span><b id="rEl"></b></div><div><span class="lbl">남은 시간</span><b id="rRem"></b></div></div>
        <div class="acts"><button class="btn" id="rPause"></button><button class="btn danger" id="rAbort">${IC('stop')}중단</button></div></div>
      <div class="col3 runL"><div class="card cell"><header><b>${j.kind === 'manual' ? '재단 목록' : '시공도'}</b></header><div class="${j.kind === 'manual' ? 'scroll' : 'minimap'}" id="rMap"></div></div>
        <div class="card cell"><header><b>대기열</b><span class="sp"></span><span id="rQn"></span></header><div class="scroll queue" id="rQueue"></div></div></div>
      <div class="card jig"><header><b>지그</b><span id="rPid"></span><span class="sp"></span><span id="rTool"></span></header>
        <div class="steps" id="rSteps">${STEPS.map((x, i) => `<div class="step${i === 2 || i === 5 ? ' hand' : ''}"><i>${IC(x[1])}</i>${x[0]}</div>`).join('')}</div>
        <div class="jigview" id="rJig"></div>
        <div class="jigbar"><div><span class="lbl">패스</span><b id="rPass"></b></div><div><span class="lbl">절단선</span><b id="rSeg"></b></div><div><span class="lbl">Fz</span><b id="rFz"></b></div><div><span class="lbl">속도</span><b id="rSpd"></b></div><svg class="spark" id="rSpark" viewBox="0 0 200 38" preserveAspectRatio="none"></svg></div></div>
      <div class="col3 runR"><div id="rNow"></div><div class="card cell"><header><b>적재 더미</b><span class="sp"></span><span id="rPn"></span></header><div class="pile" id="rPile"></div></div></div>`;
    if (j.kind !== 'manual' && j.plan) { const rm = API.rooms.find(r => r.id === j.plan.room_id); R.plan = Planner.compute(rm, j.plan.opts, S); $('#rMap').innerHTML = Draw.room(rm, R.plan, S, { status: {}, labels: true, fsK: 2 }); } else R.plan = null;
    $('#rPause').onclick = () => API.state.status === 'pause' ? call(API.cmd('resume')) : API.cmd('pause');
    $('#rAbort').onclick = () => { const v = dialog(`<h3>작업 중단</h3><div class="rows"><div><span>완료</span><b>${API.state.job.done} / ${API.state.job.total}</b></div></div><div class="acts"><button class="btn lg" data-close>취소</button><button class="btn lg danger" id="dAb">${IC('stop')}중단</button></div>`); $('#dAb', v).onclick = async () => { v.remove(); if (API.state.status === 'run') await API.cmd('pause'); call(API.cmd('abort')); }; };
    $('#rNow').onclick = e => { if (e.target.closest('#rOpDone')) call(API.cmd('operator_done')); };
    runUpdate(s);
  }
  function runUpdate(s) {
    const j = s.job; if (!j) return;
    const p = j.piece, T = (id, v) => { const e = $(id); if (e && e._v !== v) { e.textContent = v; e._v = v; } }, Hh = (id, v) => { const e = $(id); if (e && e._v !== v) { e.innerHTML = v; e._v = v; } };
    T('#rDone', j.done); $('#rBar').style.width = ((j.done + (j.phase + j.phase_p) / 6) / j.total * 100).toFixed(1) + '%';
    T('#rPhase', s.status === 'wait' ? OPS[s.operator.kind][0] : STEPS[j.phase][0]); T('#rEl', F.clock(j.elapsed)); T('#rRem', F.clock(j.remaining));
    Hh('#rTag', s.status === 'pause' ? `<span class="tag warn">일시정지${PAUSE[s.pause_reason] ? ' · ' + PAUSE[s.pause_reason] : ''}</span>` : s.status === 'estop' ? '<span class="tag crit">비상정지</span>' : '');
    Hh('#rPause', s.status === 'pause' ? IC('play') + '재개' : IC('pause') + '일시정지'); $('#rPause').disabled = !(s.status === 'run' || s.status === 'pause'); $('#rPause').classList.toggle('ok', s.status === 'pause'); $('#rAbort').disabled = s.status === 'estop';
    Hh('#rPid', `<span class="tag acc">${p.id}</span>`); Hh('#rTool', j.phase === 3 ? `<span class="tag crit">${IC('knife').replace('class="ic"', 'class="ic" style="width:13px;height:13px"')}칼</span>` : '<span class="tag">나무블럭</span>');
    $$('#rSteps .step').forEach((e, i) => { e.classList.toggle('done', i < j.phase); e.classList.toggle('on', i === j.phase); e.classList.toggle('skip', i === 4 && !p.pickable); });
    $('#rJig').innerHTML = Draw.jig(p, S, j);
    T('#rPass', j.phase === 3 ? `${j.pass} / ${S.passes}` : '–'); T('#rSeg', j.phase === 3 ? `${j.seg + 1} / ${p.segs.length}` : `– / ${p.segs.length}`);
    Hh('#rFz', `${Math.abs(s.force[2]).toFixed(1)}<small>N</small>`); Hh('#rSpd', `${Math.round(s.speed)}<small>mm/s</small>`);
    R.spark.push(Math.abs(s.force[2])); if (R.spark.length > 90) R.spark.shift();
    const d = R.spark.map((v, i) => (i ? 'L' : 'M') + (i / 89 * 200).toFixed(1) + ' ' + (36 - Math.min(34, v * 2)).toFixed(1)).join(''); $('#rSpark').innerHTML = `<path class="a" d="${d}L${(R.spark.length - 1) / 89 * 200} 38L0 38Z"/><path class="l" d="${d}"/>`;
    const nk = s.status === 'wait' ? 'op' + s.operator.kind + p.id + s.operator.step + s.control.owner : 'p' + p.id;
    if (R.now !== nk) {
      R.now = nk;
      if (s.status === 'wait') { const o = OPS[s.operator.kind]; $('#rNow').innerHTML = `<div class="card now op"><div class="hd">${IC('hand')}작업자 단계</div><h3>${o[0]}</h3><ol>${o[1](p.id).map(x => `<li>${x}</li>`).join('')}</ol><button class="btn lg ok block" id="rOpDone" ${s.control.owner !== 'service' ? 'disabled' : ''}>${IC('check')}완료</button></div>`; }
      else $('#rNow').innerHTML = `<div class="card now"><span class="lbl">현재 조각</span><div class="pid">${p.id}</div><div class="meta"><span class="tag"><i class="sw ${p.type}"></i>${TYPE[p.type]}</span><span class="tag">${F.n(p.bw / S.scale, 1)} × ${F.n(p.bh / S.scale, 1)} mm</span><span class="tag">절단 ${F.n(p.len / S.scale)} mm</span>${p.pickable ? '' : '<span class="tag warn">작업자 수거</span>'}</div></div>`;
    }
    if (R.idx !== j.idx) {
      R.idx = j.idx;
      const rest = j.pieces.filter(x => x.st !== 'done' && x.st !== 'manual'); T('#rQn', rest.length);
      $('#rQueue').innerHTML = rest.slice(0, 40).map(x => `<div class="qrow${x.st === 'run' ? ' cur' : ''}"><span class="n">${x.no}</span><b>${x.id}</b><span class="tag"><i class="sw ${x.type}"></i>${TYPE[x.type]}</span></div>`).join('');
      if (R.plan) $$('#rMap .t-cut').forEach(e => { const x = j.pieces.find(q => q.id === e.dataset.p); e.classList.remove('todo', 'done', 'cur'); e.classList.add(!x || x.st === 'queued' ? 'todo' : x.st === 'run' ? 'cur' : 'done'); });
      else $('#rMap').innerHTML = j.pieces.map(x => `<div class="qrow ${x.st === 'run' ? 'cur' : x.st === 'queued' ? '' : 'done'}"><span class="n">${x.no}</span><b>${x.id}</b><span class="tag ${x.st === 'queued' ? '' : x.st === 'run' ? 'acc' : 'ok'}">${x.st === 'queued' ? '대기' : x.st === 'run' ? '진행' : '완료'}</span></div>`).join('');
    }
    if (R.pile !== s.pile.length) { const grow = s.pile.length > R.pile && R.pile >= 0; R.pile = s.pile.length; T('#rPn', `${s.pile.length} / ${S.stack_limit}`); $('#rPile').innerHTML = '<div class="base"></div>' + s.pile.map((id, i) => `<div class="sl${grow && i === s.pile.length - 1 ? ' new' : ''}"><span>${i + 1}</span>${id}<em>${i === 0 ? '맨 아래' : ''}</em></div>`).join(''); }
  }

  /* ── 수동 재단 ── */
  function manualPiece() { const k = S.scale; return Planner.manual(S, { spec: M.spec, w: M.w * k, h: M.h * k, corner: M.corner, ca: M.ca * k, cb: M.cb * k, d: M.hole ? M.d * k : 0, hx: M.hx * k, hy: M.hy * k }); }
  const MODE_SEG = () => `<div class="field"><span class="lbl">입력 방식</span><div class="seg" id="mMode"><button data-v="dim" class="${M.mode === 'dim' ? 'on' : ''}">치수 입력</button><button data-v="grid" class="${M.mode === 'grid' ? 'on' : ''}">격자 지정</button></div></div><hr>`;
  const SIDE = () => `<aside class="side" style="grid-template-rows:auto auto minmax(0,1fr)"><div class="cta" style="grid-template-columns:1fr"><button class="btn lg pri" id="mStart">${IC('play')}작업 시작</button></div><div class="kpis" id="mKpi"></div>
        <div class="card pieces"><header><b>재단 목록</b><span id="mCnt"></span></header><div class="scroll" id="mList"></div></div></aside>`;
  function manualSide() {   /* 재단 목록·작업 시작: 치수 입력과 격자 지정이 같이 씀 */
    $('#mMode').onclick = e => { const b = e.target.closest('[data-v]'); if (b && b.dataset.v !== M.mode) { M.mode = b.dataset.v; manualView(); } };
    $('#mList').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { M.list.splice(+b.dataset.rm, 1); manualList(); } };
    $('#mStart').onclick = () => {
      const pieces = []; M.list.forEach(it => { for (let i = 0; i < it.qty; i++) pieces.push(Object.assign({}, it.piece, { id: 'M-' + String(pieces.length + 1).padStart(2, '0') })); });
      startDialog([['재단', pieces.length + '조각'], ['소재', `${API.state.stock}장 적재 / ${pieces.length}장 필요`], ['예상 시간', F.min(pieces.reduce((a, p) => a + p.time, 0))]], async () => { const r = await API.post('/api/jobs', { kind: 'manual', room_id: 'manual', title: '수동 재단', spec: M.spec, full: 0, pieces }); if (!r.error) M.list = []; return r; });
    };
  }
  function manualView() {
    if (M.mode === 'grid') return gridView();
    root.className = 'view manual';
    const num = (id, l, u) => `<div class="field"><label class="lbl" for="${id}">${l}</label><div class="input"><input type="number" id="${id}" data-k="${id.slice(1)}" value="${M[id.slice(1)]}" min="0" step="0.5"><span>${u}</span></div></div>`;
    const cs = { '': '<path d="M3 3h10v10H3z"/>', tl: '<path d="M7 3h6v10H3V7z"/>', tr: '<path d="M3 3h6l4 4v6H3z"/>', bl: '<path d="M3 3h10v10H7L3 9z"/>', br: '<path d="M3 3h10v6l-4 4H3z"/>' };
    root.innerHTML = `
      <aside class="card scroll"><div class="form" id="mForm">${MODE_SEG()}
        <div class="field"><span class="lbl">소재</span><div class="spec2" id="mSpec"></div></div>
        <div class="row2">${num('mw', '가로', 'mm')}${num('mh', '세로', 'mm')}</div><hr>
        <div class="field"><span class="lbl">모서리 사선</span><div class="corner" id="mCorner">${Object.keys(cs).map(k => `<button data-v="${k}" title="${k || '없음'}"><svg viewBox="0 0 16 16">${cs[k]}</svg></button>`).join('')}</div></div>
        <div class="row2" id="mCr">${num('mca', '가로 변', 'mm')}${num('mcb', '세로 변', 'mm')}</div><hr>
        <div class="field"><span class="lbl">따내기 구멍</span><div class="seg" id="mHole"><button data-v="">없음</button><button data-v="1">다각형</button></div></div>
        <div id="mHr" style="display:grid;gap:12px">${num('md', '지름', 'mm')}<div class="row2">${num('mhx', '중심 X', 'mm')}${num('mhy', '중심 Y', 'mm')}</div></div><hr>
        <div class="row2" style="align-items:end"><div class="field"><label class="lbl" for="mqty">수량</label><div class="input"><input type="number" id="mqty" data-k="qty" value="${M.qty}" min="1" max="20" step="1"><span>장</span></div></div><button class="btn pri" id="mAdd" style="height:38px">${IC('plus')}목록에 추가</button></div>
      </div></aside>
      <section class="card stage"><div class="head" id="mHead"></div><div class="canvas" id="mCanvas"></div><div class="foot" id="mFoot"></div></section>
      ${SIDE()}`;
    $('#mForm').oninput = e => { const k = e.target.dataset.k; if (k) { M[k] = +e.target.value || 0; manualDraw(); } };
    $('#mSpec').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { M.spec = b.dataset.v; const [w, h] = Planner.specDims(S, M.spec, 'v'); M.w = Math.min(M.w, w / S.scale); M.h = Math.min(M.h, h / S.scale); manualView(); } };
    $('#mCorner').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { M.corner = b.dataset.v; manualDraw(); } };
    $('#mHole').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { M.hole = !!b.dataset.v; manualDraw(); } };
    $('#mAdd').onclick = () => { const r = manualPiece(); if (r.err.length) return toast(r.err[0], 'error'); M.list.push({ piece: r.piece, qty: Math.max(1, Math.min(20, Math.round(M.qty))), label: `${M.w} × ${M.h}` + (M.corner ? ' · 사선' : '') + (M.hole ? ` · Ø${M.d}` : '') }); manualList(); };
    manualSide(); manualDraw(); manualList();
  }

  /* ── 수동 재단 · 격자 지정 (2026-12-14) ──
     지그 재단 영역(jig_w × jig_h)을 1cm 격자로 그린다. 왼쪽 위 = 지그 원점(티칭 '지그 원점'), 오른쪽 = 지그 +X, 아래쪽 = 지그 −Y
     (교육장: 자재가 원점에서 베이스 +X, −Y 쪽). 격자점 두 곳을 누르면 선 하나, '예약에 추가'로 재단 목록에 들어간다.
     조각 좌표는 기존과 같은 타일 단위(mm × 축척), y는 화면 아래쪽(+)이며 드라이버가 지그 y = −y/축척 으로 바꾼다(dsr.py JIG_YDOWN). */
  async function gridView() {
    root.className = 'view manual';
    root.innerHTML = `
      <aside class="card scroll"><div class="form">${MODE_SEG()}
        <div class="field"><span class="lbl">지그 원점 (티칭 · 베이스)</span><div id="gJig" class="muted">불러오는 중…</div></div>
        <div class="field"><span class="lbl">재단 영역</span><div>${S.jig_w} × ${S.jig_h} mm · 격자 10 mm</div></div>
        <div class="field"><span class="lbl">선 지정</span><div class="muted" id="gHint"></div></div><hr>
        <div class="row2"><button class="btn" id="gUndo">${IC('x')}마지막 선 지우기</button><button class="btn pri" id="gAdd">${IC('plus')}예약에 추가</button></div>
      </div></aside>
      <section class="card stage"><div class="head" id="mHead"></div><div class="canvas" id="mCanvas"></div><div class="foot" id="mFoot"></div></section>
      ${SIDE()}`;
    manualSide(); manualList(); gridDraw();
    $('#gUndo').onclick = () => { if (M.gp) M.gp = null; else M.gsegs.pop(); gridDraw(); };
    $('#gAdd').onclick = () => {
      if (!M.gsegs.length) return toast('격자에서 선을 먼저 지정하세요', 'error');
      const k = S.scale, W = S.jig_w * k, H = S.jig_h * k, segs = M.gsegs.map(([a, b]) => [[a[0] * k, a[1] * k], [b[0] * k, b[1] * k]]);
      const piece = { tw: W, th: H, lo: [[0, 0], [W, 0], [W, H], [0, H]], lh: [], segs, bw: W, bh: H, len: Planner.segLen(segs), time: Planner.pieceTime(S, segs), type: 'line', pickable: true };
      M.list.push({ piece, qty: 1, label: `격자 ${segs.length}선 · ${F.n(piece.len / k)}` }); M.gsegs = []; M.gp = null; manualList(); gridDraw(); toast('재단 목록에 예약됨', 'ok');
    };
    const poses = await API.get('/api/poses'); if (tab !== 'manual' || M.mode !== 'grid') return;
    M.jig = poses.jig; const t = M.jig.tcp;
    $('#gJig').innerHTML = `X ${t[0].toFixed(2)} · Y ${t[1].toFixed(2)}` + (M.jig.t ? ` <span class="tag ok">${F.md(M.jig.t)} 저장</span>` : ` <span class="tag warn">기본값 · 개발자 &gt; 티칭에서 저장 필요</span>`);
    gridDraw();
  }
  function gridDraw() {
    const W = S.jig_w, H = S.jig_h, m = 14, fs = 4, k = S.scale, L = [];
    for (let x = 0; x <= W; x += 10) L.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % 50 ? '#273040' : '#3d495c'}" stroke-width="${x % 50 ? .25 : .45}"/>` + (x % 50 ? '' : `<text x="${x}" y="${-3}" font-size="${fs}" fill="#8a95a8" text-anchor="middle">${x}</text>`));
    for (let y = 0; y <= H; y += 10) L.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % 50 ? '#273040' : '#3d495c'}" stroke-width="${y % 50 ? .25 : .45}"/>` + (y % 50 ? '' : `<text x="${-3}" y="${y + 1.4}" font-size="${fs}" fill="#8a95a8" text-anchor="end">${y ? '−' + y : 0}</text>`));
    const segs = M.gsegs.map(([a, b]) => `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#f0463c" stroke-width="1" stroke-linecap="round"/><circle cx="${a[0]}" cy="${a[1]}" r="1.3" fill="#f0463c"/>`).join('');
    $('#mCanvas').innerHTML = `<svg id="gSvg" viewBox="${-m} ${-m} ${W + 2 * m} ${H + 2 * m}" style="cursor:crosshair"><rect width="${W}" height="${H}" fill="#1a2029"/>${L.join('')}
      <circle cx="0" cy="0" r="2" fill="#3fa9f5"/><text x="2.5" y="5.5" font-size="${fs}" fill="#3fa9f5">원점</text>
      <text x="${W}" y="${H + 8}" font-size="${fs}" fill="#8a95a8" text-anchor="end">X+ →   ↓ Y−  (mm, 지그 좌표)</text>
      ${segs}${M.gp ? `<circle cx="${M.gp[0]}" cy="${M.gp[1]}" r="1.8" fill="none" stroke="#f5a524" stroke-width=".7"/>` : ''}<circle id="gCur" r="1.2" fill="#f5a524" opacity="0"/></svg>`;
    const len = M.gsegs.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
    $('#mHead').innerHTML = `<h2>격자 지정</h2><span class="tag">1 cm</span><div class="legend"><span>선 ${M.gsegs.length}개</span><span>절단 ${F.n(len)} mm</span></div>`;
    $('#gHint').textContent = M.gp ? `시작 (${M.gp[0]}, ${M.gp[1] ? -M.gp[1] : 0}) · 끝점을 누르세요` : '격자점을 눌러 시작점을 지정하세요';
    const off = M.gsegs.filter(([a, b]) => a[0] !== b[0] || b[1] >= a[1]).length;   // 칼은 지그 +Y(화면 위쪽) 방향만 검증됨
    const base = p => M.jig ? ` · 베이스 ≈ (${(M.jig.tcp[0] + p[0]).toFixed(1)}, ${(M.jig.tcp[1] - p[1]).toFixed(1)})` : '';
    const foot = (p) => { $('#mFoot').innerHTML = (p ? `<span class="tag">지그 (${p[0]}, ${p[1] ? -p[1] : 0})${base(p)}</span>` : '') + (off ? `<span class="tag warn">Y+ 방향(화면 위쪽) 외 ${off}선 · 칼 회전 미검증</span>` : ''); };
    foot(null);
    const svg = $('#gSvg'), snap = e => { const q = svg.createSVGPoint(); q.x = e.clientX; q.y = e.clientY; const r = q.matrixTransform(svg.getScreenCTM().inverse()); return [Math.max(0, Math.min(W, Math.round(r.x / 10) * 10)), Math.max(0, Math.min(H, Math.round(r.y / 10) * 10))]; };
    svg.onmousemove = e => { const p = snap(e), c = $('#gCur'); c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); c.setAttribute('opacity', 1); foot(p); };
    svg.onclick = e => { const p = snap(e); if (!M.gp) M.gp = p; else if (p[0] !== M.gp[0] || p[1] !== M.gp[1]) { M.gsegs.push([M.gp, p]); M.gp = null; } gridDraw(); };
  }
  function manualDraw() {
    const k = S.scale, { piece: p, err } = manualPiece(), tw = p.tw / k, th = p.th / k, m = Math.max(tw, th) * .2, pt = q => `${(q[0] / k).toFixed(2)} ${(q[1] / k).toFixed(2)}`, path = a => 'M' + a.map(pt).join('L') + 'Z', fs = Math.max(tw, th) * .035;
    $('#mSpec').innerHTML = ['A', 'B'].map(x => { const [w, h] = Planner.specDims(S, x, 'v'), mm = 26 / Math.max(w, h); return `<button class="spec${M.spec === x ? ' on' : ''}" data-v="${x}"><i style="width:${w * mm}px;height:${h * mm}px"></i><div><b>${w / k} × ${h / k} mm</b><span>${w} × ${h} 타일</span></div></button>`; }).join('');
    $$('#mCorner button').forEach(b => b.classList.toggle('on', b.dataset.v === M.corner)); $$('#mHole button').forEach(b => b.classList.toggle('on', !!b.dataset.v === M.hole));
    $('#mCr').style.display = M.corner ? '' : 'none'; $('#mHr').style.display = M.hole ? 'grid' : 'none';
    $('#mHead').innerHTML = `<h2>${M.w} × ${M.h} mm</h2><span class="tag"><i class="sw ${p.type}"></i>${TYPE[p.type]}</span><div class="legend"><span>절단 ${F.n(p.len / k)} mm</span><span>${F.min(p.time)}</span></div>`;
    const [bx0, by0, bx1, by1] = Planner.bbox(p.lo).map(v => v / k);
    $('#mCanvas').innerHTML = `<svg viewBox="${-m} ${-m} ${tw + 2 * m} ${th + 2 * m}"><rect width="${tw}" height="${th}" fill="#1a2029" stroke="#3a4557" stroke-width=".4" stroke-dasharray="1.5 1.2" rx=".5"/><path d="${path(p.lo)}${p.lh.map(path).join('')}" fill="#e9e6df" fill-rule="evenodd"/>
      ${p.segs.map(([a, b]) => `<path d="M${pt(a)}L${pt(b)}" stroke="#f0463c" stroke-width=".7" stroke-linecap="round"/>`).join('')}
      <g class="dim"><line x1="${bx0}" y1="${th + m * .4}" x2="${bx1}" y2="${th + m * .4}"/><text x="${(bx0 + bx1) / 2}" y="${th + m * .4 + fs * 1.4}" font-size="${fs}">${F.n(bx1 - bx0, 1)}</text><line x1="${-m * .4}" y1="${by0}" x2="${-m * .4}" y2="${by1}"/><text transform="translate(${-m * .4 - fs * .6} ${(by0 + by1) / 2}) rotate(-90)" font-size="${fs}">${F.n(by1 - by0, 1)}</text></g></svg>`;
    $('#mFoot').innerHTML = err.map(e => `<span class="tag crit">${e}</span>`).join(''); $('#mAdd').disabled = !!err.length;
  }
  function manualList() {
    const n = M.list.reduce((a, x) => a + x.qty, 0), t = M.list.reduce((a, x) => a + x.piece.time * x.qty, 0), L = M.list.reduce((a, x) => a + x.piece.len * x.qty, 0);
    $('#mCnt').textContent = n || ''; $('#mStart').disabled = !n || busy(API.state);
    $('#mKpi').innerHTML = `<div class="kpi"><span class="lbl">재단 조각</span><b>${n}<small>개</small></b></div><div class="kpi"><span class="lbl">예상 시간</span><b>${n ? F.min(t) : '–'}</b></div>`;
    $('#mList').innerHTML = n ? M.list.map((x, i) => `<div class="mrow">${Draw.piece(x.piece, S)}<div><b>${x.label} mm</b><span>${TYPE[x.piece.type]} · 절단 ${F.n(x.piece.len / S.scale)} mm</span></div><span class="tag">${x.qty}장</span><button class="xbtn" data-rm="${i}">${IC('x')}</button></div>`).join('') : `<div class="empty">${IC('ruler')}</div>`;
  }

  /* ── 기록 ── */
  async function histView() {
    root.className = 'view hist';
    root.innerHTML = `<div class="toolbar"><div class="seg" id="hPer"><button data-v="today">오늘</button><button data-v="week">7일</button><button data-v="all">전체</button></div><div class="seg" id="hRes"><button data-v="">전체</button><button data-v="완료">완료</button><button data-v="중단">중단</button></div><span class="sp"></span>${API.local ? '' : `<a class="btn" href="api/export/jobs.csv" download>${IC('down')}CSV</a>`}</div><div class="card scroll" id="hTable"></div>`;
    $('#hPer').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { H.period = b.dataset.v; histLoad(); } };
    $('#hRes').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { H.result = b.dataset.v; histLoad(); } };
    $('#hTable').onclick = e => { const t = e.target.closest('[data-id]'); if (t) jobDrawer(+t.dataset.id); };
    histLoad();
  }
  async function histLoad() {
    $$('#hPer button').forEach(b => b.classList.toggle('on', b.dataset.v === H.period)); $$('#hRes button').forEach(b => b.classList.toggle('on', b.dataset.v === H.result));
    const q = new URLSearchParams(); if (H.result) q.set('result', H.result); if (H.period === 'today') q.set('from', F.day(0)); if (H.period === 'week') q.set('from', F.day(6));
    const rows = await API.get('/api/jobs?' + q); if (tab !== 'hist') return;
    $('#hTable').innerHTML = rows.length ? `<table class="tb"><thead><tr><th>작업</th><th>시작</th><th>구역</th><th>타일</th><th class="r">조각</th><th class="r">절단 m</th><th class="r">소요</th><th>결과</th></tr></thead><tbody>${rows.map(r => `<tr class="click" data-id="${r.id}"><td class="id">#${r.id}</td><td>${F.md(r.started)}</td><td>${esc(r.title)}</td><td>${specLabel(S, r.spec)}</td><td class="r">${r.done} / ${r.total}</td><td class="r">${F.n(r.len_mm / 1000, 2)}</td><td class="r">${F.clock(r.secs)}</td><td><span class="tag ${r.result === '완료' ? 'ok' : r.result === '중단' ? 'warn' : 'acc'}">${r.result}</span></td></tr>`).join('')}</tbody></table>` : `<div class="empty">${IC('list')}</div>`;
  }
  async function jobDrawer(id) {
    const d = await API.get('/api/jobs/' + id), j = d.job; $('.drawer')?.remove();
    const byPass = {}; d.passes.forEach(p => (byPass[p.pass_no] = byPass[p.pass_no] || []).push(p));
    const series = Object.keys(byPass).map((k, i) => ({ color: PASS_COLORS[i % 6], pts: byPass[k].map((p, n) => [n + 1, p.f_max]) }));
    const el = document.createElement('aside'); el.className = 'drawer';
    el.innerHTML = `<header><h3>${esc(j.title)}</h3><span class="tag acc">#${j.id}</span><span class="tag ${j.result === '완료' ? 'ok' : j.result === '중단' ? 'warn' : 'acc'}">${j.result}</span><span style="flex:1"></span><button class="iconbtn" id="dClose">${IC('x')}</button></header>
      <div class="body scroll"><div class="kpis" style="grid-template-columns:repeat(4,1fr)"><div class="kpi"><span class="lbl">조각</span><b>${j.done}<small>/ ${j.total}</small></b></div><div class="kpi"><span class="lbl">소요</span><b>${F.clock(j.secs)}</b></div><div class="kpi"><span class="lbl">절단</span><b>${F.n(j.len_mm / 1000, 2)}<small>m</small></b></div><div class="kpi"><span class="lbl">조각당</span><b>${j.done ? F.clock(j.secs / j.done) : '–'}</b></div></div>
      ${d.passes.length ? `<div class="card"><header><b>패스별 최대 절삭력</b><span class="sp"></span><div class="legend">${Object.keys(byPass).map((k, i) => `<span><i class="sw" style="background:${PASS_COLORS[i % 6]}"></i>${k}패스</span>`).join('')}</div></header><div style="padding:10px 12px 4px">${lineChart(series, { xt: [...new Set([1, Math.ceil(series[0].pts.length / 2), series[0].pts.length])], xf: v => v + '번째 선' })}</div></div>` : ''}
      <div class="card scroll" style="max-height:340px"><table class="tb"><thead><tr><th>적재</th><th>번호</th><th>유형</th><th class="r">치수 mm</th><th class="r">절단 mm</th><th>상태</th></tr></thead><tbody>${d.pieces.map(p => `<tr><td>${p.stack_order ?? '–'}</td><td class="id">${p.piece_id}</td><td><span class="tag"><i class="sw ${p.type}"></i>${TYPE[p.type]}</span></td><td class="r">${F.n(p.w, 1)} × ${F.n(p.h, 1)}</td><td class="r">${F.n(p.len_mm)}</td><td><span class="tag ${p.status === 'done' ? 'ok' : p.status === 'skip' ? 'warn' : ''}">${{ done: '완료', skip: '미재단', manual: '수거', queued: '대기', run: '진행' }[p.status]}</span></td></tr>`).join('')}</tbody></table></div>
      ${d.events.length ? `<div class="card"><table class="tb"><tbody>${d.events.map(e => `<tr><td class="muted">${F.hm(e.t)}</td><td><span class="tag ${e.level === 'error' ? 'crit' : e.level === 'warn' ? 'warn' : ''}">${e.code}</span></td><td style="white-space:normal">${esc(e.text)}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;
    document.body.append(el); $('#dClose').onclick = () => el.remove();
  }

  const VIEWS = { plan: planView, run: runView, manual: manualView, hist: histView };
  function setTab(t) { tab = t; $('.drawer')?.remove(); Shell.tab(t); VIEWS[t](); }
  return {
    mount() { S = API.state.settings; Shell.mount([['plan', '시공 계획', 'plan'], ['run', '작업', 'run'], ['manual', '수동 재단', 'ruler'], ['hist', '기록', 'list']], tab, setTab, false); root = $('#main'); lastJobId = API.state.job?.id ?? null; if (API.state.job) tab = 'run'; setTab(tab); },
    update(s) {
      S = s.settings; const jid = s.job?.id ?? null;
      if (jid !== lastJobId) { lastJobId = jid; if (tab !== 'run' && !jid && s.last_job) { /* 다른 탭에 있으면 그대로 둔다 */ } if (tab === 'run') runView(); }
      if (tab === 'run') { const key = s.job ? 'job' + s.job.id : s.last_job ? 'last' + s.last_job.id : 'none'; if (key !== R.key) runView(); else runUpdate(s); }
      if (tab === 'plan' && $('#pStart')) { const pl = P.plan; $('#pStart').disabled = !pl || !pl.pieces.length || pl.warn.some(w => w.level === 'block') || busy(s); }
      if (tab === 'manual' && $('#mStart')) $('#mStart').disabled = !M.list.length || busy(s);
    },
    setTab
  };
})();

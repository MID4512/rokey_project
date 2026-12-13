/* 브라우저 내장 시뮬레이션 엔진.
   서버(server/engine.py + drivers/sim.py)와 같은 상태·명령 규약을 따른다.
   서버에 연결되지 않을 때(파일로 열기, 미리보기 링크) api.js가 이 엔진을 쓴다. */
(function (g) {
  const PH = ['probe', 'pick', 'peel_jig', 'cut', 'stack', 'peel_stack'];
  const BASE = 135, L1 = 411, L2 = 368, TOOL = 250, D = Math.PI / 180;
  const now = () => Date.now() / 1000, iso = () => new Date().toISOString();
  const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100, rnd = (a = 1) => (Math.random() - .5) * a;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function fk(j) {
    const p2 = (j[1] + j[2]) * D, p3 = p2 + j[4] * D;
    const r = L1 * Math.sin(j[1] * D) + L2 * Math.sin(p2) + TOOL * Math.sin(p3);
    const z = BASE + L1 * Math.cos(j[1] * D) + L2 * Math.cos(p2) + TOOL * Math.cos(p3);
    return [r1(r * Math.cos(j[0] * D)), r1(r * Math.sin(j[0] * D)), r1(z), r1(j[0]), r1(j[1] + j[2] + j[4]), r1(j[5])];
  }
  function ik(t) {
    const r = Math.hypot(t[0], t[1]), wz = t[2] + TOOL - BASE, d = clamp(Math.hypot(r, wz), 80, L1 + L2 - 1);
    const a = Math.atan2(r, wz), b = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const c = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
    const j2 = (a - b) / D, j3 = 180 - c / D;
    return [r1(Math.atan2(t[1], t[0]) / D), r1(j2), r1(j3), 0, r1(180 - j2 - j3), r1(t[5])];
  }

  function create(schema) {
    const S = {}; schema.forEach(gp => gp.items.forEach(i => S[i.key] = i.default));
    const db = { job: [], piece: [], pass: [], event: [], test: [], seq: 1000, tseq: 0 };
    const mk = (label, x, y, z) => ({ label, tcp: [x, y, z, 0, 180, 0], joints: ik([x, y, z, 0, 180, 0]), t: null });
    const poses = { home: mk('홈', 368, 0, 296), safe: mk('안전 자세', 300, 0, 420), stock: mk('소재 더미', 250, -320, 0), jig: mk('지그 원점', 380, -80, 0), stack: mk('적재 위치', 250, 320, 0), knife: mk('칼 거치대', 520, 200, 80), block: mk('블럭 거치대', 520, 260, 80) };
    const st = {
      mode: 'sim', sim_speed: 1, status: 'idle', pause_reason: null, error: null, servo: true,
      joints: poses.home.joints.slice(), tcp: poses.home.tcp.slice(), force: [0, 0, 0], speed: 0, tool: 'block',
      gripper: { width: 110, force: 20 }, jog_speed: 10, control: { owner: 'service' },
      job: null, operator: null, confirm: null, countdown: null, stock: S.stock_cap, pile: [], last_job: null,
      tools: { blade_mm: 12480, tape_count: 7 },
      calib: { frame_ok: true, frame_t: null, points: [null, null, null], tcp: [0, 0, 128.5, 0, 45, 0], surface_z: [5.1, 5.0, 4.9, 5.2], probe_t: null }
    };
    const subs = new Set();
    let queue = [], last = now(), jog = null, jogUntil = 0, target = null, acc = null;

    const ev = (code, text, level = 'info') => db.event.unshift({ id: db.event.length + 1, t: iso(), job_id: st.job ? st.job.id : null, level, code, text });
    const cur = () => queue[st.job.idx];
    const row = p => db.piece.find(r => r.job_id === st.job.id && r.no === p.no);
    const cutDur = p => S.passes * (p.len / S.scale) / S.cut_speed + p.segs.length * S.turn_s;

    function knifeAt(p, d) {
      let base = 0;
      for (let i = 0; i < p.segs.length; i++) {
        const [a, b] = p.segs[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), span = l * S.passes;
        if (d < span || i === p.segs.length - 1) {
          const pass = Math.min(S.passes - 1, Math.floor(d / l)), k = clamp((d - pass * l) / l, 0, 1);
          return { seg: i, pass: pass + 1, pos: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], ang: Math.atan2(b[1] - a[1], b[0] - a[0]) / D, d0: base + pass * l };
        }
        d -= span; base += span;
      }
      return { seg: 0, pass: 1, pos: [0, 0], ang: 0, d0: 0 };
    }
    function wait(kind) { st.status = 'wait'; st.speed = 0; st.operator = { kind, piece: cur().id, step: 1 }; ev(kind === 'refill' ? 'W201' : kind === 'unload' ? 'W202' : 'I200', { refill: '소재 없음 · 보충 대기', unload: '적재 한도 · 더미 비우기 대기', peel_jig: '작업자 대기 · 소재 떼기', peel_stack: '작업자 대기 · 조각 떼기', collect: '작업자 대기 · 조각 수거' }[kind] + ' · ' + cur().id, kind === 'refill' || kind === 'unload' ? 'warn' : 'info'); }
    function setPhase(i) {
      const j = st.job, p = cur(); j.phase = i; j.t = 0; j.knife = null; acc = null;
      if (i === 0) { if (st.stock <= 0) return wait('refill'); j.dur = S.pick_s * .1; row(p).status = 'run'; row(p).started = iso(); }
      if (i === 1) { st.stock--; st.tools.tape_count++; j.dur = S.pick_s * .45; j.z = r2(st.stock * S.board_t + S.board_t + rnd(.3)); row(p).z_stock = j.z; }
      if (i === 2) return wait('peel_jig');
      if (i === 3) { j.dur = cutDur(p); j.pass = 1; j.seg = 0; j.pk = 0; st.tool = 'knife'; }
      if (i === 4) { st.tool = 'block'; if (!p.pickable) return setPhase(5); if (st.pile.length >= S.stack_limit) return wait('unload'); j.dur = S.pick_s * .45; st.tools.tape_count++; }
      if (i === 5) return wait(p.pickable ? 'peel_stack' : 'collect');
    }
    function recordPass(p, pk) {
      const seg = Math.floor(pk / S.passes), pass = pk % S.passes + 1, [a, b] = p.segs[seg], L = Math.hypot(b[0] - a[0], b[1] - a[1]) / S.scale;
      const m = acc && acc.n ? acc : { max: 8 + pass * 2.2, sum: 6 + pass * 2, n: 1 };
      db.pass.push({ job_id: st.job.id, piece_no: p.no, piece_id: p.id, seg_no: seg + 1, pass_no: pass, len_mm: r1(L), f_max: r2(m.max), f_mean: r2(m.sum / m.n), z0: r2(S.board_t - S.depth_step * (pass - 1) + rnd(.2)), dur_s: r2(L / S.cut_speed), t: iso() });
      st.tools.blade_mm = Math.round(st.tools.blade_mm + L); acc = null;
    }
    function finishPiece() {
      const j = st.job, p = cur(), r = row(p);
      r.status = 'done'; r.ended = iso();
      if (p.pickable) { st.pile.push(p.id); r.stack_order = st.pile.length; } else r.status = 'manual';
      j.done++; j.idx++;
      const jr = db.job.find(x => x.id === j.id); jr.done = j.done; jr.secs = Math.round(j.elapsed);
      if (j.idx >= queue.length) return finish('완료');
      setPhase(0);
    }
    function finish(result) {
      const j = st.job, jr = db.job.find(x => x.id === j.id);
      Object.assign(jr, { ended: iso(), result, done: j.done, secs: Math.round(j.elapsed) });
      db.piece.filter(r => r.job_id === j.id && (r.status === 'queued' || r.status === 'run')).forEach(r => r.status = 'skip');
      ev(result === '완료' ? 'I101' : 'W102', `작업 ${result} · ${j.done}/${queue.length}`, result === '완료' ? 'info' : 'warn');
      st.last_job = { id: j.id, title: j.title, result, total: queue.length, done: j.done, secs: Math.round(j.elapsed), full: j.full, pile: st.pile.slice() };
      st.job = null; queue = []; st.status = 'idle'; st.operator = st.confirm = st.countdown = null; st.speed = 0; st.pause_reason = null; st.tool = 'block';
    }
    function fire(a) {
      if (a === 'resume') { st.status = 'run'; st.pause_reason = null; ev('I121', '재개'); return; }
      const k = st.operator.kind; st.operator = null; st.status = 'run'; st.pause_reason = null;
      if (k === 'refill') { st.stock = S.stock_cap; ev('I203', `소재 보충 확인 · ${st.stock}장`); setPhase(0); }
      else if (k === 'unload') { st.pile = []; setPhase(4); }
      else if (k === 'peel_jig') setPhase(3);
      else finishPiece();
    }
    function pause(reason, code, text, level) { if (st.status === 'run' || st.countdown) { st.countdown = null; st.confirm = null; if (st.status === 'run') { st.status = 'pause'; st.pause_reason = reason; } st.speed = 0; ev(code, text, level || 'info'); } }
    function advance(dt) {
      const j = st.job, p = cur(); j.t += dt;
      if (j.phase === 3) {
        const total = (p.len || 1) * S.passes, d = Math.min(total - .001, j.t / j.dur * total), k = knifeAt(p, d), pk = k.seg * S.passes + k.pass - 1;
        while (j.pk < pk) recordPass(p, j.pk++);
        j.knife = [r1(k.pos[0]), r1(k.pos[1])]; j.pass = k.pass; j.seg = k.seg; j.ang = r1(k.ang);
        const fz = 6 + k.pass * 2.2 + Math.sin(j.t * 3) * .8 + rnd(1.6);
        st.force = [r2(1.8 + rnd(1)), r2(.6 + rnd(.8)), r2(-fz)]; st.speed = S.cut_speed;
        acc = acc || { max: 0, sum: 0, n: 0 }; acc.max = Math.max(acc.max, fz); acc.sum += fz; acc.n++;
        const jg = poses.jig.tcp; target = [jg[0] + k.pos[0] / S.scale, jg[1] + k.pos[1] / S.scale, S.board_t - Math.min(S.board_t, S.depth_step * k.pass), 0, 180, k.ang];
      } else {
        const f = clamp(j.t / j.dur, 0, 1), s = poses.stock.tcp, jg = poses.jig.tcp, sk = poses.stack.tcp, up = 90 * Math.sin(Math.PI * f), mix = (a, b, z0, z1) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, z0 + (z1 - z0) * f + up, 0, 180, 0];
        st.speed = 120; st.force = [r2(rnd(.4)), r2(rnd(.4)), r2(j.phase === 0 ? -S.probe_force * f : rnd(.6))];
        target = j.phase === 0 ? [s[0], s[1], st.stock * S.board_t + 60 * (1 - f), 0, 180, 0] : j.phase === 1 ? mix(s, jg, st.stock * S.board_t, S.board_t + 30) : mix(jg, sk, S.board_t + 30, st.pile.length * S.board_t + 30);
      }
      if (j.t >= j.dur) { if (j.phase === 3) { while (j.pk < p.segs.length * S.passes) recordPass(p, j.pk++); } setPhase(j.phase + 1); }
    }
    function tick() {
      const t = now(), dt = Math.min(1, t - last), sdt = dt * st.sim_speed; last = t;
      if (st.countdown && t >= st.countdown.until) { const a = st.countdown.action; st.countdown = null; fire(a); }
      if (st.job && (st.status === 'run' || st.status === 'wait')) st.job.elapsed += st.status === 'run' ? sdt : dt;
      if (st.status === 'run' && st.job) advance(sdt);
      else if (st.status === 'wait' || st.status === 'pause') { if (st.status === 'wait') target = poses.safe.tcp; st.force = [r2(rnd(.3)), r2(rnd(.3)), r2(rnd(.4))]; st.speed = 0; }
      if (jog && t < jogUntil && st.status === 'jog') {
        const v = st.jog_speed / 100 * (jog.mode === 'joint' ? 40 : 200) * dt * jog.dir;
        if (jog.mode === 'joint') { st.joints[jog.axis] = r1(st.joints[jog.axis] + v); st.tcp = fk(st.joints); }
        else { st.tcp[jog.axis] = r1(st.tcp[jog.axis] + (jog.axis > 2 ? v / 5 : v)); st.tcp[2] = Math.max(0, st.tcp[2]); st.joints = ik(st.tcp); }
        st.speed = Math.abs(v / dt); target = null;
      } else if (st.status === 'jog') { st.status = 'idle'; jog = null; st.speed = 0; }
      if (target && st.status !== 'estop' && st.status !== 'pause') {
        const k = Math.min(1, dt * 5 * Math.max(1, st.sim_speed / 2)); st.tcp = st.tcp.map((v, i) => r1(v + (target[i] - v) * k)); st.joints = ik(st.tcp);
        if (!st.job && Math.hypot(target[0] - st.tcp[0], target[1] - st.tcp[1], target[2] - st.tcp[2]) < .5) target = null;
      }
      const s = snapshot(); subs.forEach(f => f(s));
    }
    function snapshot() {
      const j = st.job;
      return JSON.parse(JSON.stringify(Object.assign({}, st, {
        settings: S, connected: true, clients: { service: 1, dev: 0 },
        job: j && Object.assign({}, j, { piece: cur(), total: queue.length, phase_p: j.dur ? clamp(j.t / j.dur, 0, 1) : 0, remaining: Math.max(0, queue.slice(j.idx).reduce((s, p) => s + p.time, 0) - (j.phase === 3 ? j.t : 0)), pieces: queue.map((p, i) => ({ id: p.id, no: p.no, type: p.type, st: i < j.idx ? (p.pickable ? 'done' : 'manual') : i === j.idx ? 'run' : 'queued' })) }),
        countdown: st.countdown && { action: st.countdown.action, left: Math.max(0, st.countdown.until - now()), total: S.resume_delay }
      })));
    }
    const own = role => role === st.control.owner;
    const DENY = { error: '제어권이 없습니다' };

    function cmd(c, role) {
      switch (c.cmd) {
        case 'estop': if (st.status !== 'estop') { st.prev = st.status; st.status = 'estop'; st.countdown = st.confirm = null; jog = null; target = null; st.speed = 0; st.servo = false; ev('E900', '비상정지', 'error'); } break;
        case 'reset': if (st.status === 'estop') {
          st.servo = true; st.status = st.job ? (st.operator ? 'wait' : 'pause') : 'idle'; st.pause_reason = st.job && !st.operator ? 'estop' : null;
          if (st.job && st.job.phase === 3 && !st.operator) { const p = cur(), total = p.len * S.passes, k = knifeAt(p, st.job.t / st.job.dur * total); st.job.t = k.d0 / total * st.job.dur; acc = null; }
          ev('I901', '비상정지 해제');
        } break;
        case 'pause': pause('user', 'I120', '일시정지'); break;
        case 'heartbeat_lost': pause('heartbeat', 'W140', '통신 끊김 · 자동 일시정지', 'warn'); break;
        case 'resume': if (!own(role)) return DENY; if (st.status === 'pause' && st.job) st.confirm = { action: 'resume' }; break;
        case 'operator_done': if (!own(role)) return DENY; if (st.status === 'wait' && st.operator) { st.operator.step = 2; st.confirm = { action: 'operator', kind: st.operator.kind }; } break;
        case 'confirm': if (!own(role)) return DENY; if (st.confirm && st.status !== 'estop') { st.countdown = { action: st.confirm.action, until: now() + S.resume_delay }; st.confirm = null; } break;
        case 'cancel': st.confirm = null; st.countdown = null; if (st.operator) st.operator.step = 1; break;
        case 'abort': if (!own(role)) return DENY; if (st.job && st.status !== 'run') { if (st.status === 'estop') return { error: '비상정지를 먼저 해제하세요' }; finish('중단'); } break;
        case 'dismiss': st.last_job = null; break;
        case 'take_control': if (role !== 'dev') return DENY; pause('dev', 'W130', '개발자 제어권 인수 · 일시정지', 'warn'); st.control = { owner: 'dev' }; ev('I131', '제어권 · 개발자'); break;
        case 'release_control': if (role !== 'dev') return DENY; if (st.status === 'jog') return { error: '로봇이 움직이는 중입니다' }; st.control = { owner: 'service' }; ev('I132', '제어권 · 서비스'); break;
        case 'jog': if (role !== 'dev' || !own(role)) return DENY; if (st.status === 'idle' || st.status === 'jog') { st.status = 'jog'; jog = c; jogUntil = now() + .3; } break;
        case 'jog_step': if (role !== 'dev' || !own(role)) return DENY; if (st.status === 'idle') { if (c.mode === 'joint') { st.joints[c.axis] = r1(st.joints[c.axis] + c.dir * c.step); st.tcp = fk(st.joints); } else { st.tcp[c.axis] = r1(st.tcp[c.axis] + c.dir * c.step); st.joints = ik(st.tcp); } target = null; } break;
        case 'jog_stop': jog = null; break;
        case 'jog_speed': st.jog_speed = clamp(c.v, 1, S.jog_speed_max); break;
        case 'gripper': if (role !== 'dev' || !own(role)) return DENY; st.gripper = { width: c.width, force: c.force }; ev('I300', `RG2 · ${c.width}mm · ${c.force}N`); break;
        case 'move_pose': if (role !== 'dev' || !own(role)) return DENY; if (st.status === 'idle' && poses[c.name]) { target = poses[c.name].tcp.slice(); if (c.name === 'stock' || c.name === 'jig' || c.name === 'stack') target[2] += 60; ev('I301', `이동 · ${poses[c.name].label}`); } break;
        case 'sim_speed': st.sim_speed = clamp(c.v, 1, 60); break;
        default: return { error: '알 수 없는 명령' };
      }
      tick(); return { ok: true };
    }
    function startJob(b, role) {
      if (!own(role)) return DENY;
      if (st.job) return { error: '진행 중인 작업이 있습니다' };
      if (st.status !== 'idle') return { error: st.status === 'estop' ? '비상정지 상태입니다' : '로봇이 대기 상태가 아닙니다' };
      if (!b.pieces || !b.pieces.length) return { error: '재단할 조각이 없습니다' };
      const id = ++db.seq; queue = b.pieces.map((p, i) => Object.assign({}, p, { no: i + 1 }));
      db.job.unshift({ id, started: iso(), ended: null, kind: b.kind, room_id: b.room_id, title: b.title, spec: b.spec, total: queue.length, done: 0, full: b.full || 0, result: '진행', secs: 0, len_mm: Math.round(queue.reduce((s, p) => s + p.len, 0) / S.scale), plan: b.plan || null });
      queue.forEach(p => db.piece.push({ job_id: id, no: p.no, piece_id: p.id, type: p.type, w: r1(p.bw / S.scale), h: r1(p.bh / S.scale), len_mm: r1(p.len / S.scale), segs: p.segs.length, status: 'queued', stack_order: null, z_stock: null, started: null, ended: null }));
      st.pile = []; st.last_job = null;
      st.job = { id, title: b.title, kind: b.kind, room_id: b.room_id, spec: b.spec, plan: b.plan || null, full: b.full || 0, idx: 0, done: 0, phase: 0, t: 0, dur: 1, elapsed: 0, pass: 0, seg: 0, knife: null, z: null };
      st.status = 'run'; ev('I100', `작업 시작 · ${b.title}`); setPhase(0); tick();
      return { id };
    }
    function request(method, path, body, role) {
      const [p, qs] = path.split('?'), q = Object.fromEntries(new URLSearchParams(qs || '')); let m; body = body || {};
      if (p === '/api/state') return snapshot();
      if (p === '/api/cmd') return cmd(body, role);
      if (p === '/api/settings') { if (method === 'PUT') { Object.assign(S, body); ev('I400', '파라미터 저장'); } return S; }
      if (p === '/api/auth') return body.pin === String(S.dev_pin) ? { token: 'local' } : { error: 'PIN이 올바르지 않습니다' };
      if (p === '/api/jobs' && method === 'POST') return startJob(body, role);
      if (p === '/api/jobs') return db.job.filter(r => (!q.result || r.result === q.result) && (!q.kind || r.kind === q.kind) && (!q.from || r.started.slice(0, 10) >= q.from) && (!q.to || r.started.slice(0, 10) <= q.to));
      if ((m = p.match(/^\/api\/jobs\/(\d+)$/))) { const id = +m[1]; return { job: db.job.find(r => r.id === id), pieces: db.piece.filter(r => r.job_id === id), passes: db.pass.filter(r => r.job_id === id), events: db.event.filter(r => r.job_id === id) }; }
      if (p === '/api/passes') return db.pass.slice(-(+q.limit || 600));
      if (p === '/api/events') return db.event.slice(0, +q.limit || 200);
      if (p === '/api/poses') { if (method === 'POST' && poses[body.name]) { Object.assign(poses[body.name], { tcp: st.tcp.slice(), joints: st.joints.slice(), t: iso() }); ev('I310', `자세 저장 · ${poses[body.name].label}`); } return poses; }
      if (p === '/api/calib/point') { st.calib.points[body.i] = st.tcp.slice(0, 3); return st.calib; }
      if (p === '/api/calib/frame') { if (st.calib.points.some(x => !x)) return { error: '3점을 모두 저장하세요' }; st.calib.frame_ok = true; st.calib.frame_t = iso(); ev('I330', '지그 사용자 좌표계 갱신'); return st.calib; }
      if (p === '/api/calib/probe') { st.calib.surface_z = [0, 0, 0, 0].map(() => r2(S.board_t + rnd(.4))); st.calib.probe_t = iso(); ev('I331', '표면 z 프로빙'); return st.calib; }
      if (p === '/api/tools/reset') { st.tools[body.tool] = 0; ev('I320', `${body.tool === 'blade_mm' ? '칼날' : '테이프'} 교체 · 카운트 초기화`); return st.tools; }
      if (p === '/api/test_cuts' && method === 'POST') {
        const series = []; for (let k = 1; k <= body.passes; k++) { const n = Math.max(12, Math.round(body.length / body.speed * 8)); for (let i = 0; i < n; i++) series.push([k, r2(i / 8), r2(4.5 + k * 2.1 * body.depth_step / 2 + body.speed * .12 + Math.sin(i / 4) * .7 + rnd(1.2) + (i < 3 ? (3 - i) * 1.4 : 0))]); }
        const t = { id: ++db.tseq, t: iso(), params: body, series, quality: null, note: '' }; db.test.unshift(t); ev('I340', `시험 절단 · ${body.passes}패스 · ${body.speed}mm/s`); st.tools.blade_mm += body.length * body.passes; return t;
      }
      if (p === '/api/test_cuts') return db.test.map(t => Object.assign({}, t, { series: undefined }));
      if ((m = p.match(/^\/api\/test_cuts\/(\d+)$/))) { const t = db.test.find(x => x.id === +m[1]); if (method === 'PUT') Object.assign(t, body); return t; }
      return { error: 'not found' };
    }
    function seed(rooms, Planner) {
      const day = k => { const d = new Date(); d.setDate(d.getDate() - k); return d; };
      const at = (d, h, m) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x; };
      [[0, 9, 12, 'ba1', 'A', '완료'], [0, 10, 31, 'en1', 'A', '완료'], [1, 14, 5, 'or1', 'B', '완료'], [1, 16, 20, 'kt1', 'A', '중단'], [2, 11, 2, 'ba2', 'A', '완료']].forEach(([dd, h, mi, rid, spec, result]) => {
        const room = rooms.find(r => r.id === rid), plan = Planner.compute(room, { spec, ori: 'v', pattern: 'grid', origin: 'corner' }, S), id = ++db.seq;
        const n = plan.pieces.length, done = result === '완료' ? n : Math.floor(n * .4), t0 = at(day(dd), h, mi); let secs = 0;
        plan.pieces.forEach((p, i) => {
          const ok = i < done; if (ok) secs += p.time;
          db.piece.push({ job_id: id, no: i + 1, piece_id: p.id, type: p.type, w: r1(p.bw / S.scale), h: r1(p.bh / S.scale), len_mm: r1(p.len / S.scale), segs: p.segs.length, status: ok ? 'done' : 'skip', stack_order: ok ? i + 1 : null, z_stock: ok ? r2((20 - i % 20) * 5 + rnd(.3)) : null });
          if (ok) p.segs.forEach(([a, b], si) => { for (let k = 1; k <= S.passes; k++) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) / S.scale; db.pass.push({ job_id: id, piece_no: i + 1, piece_id: p.id, seg_no: si + 1, pass_no: k, len_mm: r1(L), f_max: r2(8 + k * 2.2 + rnd(3)), f_mean: r2(6 + k * 2 + rnd(1.5)), z0: r2(S.board_t - S.depth_step * (k - 1) + rnd(.2)), dur_s: r2(L / S.cut_speed), t: t0.toISOString() }); } });
        });
        db.job.push({ id, started: t0.toISOString(), ended: new Date(+t0 + secs * 1000).toISOString(), kind: 'room', room_id: rid, title: room.name, spec, total: n, done, full: plan.full, result, secs: Math.round(secs), len_mm: Math.round(plan.len / S.scale), plan: { room_id: rid, opts: plan.opts } });
        db.event.push({ id: 0, t: t0.toISOString(), job_id: id, level: 'info', code: 'I100', text: `작업 시작 · ${room.name}` });
        if (result === '중단') db.event.push({ id: 0, t: new Date(+t0 + secs * 1000).toISOString(), job_id: id, level: 'error', code: 'E900', text: '비상정지' });
      });
      db.job.sort((a, b) => b.started.localeCompare(a.started)); db.event.sort((a, b) => b.t.localeCompare(a.t));
    }
    setInterval(tick, 100);
    return { request, seed, subscribe: f => { subs.add(f); f(snapshot()); return () => subs.delete(f); } };
  }
  g.LocalEngine = { create, fk, ik, PH };
})(typeof window !== 'undefined' ? window : globalThis);

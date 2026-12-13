"""TileCut 웹 서버 (FastAPI).

  /        서비스 화면        /dev   개발자 화면(PIN)
  /api/*   REST              /ws    상태 스트림(10Hz) + 하트비트

환경 변수
  TILECUT_ROBOT = sim(기본) | dsr      TILECUT_DB = data/tilecut.db
"""
import asyncio
import csv
import io
import json
import os
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .db import DB, now_iso
from .engine import Engine

ROOT = Path(__file__).resolve().parent.parent                       # safe_arm/ui (2026-12-14 폴더 정리)
WEB = Path(os.environ.get("TILECUT_WEB", ROOT / "screen"))           # 화면 = safe_arm/ui/screen
db = DB(Path(os.environ.get("TILECUT_DB", ROOT / "data" / "tilecut.db")))

if os.environ.get("TILECUT_ROBOT", "sim") == "dsr":
    from ..robot_link.dsr import DsrDriver
    driver = DsrDriver()
else:
    from ..robot_link.sim import SimDriver
    driver = SimDriver()

eng = Engine(db, driver, WEB / "assets" / "settings.schema.json")
tokens: set[str] = set()
sockets: dict[WebSocket, str] = {}


async def loop():
    while True:
        try:
            eng.tick()
            if sockets:
                msg = json.dumps(eng.snapshot(), ensure_ascii=False)
                for ws in list(sockets):
                    try:
                        await ws.send_text(msg)
                    except Exception:
                        sockets.pop(ws, None)
        except Exception as e:                      # 엔진 오류가 서버를 멈추지 않게 한다
            db.event("E999", f"엔진 오류 · {e}", "error")
        await asyncio.sleep(0.1)


@asynccontextmanager
async def lifespan(app):
    task = asyncio.create_task(loop())
    yield
    task.cancel()
    if hasattr(driver, "shutdown"):
        driver.shutdown()


app = FastAPI(title="TileCut", lifespan=lifespan)


def role_of(req: Request) -> str:
    """개발자 권한은 PIN으로 받은 토큰이 있어야 한다."""
    return "dev" if req.headers.get("x-role") == "dev" and req.headers.get("x-token") in tokens else "service"


@app.get("/api/ping")
def ping():
    return {"app": "tilecut", "mode": driver.mode}


@app.get("/api/state")
def state():
    return eng.snapshot()


@app.post("/api/cmd")
async def cmd(req: Request):
    return eng.cmd(await req.json(), role_of(req))


@app.post("/api/auth")
async def auth(req: Request):
    if str((await req.json()).get("pin")) != str(eng.S["dev_pin"]):
        return {"error": "PIN이 올바르지 않습니다"}
    t = secrets.token_hex(16); tokens.add(t)
    return {"token": t}


@app.get("/api/settings")
def settings_get():
    return eng.S


@app.put("/api/settings")
async def settings_put(req: Request):
    if role_of(req) != "dev":
        return {"error": "개발자 권한이 필요합니다"}
    if eng.job:
        return {"error": "작업 중에는 바꿀 수 없습니다"}
    body = await req.json()
    eng.S.update({k: v for k, v in body.items() if k in eng.S}); eng.save("settings"); eng.ev("I400", "파라미터 저장")
    return eng.S


@app.post("/api/jobs")
async def job_start(req: Request):
    return eng.start_job(await req.json(), role_of(req))


def _job(r):
    r["plan"] = json.loads(r["plan"]) if r.get("plan") else None
    return r


@app.get("/api/jobs/{jid}")
def job_detail(jid: int):
    j = db.one("SELECT * FROM job WHERE id=?", jid)
    if not j:
        return JSONResponse({"error": "없는 작업입니다"}, 404)
    return {"job": _job(j), "pieces": db.q("SELECT * FROM piece WHERE job_id=? ORDER BY no", jid),
            "passes": db.q("SELECT * FROM cut_pass WHERE job_id=? ORDER BY id", jid),
            "events": db.q("SELECT * FROM event WHERE job_id=? ORDER BY id DESC", jid)}


def _jobs(result, kind, frm, to):
    sql, a = "SELECT * FROM job WHERE 1=1", []
    for cond, v in (("result=?", result), ("kind=?", kind), ("substr(started,1,10)>=?", frm), ("substr(started,1,10)<=?", to)):
        if v:
            sql += " AND " + cond; a.append(v)
    return [_job(r) for r in db.q(sql + " ORDER BY started DESC LIMIT 500", *a)]


@app.get("/api/jobs")
def jobs_list(req: Request):
    q = req.query_params
    return _jobs(q.get("result", ""), q.get("kind", ""), q.get("from", ""), q.get("to", ""))


@app.get("/api/passes")
def passes(limit: int = 600):
    return db.q("SELECT * FROM (SELECT * FROM cut_pass ORDER BY id DESC LIMIT ?) ORDER BY id", limit)


@app.get("/api/events")
def events(limit: int = 200):
    return db.q("SELECT * FROM event ORDER BY id DESC LIMIT ?", limit)


@app.get("/api/poses")
def poses_get():
    return eng.poses


@app.post("/api/poses")
async def poses_save(req: Request):
    if role_of(req) != "dev" or eng.owner != "dev":
        return {"error": "제어권이 없습니다"}
    name = (await req.json()).get("name")
    if name not in eng.poses:
        return {"error": "없는 자세입니다"}
    d = driver.state()
    eng.poses[name].update(tcp=list(d["tcp"]), joints=list(d["joints"]), t=now_iso()); eng.save("poses")
    eng.ev("I310", f"자세 저장 · {eng.poses[name]['label']}")
    return eng.poses


@app.post("/api/calib/point")
async def calib_point(req: Request):
    if role_of(req) != "dev":
        return {"error": "개발자 권한이 필요합니다"}
    eng.calib["points"][int((await req.json())["i"])] = list(driver.state()["tcp"][:3]); eng.save("calib")
    return eng.calib


@app.post("/api/calib/frame")
async def calib_frame(req: Request):
    if role_of(req) != "dev":
        return {"error": "개발자 권한이 필요합니다"}
    if not all(eng.calib["points"]):
        return {"error": "3점을 모두 저장하세요"}
    if hasattr(driver, "set_user_frame"):
        driver.set_user_frame(eng.calib["points"])
    eng.calib.update(frame_ok=True, frame_t=now_iso()); eng.save("calib"); eng.ev("I330", "지그 사용자 좌표계 갱신")
    return eng.calib


@app.post("/api/calib/probe")
async def calib_probe(req: Request):
    if role_of(req) != "dev" or eng.owner != "dev" or eng.status != "idle":
        return {"error": "제어권을 가진 대기 상태에서만 실행할 수 있습니다"}
    z = await asyncio.to_thread(driver.probe_surface, eng.S, eng.poses)
    eng.calib.update(surface_z=z, probe_t=now_iso()); eng.save("calib"); eng.ev("I331", "표면 z 프로빙")
    return eng.calib


@app.post("/api/tools/reset")
async def tools_reset(req: Request):
    if role_of(req) != "dev":
        return {"error": "개발자 권한이 필요합니다"}
    tool = (await req.json()).get("tool")
    if tool not in eng.tools:
        return {"error": "없는 항목입니다"}
    eng.tools[tool] = 0; eng.save("tools"); eng.ev("I320", f"{'칼날' if tool == 'blade_mm' else '테이프'} 교체 · 카운트 초기화")
    return eng.tools


def _test(r):
    r["params"] = json.loads(r["params"]); r["series"] = json.loads(r["series"]) if r.get("series") else None
    return r


@app.get("/api/test_cuts")
def test_list():
    return [_test(r) for r in db.q("SELECT id,t,params,quality,note FROM test_cut ORDER BY id DESC LIMIT 100")]


@app.post("/api/test_cuts")
async def test_run(req: Request):
    if role_of(req) != "dev" or eng.owner != "dev" or eng.status != "idle":
        return {"error": "제어권을 가진 대기 상태에서만 실행할 수 있습니다"}
    p = await req.json()
    series = await asyncio.to_thread(driver.test_cut, p, eng.S, eng.poses)
    tid = db.insert("test_cut", {"t": now_iso(), "params": json.dumps(p), "series": json.dumps(series), "quality": None, "note": ""})
    eng.tools["blade_mm"] = round(eng.tools["blade_mm"] + p["length"] * p["passes"]); eng.save("tools")
    eng.ev("I340", f"시험 절단 · {p['passes']}패스 · {p['speed']}mm/s")
    return _test(db.one("SELECT * FROM test_cut WHERE id=?", tid))


@app.get("/api/test_cuts/{tid}")
def test_get(tid: int):
    return _test(db.one("SELECT * FROM test_cut WHERE id=?", tid))


@app.put("/api/test_cuts/{tid}")
async def test_put(tid: int, req: Request):
    b = await req.json()
    db.x("UPDATE test_cut SET quality=?, note=? WHERE id=?", b.get("quality"), b.get("note", ""), tid)
    return _test(db.one("SELECT * FROM test_cut WHERE id=?", tid))


@app.get("/api/export/{name}.csv")
def export(name: str):
    table = {"jobs": "job", "pieces": "piece", "passes": "cut_pass", "events": "event"}.get(name)
    if not table:
        return JSONResponse({"error": "없는 표입니다"}, 404)
    rows = db.q(f"SELECT * FROM {table}")
    buf = io.StringIO()
    if rows:
        w = csv.DictWriter(buf, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
    return Response("﻿" + buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}.csv"'})


@app.websocket("/ws")
async def ws(sock: WebSocket):
    await sock.accept()
    role = "dev" if sock.query_params.get("role") == "dev" else "service"
    sockets[sock] = role; eng.clients[role] += 1; eng.hb[role] = time.time()
    try:
        while True:
            await sock.receive_text()                # 'hb' 하트비트
            eng.hb[role] = time.time()
    except WebSocketDisconnect:
        pass
    finally:
        if sockets.pop(sock, None):
            eng.clients[role] -= 1


@app.get("/")
@app.get("/dev")
def page():
    return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-store"})


app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="assets")

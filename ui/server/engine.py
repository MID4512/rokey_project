"""작업 엔진: 조각 대기열, 단계 진행, 작업자 단계, 2단계 확인, 제어권, 하트비트, DB 기록.

로봇 동작은 Driver(drivers/base.py)에 맡기고, 엔진은 '무엇을 언제 할지'만 정한다.
브라우저 내장 엔진(web/assets/engine.js)과 상태·명령 규약이 같다.
"""
import json
import time
from pathlib import Path

from .db import DB, now_iso

PH = ["probe", "pick", "peel_jig", "cut", "stack", "peel_stack"]
WAIT_TEXT = {"refill": "소재 없음 · 보충 대기", "unload": "적재 한도 · 더미 비우기 대기", "peel_jig": "작업자 대기 · 소재 떼기",
             "peel_stack": "작업자 대기 · 조각 떼기", "collect": "작업자 대기 · 조각 수거"}
DENY = {"error": "제어권이 없습니다"}
r1 = lambda v: round(v, 1)
r2 = lambda v: round(v, 2)


def default_poses():
    mk = lambda label, x, y, z: {"label": label, "tcp": [x, y, z, 0, 180, 0], "joints": None, "t": None}
    return {"home": mk("홈", 368, 0, 296), "safe": mk("안전 자세", 300, 0, 420), "stock": mk("소재 더미", 250, -320, 0),
            "jig": mk("지그 원점", 380, -80, 0), "stack": mk("적재 위치", 250, 320, 0), "knife": mk("칼 거치대", 520, 200, 80),
            "block": mk("블럭 거치대", 520, 260, 80)}


class Engine:
    def __init__(self, db: DB, driver, schema_path: Path):
        self.db, self.drv = db, driver
        self.schema = json.loads(schema_path.read_text(encoding="utf-8"))
        self.S = {i["key"]: i["default"] for g in self.schema for i in g["items"]}
        self.S.update(db.get("settings", {}))
        self.poses = default_poses(); self.poses.update(db.get("poses", {}))
        self.tools = db.get("tools", {"blade_mm": 0, "tape_count": 0})
        self.calib = db.get("calib", {"frame_ok": True, "frame_t": None, "points": [None, None, None], "tcp": [0, 0, 128.5, 0, 45, 0],
                                      "surface_z": [self.S["board_t"]] * 4, "probe_t": None})
        self.stock = db.get("stock", self.S["stock_cap"])
        self.pile = db.get("pile", [])
        self.status, self.pause_reason, self.error = "idle", None, None
        self.owner = "service"
        self.job = self.operator = self.confirm = self.countdown = self.last_job = None
        self.queue = []
        self.jog_speed = 10
        self.hb = {"service": 0.0, "dev": 0.0}
        self.clients = {"service": 0, "dev": 0}
        self._last = time.time()

    # ── 도우미 ──
    def ev(self, code, text, level="info"):
        self.db.event(code, text, level, self.job["id"] if self.job else None)

    def cur(self):
        return self.queue[self.job["idx"]]

    def ctx(self):
        return {"piece": self.cur(), "S": self.S, "poses": self.poses, "stock": self.stock, "pile": len(self.pile)}

    def own(self, role):
        return role == self.owner

    def save(self, *keys):
        for k in keys:
            self.db.put(k, getattr(self, {"settings": "S"}.get(k, k)))

    def piece_set(self, p, **kw):
        sets = ",".join(f"{k}=?" for k in kw)
        self.db.x(f"UPDATE piece SET {sets} WHERE job_id=? AND no=?", *kw.values(), self.job["id"], p["no"])

    # ── 단계 진행 ──
    def wait(self, kind):
        self.status = "wait"
        self.operator = {"kind": kind, "piece": self.cur()["id"], "step": 1}
        self.drv.retreat(self.poses)
        self.ev("W201" if kind == "refill" else "W202" if kind == "unload" else "I200", f"{WAIT_TEXT[kind]} · {self.cur()['id']}",
                "warn" if kind in ("refill", "unload") else "info")

    def set_phase(self, i):
        j, p = self.job, self.cur()
        j.update(phase=i, knife=None, phase_p=0)
        if i == 0:
            if self.stock <= 0:
                return self.wait("refill")
            self.piece_set(p, status="run", started=now_iso())
        if i == 1:
            self.stock -= 1; self.tools["tape_count"] += 1; self.save("stock", "tools")
        if i == 2:
            return self.wait("peel_jig")
        if i == 3:
            j.update(**{"pass": 1, "seg": 0})
        if i == 4:
            if not p["pickable"]:
                return self.set_phase(5)
            if len(self.pile) >= self.S["stack_limit"]:
                return self.wait("unload")
            self.tools["tape_count"] += 1; self.save("tools")
        if i == 5:
            return self.wait("peel_stack" if p["pickable"] else "collect")
        self.drv.begin(PH[i], self.ctx())

    def finish_piece(self):
        j, p = self.job, self.cur()
        if p["pickable"]:
            self.pile.append(p["id"]); self.piece_set(p, status="done", ended=now_iso(), stack_order=len(self.pile))
        else:
            self.piece_set(p, status="manual", ended=now_iso())
        j["done"] += 1; j["idx"] += 1
        self.db.x("UPDATE job SET done=?, secs=? WHERE id=?", j["done"], round(j["elapsed"]), j["id"])
        self.save("pile")
        if j["idx"] >= len(self.queue):
            return self.finish("완료")
        self.set_phase(0)

    def finish(self, result):
        j = self.job
        self.db.x("UPDATE job SET ended=?, result=?, done=?, secs=? WHERE id=?", now_iso(), result, j["done"], round(j["elapsed"]), j["id"])
        self.db.x("UPDATE piece SET status='skip' WHERE job_id=? AND status IN ('queued','run')", j["id"])
        self.ev("I101" if result == "완료" else "W102", f"작업 {result} · {j['done']}/{len(self.queue)}", "info" if result == "완료" else "warn")
        self.last_job = {"id": j["id"], "title": j["title"], "result": result, "total": len(self.queue), "done": j["done"],
                         "secs": round(j["elapsed"]), "full": j["full"], "pile": list(self.pile)}
        self.drv.cancel()
        self.job, self.queue, self.status = None, [], "idle"
        self.operator = self.confirm = self.countdown = self.pause_reason = None

    def fire(self, action):
        self.pause_reason = None
        if action == "resume":
            self.status = "run"; self.drv.resume(); self.ev("I121", "재개"); return
        k, self.operator, self.status = self.operator["kind"], None, "run"
        if k == "refill":
            self.stock = self.S["stock_cap"]; self.save("stock"); self.ev("I203", f"소재 보충 확인 · {self.stock}장"); self.set_phase(0)
        elif k == "unload":
            self.pile = []; self.save("pile"); self.set_phase(4)
        elif k == "peel_jig":
            self.set_phase(3)
        else:
            self.finish_piece()

    def pause(self, reason, code, text, level="info"):
        if self.status == "run" or self.countdown:
            self.countdown = self.confirm = None
            if self.operator:
                self.operator["step"] = 1
            if self.status == "run":
                self.status, self.pause_reason = "pause", reason
                self.drv.pause()
            self.ev(code, text, level)

    def tick(self):
        now = time.time(); dt = min(1.0, now - self._last); self._last = now
        if self.countdown and now >= self.countdown["until"]:
            a, self.countdown = self.countdown["action"], None
            self.fire(a)
        j = self.job
        # 하트비트: 제어권을 가진 화면의 신호가 끊기면 자동 일시정지
        if j and (self.status == "run" or self.countdown) and now - self.hb[self.owner] > self.S["heartbeat_s"]:
            self.pause("heartbeat", "W140", "통신 끊김 · 자동 일시정지", "warn")
        self.drv.tick(dt)
        if j and self.status in ("run", "wait"):
            j["elapsed"] += dt * (getattr(self.drv, "speed_x", 1) if self.status == "run" else 1)
        if j and self.status == "run":
            r = self.drv.poll()
            if r.get("fault"):
                self.status, self.pause_reason, self.error = "pause", "fault", r["fault"]
                self.drv.pause(); self.ev("E500", r["fault"], "error"); return
            j["phase_p"] = r["p"]; j["left"] = r.get("left", 0)
            p = self.cur()
            if j["phase"] == 3:
                j.update(knife=r.get("knife"), seg=r.get("seg", 0), ang=r.get("ang", 0)); j["pass"] = r.get("pass", 1)
                for row in r["passes"]:
                    self.db.insert("cut_pass", dict(row, job_id=j["id"], piece_no=p["no"], piece_id=p["id"], t=now_iso()))
                    self.tools["blade_mm"] = round(self.tools["blade_mm"] + row["len_mm"])
                if r["passes"]:
                    self.save("tools")
            if r["done"]:
                if j["phase"] == 0 and r.get("z") is not None:
                    j["z"] = r["z"]; self.piece_set(p, z_stock=r["z"])
                    if getattr(self.drv, "mode", "sim") == "real":       # 실제 로봇: 눌러서 잰 높이로 남은 장수 판정
                        self.stock = max(0, round(r["z"] / self.S["board_t"])); self.save("stock")
                        if self.stock <= 0:
                            return self.wait("refill")
                self.set_phase(j["phase"] + 1)
        if self.status == "jog" and self.drv.idle():
            self.status = "idle"

    # ── 상태 스냅숏 (WebSocket으로 내보냄) ──
    def snapshot(self):
        d, j, now = self.drv.state(), self.job, time.time()
        s = {"mode": self.drv.mode, "sim_speed": getattr(self.drv, "speed_x", 1), "status": self.status, "pause_reason": self.pause_reason,
             "error": self.error, "servo": d["servo"], "joints": d["joints"], "tcp": d["tcp"], "force": d["force"], "speed": d["speed"],
             "tool": d["tool"], "gripper": d["gripper"], "jog_speed": self.jog_speed, "control": {"owner": self.owner}, "job": None,
             "operator": self.operator, "confirm": self.confirm, "countdown": None, "stock": self.stock, "pile": self.pile,
             "last_job": self.last_job, "tools": self.tools, "calib": self.calib, "settings": self.S, "clients": self.clients, "connected": True}
        if self.countdown:
            s["countdown"] = {"action": self.countdown["action"], "left": max(0, self.countdown["until"] - now), "total": self.S["resume_delay"]}
        if j:
            rest = sum(p["time"] for p in self.queue[j["idx"]:])
            if j["phase"] == 3:
                p = self.cur()
                rest -= (self.S["passes"] * (p["len"] / self.S["scale"]) / self.S["cut_speed"] + len(p["segs"]) * self.S["turn_s"]) * j.get("phase_p", 0)
            s["job"] = dict(j, piece=self.cur(), total=len(self.queue), remaining=max(0, rest),
                            pieces=[{"id": p["id"], "no": p["no"], "type": p["type"],
                                     "st": ("done" if p["pickable"] else "manual") if i < j["idx"] else "run" if i == j["idx"] else "queued"}
                                    for i, p in enumerate(self.queue)])
        return s

    # ── 명령 ──
    def cmd(self, c: dict, role: str):
        k, drv = c.get("cmd"), self.drv
        dev_ok = role == "dev" and self.own(role)
        if k == "estop":
            if self.status != "estop":
                self.status = "estop"; self.countdown = self.confirm = None
                drv.stop(); self.ev("E900", "비상정지", "error")
        elif k == "reset":
            if self.status == "estop":
                drv.reset()
                self.status = ("wait" if self.operator else "pause") if self.job else "idle"
                self.pause_reason = "estop" if self.job and not self.operator else None
                if self.operator: self.operator["step"] = 1
                self.ev("I901", "비상정지 해제")
        elif k == "pause":
            self.pause("user", "I120", "일시정지")
        elif k == "resume":
            if not self.own(role): return DENY
            if self.status == "pause" and self.job:
                self.error = None; self.confirm = {"action": "resume"}
        elif k == "operator_done":
            if not self.own(role): return DENY
            if self.status == "wait" and self.operator:
                self.operator["step"] = 2; self.confirm = {"action": "operator", "kind": self.operator["kind"]}
        elif k == "confirm":
            if not self.own(role): return DENY
            if self.confirm and self.status != "estop":
                self.hb[role] = time.time()
                self.countdown = {"action": self.confirm["action"], "until": time.time() + self.S["resume_delay"]}; self.confirm = None
        elif k == "cancel":
            self.confirm = self.countdown = None
            if self.operator: self.operator["step"] = 1
        elif k == "abort":
            if not self.own(role): return DENY
            if self.job and self.status != "run":
                if self.status == "estop": return {"error": "비상정지를 먼저 해제하세요"}
                self.finish("중단")
        elif k == "dismiss":
            self.last_job = None
        elif k == "take_control":
            if role != "dev": return DENY
            self.pause("dev", "W130", "개발자 제어권 인수 · 일시정지", "warn")
            self.owner = "dev"; self.ev("I131", "제어권 · 개발자")
        elif k == "release_control":
            if role != "dev": return DENY
            if self.status == "jog" or not drv.idle() and not self.job: return {"error": "로봇이 움직이는 중입니다"}
            self.owner = "service"; self.ev("I132", "제어권 · 서비스")
        elif k == "jog":
            if not dev_ok: return DENY
            if self.status in ("idle", "jog"):
                self.status = "jog"; drv.jog(c["mode"], int(c["axis"]), int(c["dir"]), c.get("frame", "base"), self.jog_speed)
        elif k == "jog_step":
            if not dev_ok: return DENY
            if self.status == "idle": drv.jog_step(c["mode"], int(c["axis"]), int(c["dir"]), c.get("frame", "base"), float(c["step"]))
        elif k == "jog_stop":
            drv.jog_stop()
        elif k == "jog_speed":
            self.jog_speed = max(1, min(self.S["jog_speed_max"], int(c["v"])))
        elif k == "gripper":
            if not dev_ok: return DENY
            drv.gripper(float(c["width"]), float(c["force"])); self.ev("I300", f"RG2 · {c['width']}mm · {c['force']}N")
        elif k == "move_pose":
            if not dev_ok: return DENY
            pose = self.poses.get(c.get("name"))
            if self.status == "idle" and pose:
                drv.move_pose(pose, 60 if c["name"] in ("stock", "jig", "stack") else 0); self.ev("I301", f"이동 · {pose['label']}")
        elif k == "sim_speed":
            if hasattr(drv, "speed_x"): drv.speed_x = max(1, min(60, float(c["v"])))
        else:
            return {"error": "알 수 없는 명령"}
        return {"ok": True}

    def start_job(self, b: dict, role: str):
        if not self.own(role): return DENY
        if self.job: return {"error": "진행 중인 작업이 있습니다"}
        if self.status != "idle": return {"error": "비상정지 상태입니다" if self.status == "estop" else "로봇이 대기 상태가 아닙니다"}
        pieces = b.get("pieces") or []
        if not pieces: return {"error": "재단할 조각이 없습니다"}
        S = self.S
        self.queue = [dict(p, no=i + 1) for i, p in enumerate(pieces)]
        jid = self.db.insert("job", {"started": now_iso(), "kind": b.get("kind"), "room_id": b.get("room_id"), "title": b.get("title"),
                                     "spec": b.get("spec"), "total": len(self.queue), "full": b.get("full", 0), "result": "진행",
                                     "len_mm": round(sum(p["len"] for p in self.queue) / S["scale"]),
                                     "plan": json.dumps(b.get("plan"), ensure_ascii=False) if b.get("plan") else None})
        for p in self.queue:
            self.db.insert("piece", {"job_id": jid, "no": p["no"], "piece_id": p["id"], "type": p["type"], "w": r1(p["bw"] / S["scale"]),
                                     "h": r1(p["bh"] / S["scale"]), "len_mm": r1(p["len"] / S["scale"]), "segs": len(p["segs"]), "status": "queued"})
        self.pile, self.last_job = [], None
        self.job = {"id": jid, "title": b.get("title"), "kind": b.get("kind"), "room_id": b.get("room_id"), "spec": b.get("spec"),
                    "plan": b.get("plan"), "full": b.get("full", 0), "idx": 0, "done": 0, "phase": 0, "phase_p": 0, "elapsed": 0.0,
                    "pass": 0, "seg": 0, "knife": None, "ang": 0, "z": None}
        self.hb[role] = time.time()
        self.status = "run"; self.ev("I100", f"작업 시작 · {b.get('title')}"); self.set_phase(0)
        return {"id": jid}

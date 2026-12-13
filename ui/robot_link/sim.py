"""시뮬레이션 드라이버. 로봇 없이 같은 흐름을 시간 기준으로 재현한다."""
import math
import random
import time

from .base import Driver

BASE, L1, L2, TOOL = 135.0, 411.0, 368.0, 250.0   # 화면 표시용 단순 평면 기구학 (M0609 근사)
D = math.pi / 180
r1 = lambda v: round(v, 1)
r2 = lambda v: round(v, 2)
rnd = lambda a=1.0: (random.random() - .5) * a
clamp = lambda v, a, b: max(a, min(b, v))


def fk(j):
    p2 = (j[1] + j[2]) * D
    p3 = p2 + j[4] * D
    r = L1 * math.sin(j[1] * D) + L2 * math.sin(p2) + TOOL * math.sin(p3)
    z = BASE + L1 * math.cos(j[1] * D) + L2 * math.cos(p2) + TOOL * math.cos(p3)
    return [r1(r * math.cos(j[0] * D)), r1(r * math.sin(j[0] * D)), r1(z), r1(j[0]), r1(j[1] + j[2] + j[4]), r1(j[5])]


def ik(t):
    r, wz = math.hypot(t[0], t[1]), t[2] + TOOL - BASE
    d = clamp(math.hypot(r, wz), 80, L1 + L2 - 1)
    a = math.atan2(r, wz)
    b = math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1))
    c = math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1))
    j2, j3 = (a - b) / D, 180 - c / D
    return [r1(math.atan2(t[1], t[0]) / D), r1(j2), r1(j3), 0.0, r1(180 - j2 - j3), r1(t[5])]


def seg_len(s):
    return math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1])


class SimDriver(Driver):
    mode = "sim"

    def __init__(self):
        self.speed_x = 1.0                      # 시뮬레이션 배속
        self.tcp = [368.0, 0.0, 296.0, 0.0, 180.0, 0.0]
        self.joints = ik(self.tcp)
        self.force = [0.0, 0.0, 0.0]
        self.speed = 0.0
        self.servo = True
        self.tool = "block"
        self.grip = {"width": 110, "force": 20}
        self.ph = None                           # 진행 중인 phase 상태
        self.paused = self.stopped = False
        self.target = None
        self._jog = None
        self._jog_until = 0.0
        self._out = []                           # 완료된 패스 요약(poll에서 비움)
        self._acc = None

    # ── 상태 ──
    def state(self):
        return {"joints": self.joints, "tcp": self.tcp, "force": self.force, "speed": self.speed, "servo": self.servo,
                "tool": self.tool, "gripper": self.grip, "jogging": self._jog is not None}

    def idle(self):
        return self.ph is None and self._jog is None

    # ── 작업 phase ──
    def begin(self, phase, ctx):
        S, p = ctx["S"], ctx["piece"]
        dur = {"probe": S["pick_s"] * .1, "pick": S["pick_s"] * .45, "stack": S["pick_s"] * .45}.get(phase)
        if phase == "cut":
            dur = S["passes"] * (p["len"] / S["scale"]) / S["cut_speed"] + len(p["segs"]) * S["turn_s"]
        self.ph = {"name": phase, "ctx": ctx, "t": 0.0, "dur": max(dur, .2), "pk": 0, "knife": None, "seg": 0, "pass": 1, "ang": 0.0,
                   "z": r2(ctx["stock"] * S["board_t"] + rnd(.3)) if phase == "probe" else None}
        self.tool = "knife" if phase == "cut" else "block"
        self.paused = False
        self._acc = None

    def _knife_at(self, p, S, d):
        base, n = 0.0, S["passes"]
        for i, s in enumerate(p["segs"]):
            l = seg_len(s) or 1e-6
            if d < l * n or i == len(p["segs"]) - 1:
                k = min(n - 1, int(d // l))
                f = clamp((d - k * l) / l, 0, 1)
                a, b = s
                return {"seg": i, "pass": k + 1, "pos": [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
                        "ang": math.atan2(b[1] - a[1], b[0] - a[0]) / D, "d0": base + k * l}
            d -= l * n
            base += l * n
        return {"seg": 0, "pass": 1, "pos": [0, 0], "ang": 0, "d0": 0}

    def _record(self, p, S, pk):
        seg, k = pk // S["passes"], pk % S["passes"] + 1
        L = seg_len(p["segs"][seg]) / S["scale"]
        m = self._acc if self._acc and self._acc["n"] else {"max": 8 + k * 2.2, "sum": 6 + k * 2, "n": 1}
        self._out.append({"seg_no": seg + 1, "pass_no": k, "len_mm": r1(L), "f_max": r2(m["max"]), "f_mean": r2(m["sum"] / m["n"]),
                          "z0": r2(S["board_t"] - S["depth_step"] * (k - 1) + rnd(.2)), "dur_s": r2(L / S["cut_speed"])})
        self._acc = None

    def tick(self, dt):
        now = time.time()
        if self.stopped:
            self.speed = 0.0
            return
        ph = self.ph
        if ph and not self.paused and ph["t"] < ph["dur"]:
            ph["t"] = min(ph["dur"], ph["t"] + dt * self.speed_x)
            ctx = ph["ctx"]; S, p, P = ctx["S"], ctx["piece"], ctx["poses"]
            f = ph["t"] / ph["dur"]
            s, jg, sk = P["stock"]["tcp"], P["jig"]["tcp"], P["stack"]["tcp"]
            if ph["name"] == "cut":
                total = (p["len"] or 1) * S["passes"]
                k = self._knife_at(p, S, min(total - .001, f * total))
                pk = k["seg"] * S["passes"] + k["pass"] - 1
                while ph["pk"] < pk:
                    self._record(p, S, ph["pk"]); ph["pk"] += 1
                ph.update(knife=[r1(k["pos"][0]), r1(k["pos"][1])], seg=k["seg"], ang=r1(k["ang"]))
                ph["pass"] = k["pass"]
                fz = 6 + k["pass"] * 2.2 + math.sin(ph["t"] * 3) * .8 + rnd(1.6)
                self.force = [r2(1.8 + rnd(1)), r2(.6 + rnd(.8)), r2(-fz)]
                self.speed = S["cut_speed"]
                a = self._acc = self._acc or {"max": 0, "sum": 0, "n": 0}
                a["max"] = max(a["max"], fz); a["sum"] += fz; a["n"] += 1
                self.target = [jg[0] + k["pos"][0] / S["scale"], jg[1] + k["pos"][1] / S["scale"],
                               S["board_t"] - min(S["board_t"], S["depth_step"] * k["pass"]), 0, 180, k["ang"]]
                if ph["t"] >= ph["dur"]:
                    while ph["pk"] < len(p["segs"]) * S["passes"]:
                        self._record(p, S, ph["pk"]); ph["pk"] += 1
            else:
                up = 90 * math.sin(math.pi * f)
                mix = lambda a, b, z0, z1: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, z0 + (z1 - z0) * f + up, 0, 180, 0]
                self.speed = 120.0
                self.force = [r2(rnd(.4)), r2(rnd(.4)), r2(-S["probe_force"] * f if ph["name"] == "probe" else rnd(.6))]
                if ph["name"] == "probe":
                    self.target = [s[0], s[1], ctx["stock"] * S["board_t"] + 60 * (1 - f), 0, 180, 0]
                elif ph["name"] == "pick":
                    self.target = mix(s, jg, ctx["stock"] * S["board_t"], S["board_t"] + 30)
                else:
                    self.target = mix(jg, sk, S["board_t"] + 30, ctx["pile"] * S["board_t"] + 30)
        elif not self._jog:
            self.speed = 0.0
            self.force = [r2(rnd(.3)), r2(rnd(.3)), r2(rnd(.4))]
        if self._jog:
            if now < self._jog_until:
                j = self._jog
                v = j["speed"] / 100 * (40 if j["mode"] == "joint" else 200) * dt * j["dir"]
                if j["mode"] == "joint":
                    self.joints[j["axis"]] = r1(self.joints[j["axis"]] + v); self.tcp = fk(self.joints)
                else:
                    self.tcp[j["axis"]] = r1(self.tcp[j["axis"]] + (v / 5 if j["axis"] > 2 else v)); self.tcp[2] = max(0.0, self.tcp[2]); self.joints = ik(self.tcp)
                self.speed = abs(v / dt) if dt else 0
                self.target = None
            else:
                self._jog = None                 # 유효 시간(0.3초) 안에 다음 명령이 없으면 정지
        if self.target and not self.paused:
            k = min(1, dt * 5 * max(1, self.speed_x / 2))
            self.tcp = [r1(v + (self.target[i] - v) * k) for i, v in enumerate(self.tcp)]
            self.joints = ik(self.tcp)
            if not self.ph and math.dist(self.target[:3], self.tcp[:3]) < .5:
                self.target = None

    def poll(self):
        ph = self.ph
        if not ph:
            return {"p": 0, "done": False, "passes": []}
        out, self._out = self._out, []
        r = {"p": ph["t"] / ph["dur"], "done": ph["t"] >= ph["dur"], "fault": None, "knife": ph["knife"], "seg": ph["seg"],
             "pass": ph["pass"], "ang": ph["ang"], "z": ph["z"], "passes": out, "left": (ph["dur"] - ph["t"])}
        if r["done"]:
            self.ph = None
        return r

    def pause(self): self.paused = True
    def cancel(self): self.ph = None; self.paused = False; self.tool = "block"

    def resume(self):
        if self.ph and self.ph["name"] == "cut" and self.ph.get("rewind"):
            ctx = self.ph["ctx"]; p, S = ctx["piece"], ctx["S"]
            total = (p["len"] or 1) * S["passes"]
            k = self._knife_at(p, S, self.ph["t"] / self.ph["dur"] * total)
            self.ph["t"] = k["d0"] / total * self.ph["dur"]; self.ph["rewind"] = False; self._acc = None
        self.paused = False

    def stop(self):
        self.stopped = True; self.servo = False; self._jog = None; self.target = None; self.paused = True
        if self.ph: self.ph["rewind"] = True

    def reset(self): self.stopped = False; self.servo = True
    def retreat(self, poses): self.target = list(poses["safe"]["tcp"])

    def jog(self, mode, axis, direction, frame, speed):
        self._jog = {"mode": mode, "axis": axis, "dir": direction, "speed": speed}; self._jog_until = time.time() + .3

    def jog_step(self, mode, axis, direction, frame, step):
        if mode == "joint":
            self.joints[axis] = r1(self.joints[axis] + direction * step); self.tcp = fk(self.joints)
        else:
            self.tcp[axis] = r1(self.tcp[axis] + direction * step); self.joints = ik(self.tcp)
        self.target = None

    def jog_stop(self): self._jog = None
    def move_pose(self, pose, lift=0): self.target = list(pose["tcp"]); self.target[2] += lift
    def gripper(self, width, force): self.grip = {"width": width, "force": force}
    def probe_surface(self, S, poses): return [r2(S["board_t"] + rnd(.4)) for _ in range(4)]

    def test_cut(self, params, S, poses):
        out = []
        for k in range(1, int(params["passes"]) + 1):
            n = max(12, round(params["length"] / params["speed"] * 8))
            for i in range(n):
                out.append([k, r2(i / 8), r2(4.5 + k * 2.1 * params["depth_step"] / 2 + params["speed"] * .12 + math.sin(i / 4) * .7 + rnd(1.2) + ((3 - i) * 1.4 if i < 3 else 0))])
        return out

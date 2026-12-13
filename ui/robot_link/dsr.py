"""두산 M0609 + OnRobot RG2 드라이버 (ROS2 Humble, doosan-robot2 / dsr_msgs2).

!! 이 파일은 실제 로봇에서 검증하지 않았다. 서비스 이름·필드는 doosan-robot2 humble 브랜치의
   dsr_msgs2/srv 정의를 따랐지만, 아래 [현장 확인] 표시 값은 교육장 로봇에서 저속으로 먼저 확인해야 한다.

실행:  source /opt/ros/humble/setup.bash && source ~/ros2_ws/install/setup.bash
       TILECUT_ROBOT=dsr ./run.sh
"""
import math
import os
import threading
import time

import rclpy
from rclpy.executors import MultiThreadedExecutor
from sensor_msgs.msg import JointState
from dsr_msgs2.srv import (CheckForceCondition, GetCurrentPosx, GetToolForce, Jog, MoveJoint, MoveLine, MovePause, MoveResume,
                           MoveStop, ReleaseComplianceCtrl, ReleaseForce, SetCtrlBoxDigitalOutput, SetDesiredForce, SetRobotMode,
                           SetUserCartCoord1, TaskComplianceCtrl)

from .base import Driver

NS = os.environ.get("TILECUT_DSR_NS", "dsr01")           # [현장 확인] 런치 네임스페이스
# [교육장 환경 2026-12-13] 지그 좌표계는 시작할 때 아래 값으로 직접 등록하고, 컨트롤러가 돌려준 번호(self.jig_ref) 하나로만 쓴다.
#   원점 = 사용자가 TP(BASE)로 찍은 지그 모서리. 자재(150x150)는 원점에서 베이스 -X, -Y 쪽에 놓인다.
#   TileCut은 "원점 = 소재 왼쪽 아래, 소재가 +X·+Y 쪽"을 가정하므로 Z축 기준 180도 돌린 좌표계로 등록한다(뒤집힘 없음).
#   YAW = 타공판 좌표계(Point1→Point2) 기울기 0.284도 + 180도. Z = 타공판 윗면(그리퍼로 짚은 높이 약 44.9).
#   타공판 자체 좌표계(Point1,2,3)는 cut_force_dsr.py의 FRAME_X1~3 그대로 두고 여기서는 쓰지 않는다.
JIG_POSE = [float(os.environ.get("TILECUT_JIG_X", "323.76")), float(os.environ.get("TILECUT_JIG_Y", "39.79")),
            float(os.environ.get("TILECUT_JIG_Z", "44.9")), float(os.environ.get("TILECUT_JIG_YAW", "0.284")), 0.0, 0.0]
BASE = 0
JIG_YDOWN = os.environ.get("TILECUT_JIG_YDOWN", "1") == "1"   # [교육장 2026-12-14] 자재가 지그 원점에서 −Y 쪽(사용자 확인). 0이면 원래 가정(+Y 쪽)
KNIFE_YAW0 = float(os.environ.get("TILECUT_KNIFE_YAW0", "-90"))  # 2026-12-14: 지그 회전 0.284로 바뀌어 다시 계산. y+로 긋는 검증 자세 [174,179.66,174.29] ≈ [0,180,0.29] → ang 90일 때 C≈0 → −90 (미검증)  # [현장 확인] 칼날 진행 방향과 툴 C축 사이 각도.
#   (이전, 지그 180도 회전 때) 2026-12-13: 칼날이 베이스 -Y로 긋는 방향, 그때 툴 자세 A-C ≈ 0.4도 → 지그 좌표계(180도 회전)에서 진행 90도일 때 C ≈ 180 → YAW0 ≈ 90 (계산값, 미검증)
#   !! knife_tmp TCP가 대략값이라 선분마다 회전하면 칼끝이 옆으로 밀린다. 칼끝 TCP를 정밀하게 잡기 전에는 회전 결과를 공중에서 먼저 확인.
Z_SAFE = 40.0                                            # 지그 면 위 이동 높이(mm)
V_MOVE, A_MOVE = [150.0, 60.0], [300.0, 120.0]
STX = [500.0, 500.0, 500.0, 100.0, 100.0, 100.0]
SRV = {"movel": (MoveLine, "motion/move_line"), "movej": (MoveJoint, "motion/move_joint"), "jog": (Jog, "motion/jog"),
       "stop": (MoveStop, "motion/move_stop"), "pause": (MovePause, "motion/move_pause"), "resume": (MoveResume, "motion/move_resume"),
       "posx": (GetCurrentPosx, "aux_control/get_current_posx"), "force": (GetToolForce, "aux_control/get_tool_force"),
       "comp_on": (TaskComplianceCtrl, "force/task_compliance_ctrl"), "comp_off": (ReleaseComplianceCtrl, "force/release_compliance_ctrl"),
       "fd_on": (SetDesiredForce, "force/set_desired_force"), "fd_off": (ReleaseForce, "force/release_force"),
       "fcheck": (CheckForceCondition, "force/check_force_condition"), "mode": (SetRobotMode, "system/set_robot_mode"),
       "dout": (SetCtrlBoxDigitalOutput, "io/set_ctrl_box_digital_output"), "ucs1": (SetUserCartCoord1, "force/set_user_cart_coord1")}
DO_CLOSE, DO_OPEN, DO_ON, DO_OFF = 1, 2, 1, 0   # [교육장] 그리퍼는 컨트롤 박스 디지털 출력: 1번 ON = 닫기, 2번 ON = 열기 (값 1 = ON, DSR_ROBOT2와 같음)
GRIP_WAIT = 1.5


class Abort(Exception):
    pass


class RG2:
    """OnRobot RG2 (Compute Box Modbus TCP). [현장 확인] IP·레지스터"""

    def __init__(self):
        self.cli = None
        try:
            from pymodbus.client import ModbusTcpClient
            self.cli = ModbusTcpClient(os.environ.get("TILECUT_RG2_IP", "192.168.1.1"), port=502)
            self.cli.connect()
        except Exception:
            self.cli = None

    def move(self, width, force):
        if self.cli:
            self.cli.write_registers(0, [int(force * 10), int(width * 10), 1], slave=65)
            time.sleep(0.8)


class DsrDriver(Driver):
    mode = "real"

    def __init__(self):
        rclpy.init()
        self.node = rclpy.create_node("tilecut_web")
        self.cli = {k: self.node.create_client(t, f"/{NS}/{path}") for k, (t, path) in SRV.items()}
        self.node.create_subscription(JointState, f"/{NS}/joint_states", self._on_joint, 10)
        self.node.create_timer(0.1, self._poll_robot)
        self.joints, self.tcp, self.force = [0.0] * 6, [0.0] * 6, [0.0] * 3
        self.speed, self.servo, self.tool = 0.0, True, "knife"      # [교육장] 공구는 칼 하나
        self.grip = {"width": 110, "force": 20}
        self.ph = None
        self._paused = self._stopped = self._abort = False
        self._out, self._lock = [], threading.Lock()
        self._jog_until, self._jogging, self._worker = 0.0, False, None
        self._exec = MultiThreadedExecutor(); self._exec.add_node(self.node)
        threading.Thread(target=self._exec.spin, daemon=True).start()
        r = self.call("ucs1", timeout=10.0, pos=JIG_POSE, ref=BASE)          # 지그 좌표계 등록 → 받은 번호 하나로 통일
        if not (r and r.success and r.id >= 101):
            raise RuntimeError(f"지그 좌표계 등록 실패 · {r}")
        self.jig_ref = int(r.id)

    def shutdown(self):
        self._exec.shutdown(); self.node.destroy_node(); rclpy.shutdown()

    # ── ROS 통신 ──
    def _on_joint(self, m: JointState):
        d = dict(zip(m.name, m.position))
        self.joints = [round(math.degrees(d.get(f"joint_{i}", 0.0)), 1) for i in range(1, 7)]

    def _poll_robot(self):
        def on_pos(f):
            r = f.result()
            if r and r.success and r.task_pos_info:
                p = [round(v, 1) for v in r.task_pos_info[0].data[:6]]
                self.speed = math.dist(p[:3], self.tcp[:3]) / 0.1
                self.tcp = p
        def on_force(f):
            r = f.result()
            if r and r.success:
                self.force = [round(v, 2) for v in r.tool_force[:3]]
                a = self.ph and self.ph.get("acc")
                if a is not None:
                    fz = abs(self.force[2]); a["max"] = max(a["max"], fz); a["sum"] += fz; a["n"] += 1
                    a["series"].append(fz)
        if self.cli["posx"].service_is_ready():
            self.cli["posx"].call_async(GetCurrentPosx.Request(ref=BASE)).add_done_callback(on_pos)
        if self.cli["force"].service_is_ready():
            self.cli["force"].call_async(GetToolForce.Request(ref=BASE)).add_done_callback(on_force)

    def call(self, name, timeout=60.0, **kw):
        cli, req = self.cli[name], SRV[name][0].Request()
        for k, v in kw.items():
            setattr(req, k, v)
        if not cli.wait_for_service(timeout_sec=2.0):
            raise RuntimeError(f"서비스 없음 · {SRV[name][1]}")
        ev = threading.Event(); fut = cli.call_async(req); fut.add_done_callback(lambda _: ev.set())
        if not ev.wait(timeout):
            raise RuntimeError(f"응답 없음 · {SRV[name][1]}")
        return fut.result()

    # ── 동작 기본 ──
    def _guard(self):
        while self._paused and not self._abort:
            time.sleep(0.05)
        if self._abort:
            raise Abort()

    def movel(self, pos, vel=None, ref=BASE, rel=False):
        self._guard()
        self.call("movel", pos=[float(v) for v in pos], vel=vel or V_MOVE, acc=A_MOVE, time=0.0, radius=0.0, ref=ref, mode=1 if rel else 0,
                  blend_type=0, sync_type=0)
        self._guard()

    def movej(self, pos, vel=30.0):
        self._guard()
        self.call("movej", pos=[float(v) for v in pos], vel=vel, acc=60.0, time=0.0, radius=0.0, mode=0, blend_type=0, sync_type=0)
        self._guard()

    def touch_down(self, force, timeout=8.0):
        """순응제어로 아래로 누르다 접촉하면 멈추고 그때 z를 돌려준다."""
        self._guard()
        self.call("comp_on", stx=STX, ref=BASE, time=0.0)
        self.call("fd_on", fd=[0.0, 0.0, -float(force), 0.0, 0.0, 0.0], dir=[0, 0, 1, 0, 0, 0], ref=BASE, time=0.0, mod=0)
        t0 = time.time()
        try:
            while time.time() - t0 < timeout:
                self._guard()
                # [수정 2026-12-13] min=0, max=force는 "|Fz|가 0~force 사이"라 공중(Fz≈0)에서 바로 참이 되어 접촉 전에 멈춘다.
                # 접촉(|Fz| >= force) 판정은 min=force, max 없음(DR_COND_NONE = -10000, DSR_ROBOT2.py 287줄)으로 해야 한다.
                if self.call("fcheck", axis=2, min=float(force), max=-10000.0, ref=BASE).success:
                    break
                time.sleep(0.05)
        finally:
            self.call("fd_off", time=0.0); self.call("comp_off")
        return self.tcp[2]

    def above(self, pose, dz):
        p = list(pose["tcp"]); p[2] += dz
        return p

    def swap(self, to, poses):
        """공구 교체: 들고 있는 것을 거치대에 내려놓고 다른 것을 집는다.
        [교육장] 공구가 칼 하나라 교체하지 않는다(아래 원래 동작은 남겨 둠)."""
        if True:
            return
        cur, nxt = poses[self.tool], poses[to]
        self.movel(self.above(cur, 80)); self.movel(cur["tcp"]); self.gripper(110, 20); self.movel(self.above(cur, 80))
        self.movel(self.above(nxt, 80)); self.movel(nxt["tcp"]); self.gripper(*( (20, 40) if to == "knife" else (40, 30) )); self.movel(self.above(nxt, 80))
        self.tool = to

    # ── 작업 phase (작업 스레드에서 실행) ──
    def begin(self, phase, ctx):
        self.ph = {"name": phase, "p": 0.0, "done": False, "fault": None, "knife": None, "seg": 0, "pass": 1, "ang": 0.0, "z": None, "acc": None}
        self._abort = self._paused = False
        self._worker = threading.Thread(target=self._run, args=(phase, ctx, self.ph), daemon=True); self._worker.start()

    def _run(self, phase, ctx, ph):
        S, p, P = ctx["S"], ctx["piece"], ctx["poses"]
        try:
            self.call("mode", robot_mode=1)                                   # 자동 모드
            if phase in ("probe", "pick", "stack"):
                # [교육장] 칼 하나 구성: 소재 확인·집기·적재는 나무블럭이 필요해 로봇이 하지 않는다(작업자 담당). 바로 완료 처리.
                ph["p"], ph["done"] = 1.0, True
                return
            if phase == "probe":
                self.swap("block", P)
                self.movel(self.above(P["stock"], ctx["stock"] * S["board_t"] + 60)); ph["p"] = .5
                ph["z"] = round(self.touch_down(S["probe_force"]) - P["stock"]["tcp"][2], 2)   # 더미 바닥 기준 높이
            elif phase == "pick":
                self.movel([0, 0, 80, 0, 0, 0], rel=True); ph["p"] = .3                       # 테이프에 붙은 소재를 들어 올림
                self.movel(self.above(P["jig"], S["board_t"] + 60)); ph["p"] = .7
                self.touch_down(S["probe_force"])                                             # 지그에 내려놓고 작업자가 떼어 낸다
            elif phase == "cut":
                self.swap("knife", P)
                k, n, th = S["scale"], int(S["passes"]), p["th"]
                total, i = len(p["segs"]) * n, 0
                for si, (a, b) in enumerate(p["segs"]):
                    ang = math.degrees(math.atan2(-(b[1] - a[1]), b[0] - a[0]))
                    L = math.hypot(b[0] - a[0], b[1] - a[1]) / k
                    ux, uy = (b[0] - a[0]) / k / L, -(b[1] - a[1]) / k / L
                    # [교육장 2026-12-14] JIG_YDOWN: 원점=소재 왼쪽 위(지그 원점), 자재는 +X·−Y 쪽 → 지그 y = −(조각 y)/축척
                    x0, y0 = a[0] / k, (-a[1] if JIG_YDOWN else th - a[1]) / k
                    x1, y1 = b[0] / k + ux * S["overrun"], (-b[1] if JIG_YDOWN else th - b[1]) / k + uy * S["overrun"]
                    rot = [0.0, 180.0, ang + KNIFE_YAW0]
                    ps = 0
                    while ps < n:
                        ph.update(seg=si, ang=-ang); ph["pass"] = ps + 1
                        z = max(0.0, S["board_t"] - S["depth_step"] * (ps + 1))
                        try:
                            self.movel([x0, y0, Z_SAFE, *rot], ref=self.jig_ref)
                            self.movel([x0, y0, z, *rot], vel=[20.0, 30.0], ref=self.jig_ref)
                            ph["acc"] = {"max": 0.0, "sum": 0.0, "n": 0, "series": []}; t0 = time.time()
                            self.movel([x1, y1, z, *rot], vel=[float(S["cut_speed"]), 30.0], ref=self.jig_ref)
                            acc, ph["acc"] = ph["acc"], None
                            self.movel([x1, y1, Z_SAFE, *rot], ref=self.jig_ref)
                        except Abort:
                            ph["acc"] = None
                            if not self._wait_resume():                       # 비상정지 뒤 재개: 같은 패스를 처음부터
                                raise
                            continue
                        with self._lock:
                            self._out.append({"seg_no": si + 1, "pass_no": ps + 1, "len_mm": round(L, 1), "f_max": round(acc["max"], 2),
                                              "f_mean": round(acc["sum"] / max(1, acc["n"]), 2), "z0": round(z, 2), "dur_s": round(time.time() - t0, 2)})
                        ps += 1; i += 1; ph["p"] = i / total
                self.swap("block", P)
            elif phase == "stack":
                self.movel(self.above(P["jig"], S["board_t"] + 60)); self.touch_down(S["probe_force"]); ph["p"] = .4
                self.movel([0, 0, 80, 0, 0, 0], rel=True)
                self.movel(self.above(P["stack"], ctx["pile"] * S["board_t"] + 60)); ph["p"] = .8
                self.touch_down(S["probe_force"])                             # 닿으면 놓기(작업자가 테이프에서 뗀다)
            ph["p"], ph["done"] = 1.0, True
        except Abort:
            if self._wait_resume():                                           # 재단 외 단계는 그 단계를 처음부터 다시 한다
                ph["p"] = 0.0
                self._run(phase, ctx, ph)
        except Exception as e:
            ph["fault"] = str(e)

    def _wait_resume(self):
        """비상정지 뒤 재개를 기다린다. 작업이 취소되면 False."""
        while True:
            if self.ph is None:
                return False
            if not self._stopped and not self._paused:
                self._abort = False
                return True
            time.sleep(0.05)

    def poll(self):
        ph = self.ph
        if not ph:
            return {"p": 0, "done": False, "passes": []}
        with self._lock:
            out, self._out = self._out, []
        r = {k: ph[k] for k in ("p", "done", "fault", "knife", "seg", "pass", "ang", "z")}; r["passes"] = out
        if ph["done"]:
            self.ph = None
        return r

    # ── 정지·재개 ──
    def pause(self):
        self._paused = True; self.call("pause", timeout=2.0)

    def resume(self):
        was_stopped = self._abort
        self._paused = False
        if not was_stopped:
            self.call("resume", timeout=2.0)

    def stop(self):
        self._stopped = self._abort = True
        try:
            self.call("stop", timeout=2.0, stop_mode=1)      # DR_QSTOP. 최종 정지는 교육장 PLC 비상정지가 보장한다
        except Exception:
            pass

    def reset(self):
        self._stopped = False; self._paused = True

    def cancel(self):
        self.ph = None; self._abort = True

    def retreat(self, poses):
        threading.Thread(target=lambda: self._safe(lambda: self.movel(poses["safe"]["tcp"])), daemon=True).start()

    def _safe(self, fn):
        try:
            fn()
        except Exception:
            pass

    def idle(self):
        return self.ph is None and not self._jogging

    def state(self):
        return {"joints": self.joints, "tcp": self.tcp, "force": self.force, "speed": round(self.speed, 1), "servo": self.servo,
                "tool": self.tool, "gripper": self.grip, "jogging": self._jogging}

    # ── 조그·티칭 ──
    def tick(self, dt):
        if self._jogging and time.time() > self._jog_until:   # 0.3초 안에 다음 조그 명령이 없으면 정지
            self.jog_stop()

    def jog(self, mode, axis, direction, frame, speed):
        if not self._jogging:
            self.call("mode", timeout=2.0, robot_mode=0)      # 수동 모드
        self._jogging, self._jog_until, self._jog_axis = True, time.time() + .3, axis + (0 if mode == "joint" else 6)
        self.cli["jog"].call_async(Jog.Request(jog_axis=self._jog_axis, move_reference=1 if frame == "tool" else 0, speed=float(speed * direction)))

    def jog_stop(self):
        if self._jogging:
            self._jogging = False
            self.cli["jog"].call_async(Jog.Request(jog_axis=self._jog_axis, move_reference=0, speed=0.0))

    def jog_step(self, mode, axis, direction, frame, step):
        d = [0.0] * 6; d[axis] = direction * step
        self._abort = self._paused = False
        if mode == "joint":
            fn = lambda: self.call("movej", pos=d, vel=20.0, acc=40.0, time=0.0, radius=0.0, mode=1, blend_type=0, sync_type=0)
        else:
            ref = {"base": BASE, "tool": 1, "jig": self.jig_ref}.get(frame, BASE)
            fn = lambda: self.movel(d, vel=[30.0, 20.0], ref=ref, rel=True)
        threading.Thread(target=lambda: self._safe(fn), daemon=True).start()

    def move_pose(self, pose, lift=0):
        self._abort = self._paused = False
        fn = (lambda: self.movej(pose["joints"])) if pose.get("joints") and not lift else (lambda: self.movel(self.above(pose, lift)))
        threading.Thread(target=lambda: self._safe(fn), daemon=True).start()

    def gripper(self, width, force):
        """[교육장] RG2 Modbus 대신 디지털 출력. 폭 55mm 이상 요청 = 열기, 미만 = 닫기 (힘은 그리퍼 쪽 설정을 따름)."""
        self.grip = {"width": width, "force": force}
        if width >= 55:
            self.call("dout", timeout=2.0, index=DO_CLOSE, value=DO_OFF); self.call("dout", timeout=2.0, index=DO_OPEN, value=DO_ON)
        else:
            self.call("dout", timeout=2.0, index=DO_OPEN, value=DO_OFF); self.call("dout", timeout=2.0, index=DO_CLOSE, value=DO_ON)
        time.sleep(GRIP_WAIT)

    # ── 보정·시험 (요청 스레드에서 실행, 끝날 때까지 기다림) ──
    def probe_surface(self, S, poses):
        self._abort = self._paused = False
        w, h, out = S["jig_w"], S["jig_h"], []
        for x, y in ((10, h - 10), (w - 10, h - 10), (10, 10), (w - 10, 10)):
            self.movel([x, y, Z_SAFE, 0, 180, 0], ref=self.jig_ref)
            self.touch_down(S["probe_force"])
            out.append(round(self.call("posx", ref=self.jig_ref).task_pos_info[0].data[2], 2))
            self.movel([x, y, Z_SAFE, 0, 180, 0], ref=self.jig_ref)
        return out

    def test_cut(self, params, S, poses):
        self._abort = self._paused = False
        self.swap("knife", poses)
        series, L, y, rot = [], float(params["length"]), 10.0, [0.0, 180.0, KNIFE_YAW0]
        for k in range(1, int(params["passes"]) + 1):
            z = max(0.0, S["board_t"] - params["depth_step"] * k)
            self.movel([5, y, Z_SAFE, *rot], ref=self.jig_ref); self.movel([5, y, z, *rot], vel=[20.0, 30.0], ref=self.jig_ref)
            self.ph = {"acc": {"max": 0.0, "sum": 0.0, "n": 0, "series": []}}
            self.movel([5 + L, y, z, *rot], vel=[float(params["speed"]), 30.0], ref=self.jig_ref)
            acc, self.ph = self.ph["acc"], None
            series += [[k, round(i * .1, 2), round(f, 2)] for i, f in enumerate(acc["series"])]
            self.movel([5 + L, y, Z_SAFE, *rot], ref=self.jig_ref)
        self.swap("block", poses)
        return series

#!/usr/bin/env python3
"""지그 좌표계 등록 + 공중에서 지그 네 모서리 순회 (2026-12-13). DSR_ROBOT2 함수만 사용, def/class 없음.
지그 원점 = TP BASE로 찍은 [323.76, 39.79], 자재 150x150은 베이스 -X,-Y 쪽 → Z축 180도 돌린 좌표계(+X,+Y가 자재 쪽).
사용: python3 jig_tour.py [투어 높이 base z, 기본 100]"""
import sys, time
import rclpy, DR_init
DR_init.__dsr__id, DR_init.__dsr__model = "dsr01", "m0609"
JIG = [323.76, 39.79, 44.9, 0.284, 0.0, 0.0]   # 2026-12-13 사용자 정정: 자재는 원점에서 베이스 +X,+Y 쪽 → 회전 0.284(타공판 기울기)만
W, H = 150.0, 150.0
MOVE_VEL, MOVE_ACC = 30, 60   # cut_force_dsr.py와 같음 (속도 비율 50% 곱해짐)
TOUR_Z = 100.0                                                  # 모서리 사이 이동 높이 (base z)
DOWN_Z = float(sys.argv[1]) if len(sys.argv) > 1 else 100.0   # 각 모서리에서 수직으로 내려갈 높이 (2026-12-13 사용자 지정 48)
rclpy.init()
node = rclpy.create_node("jig_tour", namespace="dsr01"); DR_init.__dsr__node = node
from DSR_ROBOT2 import (get_tcp, get_tool, get_robot_state, get_current_posx, set_user_cart_coord, coord_transform,
                        change_operation_speed, movel, DR_BASE, DR_MV_MOD_REL)
from DR_common2 import posx
import DSR_ROBOT2 as dr
# 서비스 연결 대기 (cut_force_dsr.py와 같음: 연결 전에 보낸 요청은 유실되어 영원히 멈춘다)
for cli in (dr._ros2_get_current_tool, dr._ros2_get_current_tcp, dr._ros2_get_robot_state, dr._ros2_get_current_posx,
            dr._ros2_set_user_cart_coord1, dr._ros2_coord_transform, dr._ros2_change_operation_speed, dr._ros2_movel):
    while not cli.wait_for_service(timeout_sec=2.0):
        print("waiting for", cli.srv_name)
print("로봇 서비스 연결 완료")
print("tool/tcp:", get_tool(), get_tcp(), "state:", get_robot_state())
if get_tcp() != "knife_tmp" or DOWN_Z < 47.0:
    print("중단: TCP가 knife_tmp가 아니거나 내려갈 높이가 47 미만"); rclpy.shutdown(); sys.exit(1)
jig = set_user_cart_coord(pos=posx(JIG), ref=DR_BASE)
print("지그 좌표계 ID:", jig)
o = coord_transform(posx([0, 0, 0, 0, 0, 0]), jig, DR_BASE)
print("지그 원점 → base:", [round(v, 2) for v in o])
if jig < 101 or abs(o[0] - JIG[0]) > 1.0 or abs(o[1] - JIG[1]) > 1.0 or abs(o[2] - JIG[2]) > 1.0:
    print("중단: 좌표계 등록/변환 이상"); rclpy.shutdown(); sys.exit(1)
cur, _ = get_current_posx(DR_BASE); ori = list(cur[3:6])
print("현재 base:", [round(v, 2) for v in cur])
change_operation_speed(50)
print("상승/하강 → z", TOUR_Z, movel(posx([0, 0, TOUR_Z - cur[2], 0, 0, 0]), vel=MOVE_VEL, acc=MOVE_ACC, ref=DR_BASE, mod=DR_MV_MOD_REL))
# 2026-12-13 사용자 정정: 자재는 원점에서 베이스 +X, -Y 쪽 → 지그 좌표 y는 음수로 순회
for nm, (x, y) in (("원점", (0, 0)), ("X끝", (W, 0)), ("대각", (W, -H)), ("Y끝", (0, -H)), ("원점", (0, 0))):
    b = coord_transform(posx([x, y, 0, 0, 0, 0]), jig, DR_BASE)
    r = movel(posx([b[0], b[1], TOUR_Z] + ori), vel=MOVE_VEL, acc=MOVE_ACC, ref=DR_BASE)
    p, _ = get_current_posx(DR_BASE)
    print(f"{nm} 지그({x:.0f},{y:.0f}) 목표 base ({b[0]:.2f},{b[1]:.2f}) → movel {r}, 도착 {[round(v, 2) for v in p[:3]]}")
    if r != 0:
        break
    r = movel(posx([0, 0, DOWN_Z - TOUR_Z, 0, 0, 0]), vel=MOVE_VEL, acc=MOVE_ACC, ref=DR_BASE, mod=DR_MV_MOD_REL)
    p, _ = get_current_posx(DR_BASE)
    print(f"   하강 z {DOWN_Z} → movel {r}, 도착 {[round(v, 2) for v in p[:3]]}")
    time.sleep(3.0)
    r2 = movel(posx([0, 0, TOUR_Z - p[2], 0, 0, 0]), vel=MOVE_VEL, acc=MOVE_ACC, ref=DR_BASE, mod=DR_MV_MOD_REL)
    if r != 0 or r2 != 0:
        break
rclpy.shutdown()

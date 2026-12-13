# TileCut

바닥 타일 사전 재단 협동로봇(두산 M0609 + OnRobot RG2)용 웹 HMI.
FastAPI 서버 하나가 화면, REST API, 상태 스트림(WebSocket), SQLite 기록을 모두 맡는다.

## 실행

```bash
pip install -r requirements.txt
./run.sh                      # 시뮬레이션. http://<PC 주소>:8000
```

| 주소 | 화면 |
| --- | --- |
| `/` | 서비스: 시공 계획 → 미리보기 → 작업 시작, 작업 진행, 수동 재단, 기록 |
| `/dev` | 개발자(PIN 기본값 `0000`): 조그, 티칭, 보정, 시험 절단, 파라미터, 데이터, 시스템 |
| `/docs` | API 문서(FastAPI 자동 생성) |

`web/index.html`을 서버 없이 정적 호스팅으로 열면 브라우저 내장 엔진(`web/assets/engine.js`)으로 같은 화면이 동작한다.

## 실제 로봇 연결

```bash
source /opt/ros/humble/setup.bash && source ~/ros2_ws/install/setup.bash
ros2 launch dsr_bringup2 dsr_bringup2_rviz.launch.py mode:=real host:=<로봇 IP> model:=m0609
ros2 launch rosbridge_server rosbridge_websocket_launch.xml      # 개발자 화면 > 시스템의 ROS 토픽 목록용(선택)
pip install pymodbus                                              # RG2
TILECUT_ROBOT=dsr ./run.sh
```

`server/drivers/dsr.py`는 실제 로봇에서 검증하지 않았다. 파일 안 `[현장 확인]` 항목부터 저속으로 확인한다.

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `TILECUT_ROBOT` | `sim` | `dsr`이면 실제 로봇 |
| `TILECUT_DB` | `data/tilecut.db` | SQLite 파일 |
| `TILECUT_DSR_NS` | `dsr01` | dsr_ros2 네임스페이스 |
| `TILECUT_JIG_REF` | `101` | 타공판 사용자 좌표계 번호 |
| `TILECUT_KNIFE_YAW0` | `0` | 칼날 진행 방향과 툴 C축 사이 각도 |
| `TILECUT_RG2_IP` | `192.168.1.1` | OnRobot Compute Box |

## 구조

```
server/main.py          FastAPI: 화면, REST, /ws(10Hz 상태 + 하트비트)
server/engine.py        작업 엔진: 대기열, 단계, 작업자 단계, 2단계 확인, 제어권, 하트비트
server/db.py            SQLite(WAL): job, piece, cut_pass, event, test_cut, kv
server/drivers/sim.py   시뮬레이션 로봇
server/drivers/dsr.py   두산 M0609 + RG2 (rclpy, dsr_msgs2)
web/assets/planner.js   타일 배치, 다각형 클리핑으로 재단 조각 계산
web/assets/rooms.json   방 프리셋 (실물 mm, outer=외곽, cols=기둥, doors=문)
web/assets/settings.schema.json   파라미터 정의와 기본값(서버·화면 공용)
```

## 동작 규칙

- 조각 하나: 소재 확인(눌러서 z 측정) → 집기 → **작업자 소재 떼기** → 재단 → 적재 → **작업자 조각 떼기·번호 기입**
- 작업자 단계와 재개는 `완료/재개` → `작업 영역 확인` → 카운트다운 순서로만 로봇이 움직인다.
- 비상정지 해제 뒤에는 일시정지 상태로 돌아오고, 재단 중이었다면 현재 패스를 처음부터 다시 긋는다.
- 제어권을 가진 화면의 하트비트가 `heartbeat_s` 동안 없으면 자동 일시정지한다.
- 개발자가 제어권을 가져가면 진행 중인 작업은 일시정지되고, 반환해야 서비스 화면에서 재개할 수 있다.
- 조그는 누르는 동안만 움직인다(명령 유효 시간 0.3초).
- 온장은 로봇 작업에서 빼고 `작업자 준비 N장`으로만 표시한다. 최소 집기 크기 미만 조각은 재단만 하고 작업자가 수거한다.
- 웹 비상정지는 보조 수단이다. 최종 정지는 교육장 PLC 비상정지가 보장한다.

파라미터(패스 수, 속도, 집기 시간 등) 기본값은 추정치다. 개발자 화면 > 파라미터에서 실측값으로 바꾼다.

"""SQLite 저장소 (WAL). 작업·조각·패스 요약·이벤트·시험 절단과 설정/상태(kv)를 보관한다."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS job(id INTEGER PRIMARY KEY AUTOINCREMENT, started TEXT, ended TEXT, kind TEXT, room_id TEXT,
  title TEXT, spec TEXT, total INTEGER, done INTEGER DEFAULT 0, full INTEGER DEFAULT 0, result TEXT, secs INTEGER DEFAULT 0,
  len_mm INTEGER, plan TEXT);
CREATE TABLE IF NOT EXISTS piece(job_id INTEGER, no INTEGER, piece_id TEXT, type TEXT, w REAL, h REAL, len_mm REAL, segs INTEGER,
  status TEXT, stack_order INTEGER, z_stock REAL, started TEXT, ended TEXT, PRIMARY KEY(job_id, no));
CREATE TABLE IF NOT EXISTS cut_pass(id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, piece_no INTEGER, piece_id TEXT,
  seg_no INTEGER, pass_no INTEGER, len_mm REAL, f_max REAL, f_mean REAL, z0 REAL, dur_s REAL, t TEXT);
CREATE TABLE IF NOT EXISTS event(id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT, job_id INTEGER, level TEXT, code TEXT, text TEXT);
CREATE TABLE IF NOT EXISTS test_cut(id INTEGER PRIMARY KEY AUTOINCREMENT, t TEXT, params TEXT, series TEXT, quality TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
CREATE INDEX IF NOT EXISTS ix_pass_job ON cut_pass(job_id);
CREATE INDEX IF NOT EXISTS ix_event_job ON event(job_id);
INSERT OR IGNORE INTO sqlite_sequence(name, seq) SELECT 'job', 1000 WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name='job');
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class DB:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.con.row_factory = sqlite3.Row
        self.con.execute("PRAGMA journal_mode=WAL")
        self.con.execute("PRAGMA synchronous=NORMAL")
        self.con.executescript(SCHEMA)
        # 서버가 작업 도중 꺼졌다면 그 작업은 중단으로 닫는다
        self.x("UPDATE job SET result='중단', ended=? WHERE result='진행'", now_iso())
        self.x("UPDATE piece SET status='skip' WHERE status IN ('queued','run')")

    def x(self, sql, *a):
        return self.con.execute(sql, a)

    def q(self, sql, *a):
        return [dict(r) for r in self.con.execute(sql, a)]

    def one(self, sql, *a):
        r = self.con.execute(sql, a).fetchone()
        return dict(r) if r else None

    def insert(self, table, row: dict) -> int:
        ks = list(row)
        cur = self.con.execute(f"INSERT INTO {table}({','.join(ks)}) VALUES({','.join('?' * len(ks))})", [row[k] for k in ks])
        return cur.lastrowid

    def get(self, k, default=None):
        r = self.one("SELECT v FROM kv WHERE k=?", k)
        return json.loads(r["v"]) if r else default

    def put(self, k, v):
        self.x("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, json.dumps(v, ensure_ascii=False))

    def event(self, code, text, level="info", job_id=None):
        self.insert("event", {"t": now_iso(), "job_id": job_id, "level": level, "code": code, "text": text})

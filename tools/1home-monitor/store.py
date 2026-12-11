"""SQLite storage for connections and check results.

A connection's URL and token are kept only inside `secret`, Fernet-encrypted
JSON; nothing this module returns except get_secret() contains them.
"""

import json
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

from cryptography.fernet import Fernet

SCHEMA = """
CREATE TABLE IF NOT EXISTS connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,  -- ids are never reused: a late result must not land on a new connection
    name TEXT NOT NULL,
    secret BLOB NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS checks (
    id INTEGER PRIMARY KEY,
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    status TEXT NOT NULL,
    online INTEGER,
    total INTEGER,
    knx TEXT,
    offline_devices TEXT,
    error TEXT,
    overview TEXT
);
CREATE INDEX IF NOT EXISTS checks_by_connection ON checks(connection_id, id);
"""

CHECK_COLUMNS = "id, started_at, finished_at, status, online, total, knx, offline_devices, error"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Store:
    def __init__(self, db_path: str, secret_key: str):
        self._fernet = Fernet(secret_key)
        self._lock = threading.Lock()
        self._db = sqlite3.connect(db_path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA foreign_keys=ON")
        self._db.executescript(SCHEMA)

    def close(self) -> None:
        self._db.close()

    def _encrypt(self, url: str, token: str | None) -> bytes:
        return self._fernet.encrypt(json.dumps({"url": url, "token": token}).encode())

    def _write(self, sql: str, args=()) -> sqlite3.Cursor:
        with self._lock, self._db:
            return self._db.execute(sql, args)

    def add_connection(self, name: str, url: str, token: str | None) -> dict:
        now = _now()
        cur = self._write(
            "INSERT INTO connections (name, secret, created_at, updated_at) VALUES (?, ?, ?, ?)",
            (name, self._encrypt(url, token), now, now),
        )
        return {"id": cur.lastrowid, "name": name}

    def update_connection(self, id: int, name: str | None = None, url: str | None = None,
                          token: str | None = None) -> bool:
        current = self.get_secret(id)
        if current is None:
            return False
        if url is not None or token is not None:
            secret = self._encrypt(url if url is not None else current["url"],
                                   token if token is not None else current["token"])
            self._write("UPDATE connections SET secret = ?, updated_at = ? WHERE id = ?", (secret, _now(), id))
        if name is not None:
            self._write("UPDATE connections SET name = ?, updated_at = ? WHERE id = ?", (name, _now(), id))
        return True

    def delete_connection(self, id: int) -> bool:
        return self._write("DELETE FROM connections WHERE id = ?", (id,)).rowcount > 0

    def connection_ids(self) -> list[int]:
        return [r[0] for r in self._db.execute("SELECT id FROM connections ORDER BY name, id")]

    def get_secret(self, id: int) -> dict | None:
        row = self._db.execute("SELECT secret FROM connections WHERE id = ?", (id,)).fetchone()
        return json.loads(self._fernet.decrypt(row[0])) if row else None

    @staticmethod
    def _check(row: sqlite3.Row) -> dict:
        d = dict(row)
        d["knx"] = json.loads(d["knx"] or "[]")
        d["offline_devices"] = json.loads(d["offline_devices"] or "[]")
        return d

    def list_connections(self) -> list[dict]:
        out = []
        for c in self._db.execute("SELECT id, name FROM connections ORDER BY name, id").fetchall():
            rows = self._db.execute(
                f"SELECT {CHECK_COLUMNS} FROM checks WHERE connection_id = ? ORDER BY id DESC LIMIT 24",
                (c["id"],),
            ).fetchall()
            out.append({
                "id": c["id"],
                "name": c["name"],
                "last": self._check(rows[0]) if rows else None,
                "recent": [r["status"] for r in rows],
            })
        return out

    def record_check(self, connection_id: int, result: dict) -> None:
        # INSERT ... SELECT so a connection deleted mid-check simply records nothing
        self._write(
            """INSERT INTO checks (connection_id, started_at, finished_at, status, online, total,
                                   knx, offline_devices, error, overview)
               SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM connections WHERE id = ?""",
            (result["started_at"], result["finished_at"], result["status"], result.get("online"),
             result.get("total"), json.dumps(result.get("knx") or []),
             json.dumps(result.get("offline_devices") or []), result.get("error"),
             json.dumps(result["overview"]) if result.get("overview") is not None else None,
             connection_id),
        )

    def checks(self, connection_id: int, limit: int = 100) -> list[dict]:
        rows = self._db.execute(
            f"SELECT {CHECK_COLUMNS} FROM checks WHERE connection_id = ? ORDER BY id DESC LIMIT ?",
            (connection_id, limit),
        ).fetchall()
        return [self._check(r) for r in rows]

    def last_overview(self, connection_id: int) -> dict | None:
        row = self._db.execute(
            "SELECT overview FROM checks WHERE connection_id = ? AND overview IS NOT NULL ORDER BY id DESC LIMIT 1",
            (connection_id,),
        ).fetchone()
        return json.loads(row[0]) if row else None

    def prune(self, days: int = 30) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        return self._write("DELETE FROM checks WHERE finished_at < ?", (cutoff,)).rowcount

"""SQLite storage for connections and check results.

A connection's URL and token are kept only inside `secret`, Fernet-encrypted
JSON; nothing this module returns except get_secret() contains them.
"""

import json
import sqlite3
import threading
from datetime import datetime, timedelta, timezone

from cryptography.fernet import Fernet

USERS_SCHEMA = """
CREATE TABLE IF NOT EXISTS monitor_users (
    username TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin', 'viewer', 'limited')),
    salt BLOB NOT NULL,
    password_hash BLOB NOT NULL,
    temporary_until INTEGER
);
"""

SCHEMA = USERS_SCHEMA + """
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
CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS connection_tags (
    connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (connection_id, tag_id)
);
"""

# tags created before the colour picker stored one of six names
LEGACY_COLORS = {"green": "#2e7d46", "blue": "#1c5d99", "purple": "#6b3fa0",
                 "orange": "#b7790a", "red": "#c2362b", "grey": "#5a646a"}

CHECK_COLUMNS = "id, started_at, finished_at, status, online, total, knx, offline_devices, error"
NETWORK_FIELDS = ("resident_internet", "our_router")

# The XLS importer stores ordinary tags without a source column. Share only exact
# known labels (case-insensitive), never a newly added internal label by default.
XLS_TAGS = frozenset({
    "in work", "download issues", "ready for download, offline", "done",
    "not contracted", "occupied", "expecting non-heat changes",
    "fw updated (pushbuttons)", "roller screens",
})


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
        with self._db:
            self._db.execute("BEGIN IMMEDIATE")
            schema = self._db.execute("SELECT sql FROM sqlite_master WHERE name='monitor_users'").fetchone()[0]
            if "'limited'" not in schema:
                # SQLite cannot alter the old role CHECK in place.
                self._db.execute("ALTER TABLE monitor_users RENAME TO monitor_users_old")
                self._db.execute(USERS_SCHEMA)
                self._db.execute("""INSERT INTO monitor_users (username, role, salt, password_hash)
                                    SELECT username, role, salt, password_hash FROM monitor_users_old""")
                self._db.execute("DROP TABLE monitor_users_old")
            user_columns = {row["name"] for row in self._db.execute("PRAGMA table_info(monitor_users)")}
            if "temporary_until" not in user_columns:
                self._db.execute("ALTER TABLE monitor_users ADD COLUMN temporary_until INTEGER")
            columns = {row["name"] for row in self._db.execute("PRAGMA table_info(connections)")}
            for field in NETWORK_FIELDS:
                if field not in columns:
                    self._db.execute(f"ALTER TABLE connections ADD COLUMN {field} INTEGER CHECK ({field} IN (0, 1))")
            for name, hex_color in LEGACY_COLORS.items():
                self._db.execute("UPDATE tags SET color = ? WHERE color = ?", (hex_color, name))

    def close(self) -> None:
        self._db.close()

    def has_users(self) -> bool:
        return self._db.execute("SELECT 1 FROM monitor_users LIMIT 1").fetchone() is not None

    def initialize_users(self, admin: tuple[bytes, bytes], viewer: tuple[bytes, bytes]) -> bool:
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if self.has_users():
                return False
            self._db.executemany(
                "INSERT INTO monitor_users(username, role, salt, password_hash) VALUES (?, ?, ?, ?)",
                [("admin", "admin", *admin), ("pregled", "viewer", *viewer)])
            return True

    def user(self, username: str):
        return self._db.execute(
            "SELECT username, role, salt, password_hash, temporary_until FROM monitor_users WHERE username = ?",
            (username,)).fetchone()

    def additional_admins(self) -> list[dict]:
        return [dict(row) for row in self._db.execute("""
            SELECT username, temporary_until FROM monitor_users
            WHERE role='admin' AND username!='admin' ORDER BY username""")]

    def create_admin(self, username: str, credentials: tuple[bytes, bytes], until: int) -> bool:
        return self._write("""INSERT INTO monitor_users(username, role, salt, password_hash, temporary_until)
                              VALUES (?, 'admin', ?, ?, ?) ON CONFLICT(username) DO NOTHING""",
                           (username, *credentials, until)).rowcount == 1

    def set_admin_password(self, username: str, credentials: tuple[bytes, bytes], until: int | None = None) -> bool:
        return self._write("""UPDATE monitor_users SET salt=?, password_hash=?, temporary_until=?
                              WHERE username=? AND role='admin' AND (username!='admin' OR ? IS NULL)""",
                           (*credentials, until, username, until)).rowcount == 1

    def remove_admin(self, username: str) -> bool:
        return self._write("DELETE FROM monitor_users WHERE username=? AND role='admin' AND username!='admin'",
                           (username,)).rowcount == 1

    def set_status_account(self, credentials: tuple[bytes, bytes] | None) -> None:
        if credentials is None:
            self._write("DELETE FROM monitor_users WHERE username='status' AND role='limited'")
        else:
            self._write("""INSERT INTO monitor_users (username, role, salt, password_hash)
                           VALUES ('status', 'limited', ?, ?)
                           ON CONFLICT(username) DO UPDATE SET
                           salt=excluded.salt, password_hash=excluded.password_hash""", credentials)

    def _encrypt(self, url: str, token: str | None) -> bytes:
        return self._fernet.encrypt(json.dumps({"url": url, "token": token}).encode())

    def _write(self, sql: str, args=()) -> sqlite3.Cursor:
        with self._lock, self._db:
            return self._db.execute(sql, args)

    def add_connection(self, name: str, url: str, token: str | None, *,
                       resident_internet: bool | None = None, our_router: bool | None = None) -> dict:
        now = _now()
        cur = self._write(
            """INSERT INTO connections (name, secret, created_at, updated_at, resident_internet, our_router)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (name, self._encrypt(url, token), now, now, resident_internet, our_router),
        )
        return {"id": cur.lastrowid, "name": name}

    def update_connection(self, id: int, name: str | None = None, url: str | None = None,
                          token: str | None = None, network: dict | None = None) -> bool:
        current = self.get_secret(id)
        if current is None:
            return False
        changes = {field: network[field] for field in NETWORK_FIELDS if network and field in network}
        if name is not None:
            changes["name"] = name
        if url is not None or token is not None:
            secret = self._encrypt(url if url is not None else current["url"],
                                   token if token is not None else current["token"])
            changes["secret"] = secret
        if changes:
            changes["updated_at"] = _now()
            fields = ", ".join(f"{key} = ?" for key in changes)
            with self._lock, self._db:
                self._db.execute(f"UPDATE connections SET {fields} WHERE id = ?", (*changes.values(), id))
                if "secret" in changes:
                    self._db.execute("DELETE FROM checks WHERE connection_id = ?", (id,))
        return True

    def delete_connection(self, id: int) -> bool:
        return self._write("DELETE FROM connections WHERE id = ?", (id,)).rowcount > 0

    def connection_ids(self) -> list[int]:
        return [r[0] for r in self._db.execute("SELECT id FROM connections ORDER BY name, id")]

    def get_secret(self, id: int) -> dict | None:
        found = self.get_secret_versioned(id)
        return found[0] if found else None

    def get_secret_versioned(self, id: int) -> tuple[dict, bytes] | None:
        """The secret plus its encrypted blob; Fernet output differs on every write, so the blob is a version."""
        row = self._db.execute("SELECT secret FROM connections WHERE id = ?", (id,)).fetchone()
        return (json.loads(self._fernet.decrypt(row[0])), row[0]) if row else None

    @staticmethod
    def _check(row: sqlite3.Row) -> dict:
        d = dict(row)
        d["knx"] = json.loads(d["knx"] or "[]")
        d["offline_devices"] = json.loads(d["offline_devices"] or "[]")
        return d

    @staticmethod
    def _flat(row):
        return {"id": row["id"], "name": row["name"],
                **{k: bool(row[k]) if row[k] is not None else None for k in NETWORK_FIELDS}}

    def availability(self) -> dict:
        """One restricted snapshot. Do not fetch logs, overview or individual devices."""
        tags = [t for t in self.list_tags() if t["name"].casefold() in XLS_TAGS]
        allowed = {t["id"] for t in tags}
        flats = {}
        for row in self._db.execute("""
            SELECT id, name, resident_internet, our_router,
              (SELECT status FROM checks WHERE connection_id = c.id ORDER BY id DESC LIMIT 1) AS state
            FROM connections c ORDER BY name, id"""):
            state = row["state"]
            online = True if state in ("ok", "degraded", "empty") else False if state == "offline" else None
            flats[row["id"]] = {**self._flat(row), "online": online, "tags": []}
        for cid, tid in self._db.execute("SELECT connection_id, tag_id FROM connection_tags ORDER BY tag_id"):
            if tid in allowed and cid in flats:
                flats[cid]["tags"].append(tid)
        return {"connections": list(flats.values()), "tags": tags}

    def list_connections(self) -> list[dict]:
        out = []
        for c in self._db.execute("SELECT id, name, resident_internet, our_router FROM connections ORDER BY name, id").fetchall():
            rows = self._db.execute(
                f"SELECT {CHECK_COLUMNS} FROM checks WHERE connection_id = ? ORDER BY id DESC LIMIT 24",
                (c["id"],),
            ).fetchall()
            tags = self._db.execute(
                """SELECT t.id FROM connection_tags ct JOIN tags t ON t.id = ct.tag_id
                   WHERE ct.connection_id = ? ORDER BY t.name, t.id""", (c["id"],)).fetchall()
            out.append({
                **self._flat(c),
                "tags": [t[0] for t in tags],
                "last": self._check(rows[0]) if rows else None,
                "recent": [r["status"] for r in rows],
            })
        return out

    def record_check(self, connection_id: int, result: dict, version: bytes | None = None) -> bool:
        # INSERT ... SELECT so a connection deleted mid-check, or whose URL/key changed (version), records nothing
        return self._write(
            """INSERT INTO checks (connection_id, started_at, finished_at, status, online, total,
                                   knx, offline_devices, error, overview)
               SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM connections WHERE id = ? AND (? IS NULL OR secret = ?)""",
            (result["started_at"], result["finished_at"], result["status"], result.get("online"),
             result.get("total"), json.dumps(result.get("knx") or []),
             json.dumps(result.get("offline_devices") or []), result.get("error"),
             json.dumps(result["overview"]) if result.get("overview") is not None else None,
             connection_id, version, version),
        ).rowcount > 0

    def checks(self, connection_id: int, limit: int = 100) -> list[dict]:
        rows = self._db.execute(
            f"SELECT {CHECK_COLUMNS} FROM checks WHERE connection_id = ? ORDER BY id DESC LIMIT ?",
            (connection_id, limit),
        ).fetchall()
        return [self._check(r) for r in rows]

    def last_overview(self, connection_id: int) -> tuple[dict, str] | None:
        # An empty server may return no overview. It still supersedes older data.
        row = self._db.execute(
            """SELECT overview, finished_at FROM checks
               WHERE connection_id = ? AND (overview IS NOT NULL OR status = 'empty')
               ORDER BY id DESC LIMIT 1""",
            (connection_id,),
        ).fetchone()
        return (json.loads(row["overview"]), row["finished_at"]) if row and row["overview"] is not None else None

    def prune(self, days: int = 30) -> int:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        return self._write("DELETE FROM checks WHERE finished_at < ?", (cutoff,)).rowcount

    def list_tags(self) -> list[dict]:
        return [dict(r) for r in self._db.execute("SELECT id, name, color FROM tags ORDER BY name, id")]

    def _name_taken(self, name: str, except_id: int | None = None) -> bool:
        # casefold in Python: SQLite NOCASE folds only ASCII, and tag names are Croatian
        return any(r[1].casefold() == name.casefold() and r[0] != except_id
                   for r in self._db.execute("SELECT id, name FROM tags"))

    def add_tag(self, name: str, color: str) -> dict:
        with self._lock, self._db:
            if self._name_taken(name):
                raise ValueError("duplicate tag name")
            cur = self._db.execute("INSERT INTO tags (name, color) VALUES (?, ?)", (name, color))
        return {"id": cur.lastrowid, "name": name, "color": color}

    def update_tag(self, id: int, name: str | None = None, color: str | None = None) -> bool:
        with self._lock, self._db:
            if self._db.execute("SELECT 1 FROM tags WHERE id = ?", (id,)).fetchone() is None:
                return False
            if name is not None:
                if self._name_taken(name, except_id=id):
                    raise ValueError("duplicate tag name")
                self._db.execute("UPDATE tags SET name = ? WHERE id = ?", (name, id))
            if color is not None:
                self._db.execute("UPDATE tags SET color = ? WHERE id = ?", (color, id))
        return True

    def delete_tag(self, id: int) -> bool:
        return self._write("DELETE FROM tags WHERE id = ?", (id,)).rowcount > 0

    def tag_connection(self, connection_id: int, tag_id: int, on: bool) -> bool:
        with self._lock, self._db:
            known = self._db.execute(
                "SELECT (SELECT 1 FROM connections WHERE id = ?) AND (SELECT 1 FROM tags WHERE id = ?)",
                (connection_id, tag_id)).fetchone()[0]
            if not known:
                return False
            sql = ("INSERT OR IGNORE INTO connection_tags (connection_id, tag_id) VALUES (?, ?)" if on
                   else "DELETE FROM connection_tags WHERE connection_id = ? AND tag_id = ?")
            self._db.execute(sql, (connection_id, tag_id))
        return True

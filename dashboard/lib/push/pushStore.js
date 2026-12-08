const { createHash } = require("node:crypto");

const sha256 = value => createHash("sha256").update(String(value)).digest("hex");
const deviceId = token => sha256(token).slice(0, 16);
const sessionHash = sessionId => sha256(sessionId);

const MAX_DEVICES = 10;
const DEFAULT_FILTER =() => ({ enabled: false, types: [], maxPriority: null, notifyNormal: false });
const toFilter = row => ({
  enabled: Boolean(row.enabled), types: JSON.parse(row.types),
  maxPriority: row.max_priority, notifyNormal: Boolean(row.notify_normal),
});

class PushStore {
  #db;

  constructor(database) { this.#db = database; }

  registerDevice({ token, username, sessionHash: session = null, label = "", notificationsAllowed = true, origin = "", now = Date.now() }) {
    const at = new Date(now).toISOString();
    this.#db.transaction(() => {
      this.#db.prepare(`
        INSERT INTO dashboard_push_devices (token, username, session_hash, label, notifications_allowed, registered_at, last_seen_at, origin)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (token) DO UPDATE SET username = excluded.username, session_hash = excluded.session_hash,
          label = excluded.label, notifications_allowed = excluded.notifications_allowed, last_seen_at = excluded.last_seen_at,
          origin = excluded.origin
      `).run(token, username, session, label, Number(notificationsAllowed === true), at, at, origin);
      // At most MAX_DEVICES per user: the registering phone plus the most recently seen others.
      this.#db.prepare(`
        DELETE FROM dashboard_push_devices WHERE token IN (
          SELECT token FROM dashboard_push_devices WHERE username = ? AND token <> ?
          ORDER BY last_seen_at DESC, token DESC LIMIT -1 OFFSET ?)
      `).run(username, token, MAX_DEVICES - 1);
    });
    return { id: deviceId(token) };
  }

  // The token is never returned; devices are identified by deviceId(token).
  listDevices(username) {
    const rows = username === undefined
      ? this.#db.prepare("SELECT * FROM dashboard_push_devices ORDER BY registered_at, token").all()
      : this.#db.prepare("SELECT * FROM dashboard_push_devices WHERE username = ? ORDER BY registered_at, token").all(username);
    return rows.map(row => ({
      id: deviceId(row.token), username: row.username, label: row.label,
      notificationsAllowed: Boolean(row.notifications_allowed), registeredAt: row.registered_at, lastSeenAt: row.last_seen_at,
    }));
  }

  tokensFor(username) {
    return this.#db.prepare("SELECT token FROM dashboard_push_devices WHERE username = ? ORDER BY registered_at, token")
      .all(username).map(row => row.token);
  }

  // The phone's server address ("" from an older app), or null when the token is not this user's phone.
  originFor(username, token) {
    return this.#db.prepare("SELECT origin FROM dashboard_push_devices WHERE token = ? AND username = ?").get(token, username)?.origin ?? null;
  }

  removeDevice(id, username) {
    return this.#db.transaction(() => {
      const row = this.#db.prepare("SELECT token, username FROM dashboard_push_devices").all()
        .find(device => deviceId(device.token) === id && (username === undefined || device.username === username));
      if (!row) return false;
      this.removeToken(row.token);
      return true;
    });
  }

  removeToken(token) { this.#db.prepare("DELETE FROM dashboard_push_devices WHERE token = ?").run(token); }

  removeSession(hash) { return Number(this.#db.prepare("DELETE FROM dashboard_push_devices WHERE session_hash = ?").run(hash).changes); }

  // Signs the user's phones out but keeps their filter for the next sign-in.
  removeDevicesOf(username) { this.#db.prepare("DELETE FROM dashboard_push_devices WHERE username = ?").run(username); }

  removeUser(username) {
    this.#db.transaction(() => {
      this.#db.prepare("DELETE FROM dashboard_push_devices WHERE username = ?").run(username);
      this.#db.prepare("DELETE FROM dashboard_push_filters WHERE username = ?").run(username);
    });
  }

  // At start: an account removed outside the app (e.g. a changed DASHBOARD_ADMIN_USER) loses its phones and filter.
  removeUnknownUsers(isKnown) {
    this.#db.transaction(() => {
      const names = this.#db.prepare("SELECT username FROM dashboard_push_devices UNION SELECT username FROM dashboard_push_filters").all();
      for (const { username } of names) if (!isKnown(username)) this.removeUser(username);
    });
  }

  renameUser(from, to) {
    this.#db.transaction(() => {
      this.#db.prepare("UPDATE dashboard_push_devices SET username = ? WHERE username = ?").run(to, from);
      this.#db.prepare("UPDATE dashboard_push_filters SET username = ? WHERE username = ?").run(to, from);
    });
  }

  getFilter(username) {
    const row = this.#db.prepare("SELECT * FROM dashboard_push_filters WHERE username = ?").get(username);
    return row ? toFilter(row) : DEFAULT_FILTER();
  }

  saveFilter(username, { enabled, types, maxPriority, notifyNormal }) {
    this.#db.prepare(`
      INSERT INTO dashboard_push_filters (username, enabled, types, max_priority, notify_normal) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (username) DO UPDATE SET enabled = excluded.enabled, types = excluded.types,
        max_priority = excluded.max_priority, notify_normal = excluded.notify_normal
    `).run(username, Number(enabled === true), JSON.stringify(types ?? []), maxPriority ?? null, Number(notifyNormal === true));
  }

  subscribers() {
    return this.#db.prepare(`
      SELECT f.* FROM dashboard_push_filters f
      WHERE f.enabled = 1 AND EXISTS (SELECT 1 FROM dashboard_push_devices d WHERE d.username = f.username)
      ORDER BY f.username
    `).all().map(row => ({ username: row.username, filter: toFilter(row) }));
  }
}

module.exports = { PushStore, deviceId, sessionHash };

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync, backup } = require("node:sqlite");

class DashboardDatabase {
  #db;
  #transactionActive = false;
  #afterCommit = [];

  constructor(filename) {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    try { fs.closeSync(fs.openSync(filename, "wx", 0o600)); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    this.#db = new DatabaseSync(filename, { timeout: 5000 });
    try {
      this.#db.exec("PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;");
      this.transaction(() => {
        const { application_id: application } = this.#db.prepare("PRAGMA application_id").get();
        const { user_version: version } = this.#db.prepare("PRAGMA user_version").get();
        if (application === 0 && version === 0 && !this.#db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get()) {
          this.#db.exec(fs.readFileSync(path.join(__dirname, "dashboardSchema.sql"), "utf8"));
          return;
        }
        if (application !== 1229935684 || ![1, 2, 3, 4, 5, 6].includes(version)) {
          throw new Error("DASHBOARD_DB_FILE nije podržana baza dashboarda.");
        }
        if (version === 1) {
          this.#db.exec(`
            ALTER TABLE dashboard_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0
              CHECK (must_change_password IN (0, 1));
          `);
        }
        if (version < 3) {
          this.#db.exec(`
            ALTER TABLE dashboard_room_grants ADD COLUMN can_write INTEGER NOT NULL DEFAULT 0 CHECK (can_write IN (0, 1));
          `);
        }
        if (version < 4) {
          this.#db.exec(`
            ALTER TABLE dashboard_users ADD COLUMN can_edit_device_settings INTEGER NOT NULL DEFAULT 0
              CHECK (can_edit_device_settings IN (0, 1));
            PRAGMA user_version = 4;
          `);
        }
        if (version < 5) {
          // No FK to dashboard_users: saveUsers() deletes and reinserts every user.
          this.#db.exec(`
            CREATE TABLE dashboard_push_devices (
              token TEXT PRIMARY KEY,
              username TEXT NOT NULL,
              session_hash TEXT,
              label TEXT NOT NULL DEFAULT '',
              notifications_allowed INTEGER NOT NULL DEFAULT 1 CHECK (notifications_allowed IN (0, 1)),
              registered_at TEXT NOT NULL,
              last_seen_at TEXT NOT NULL
            ) STRICT;
            CREATE INDEX dashboard_push_devices_username ON dashboard_push_devices (username);
            CREATE INDEX dashboard_push_devices_session ON dashboard_push_devices (session_hash);
            CREATE TABLE dashboard_push_filters (
              username TEXT PRIMARY KEY,
              enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
              types TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(types)),
              max_priority INTEGER CHECK (max_priority IS NULL OR max_priority BETWEEN 0 AND 1000),
              notify_normal INTEGER NOT NULL DEFAULT 0 CHECK (notify_normal IN (0, 1))
            ) STRICT;
            PRAGMA user_version = 5;
          `);
        }
        if (version < 6) {
          // The server address the phone uses, sent back with each alarm so a tap opens the right building.
          this.#db.exec(`
            ALTER TABLE dashboard_push_devices ADD COLUMN origin TEXT NOT NULL DEFAULT '';
            PRAGMA user_version = 6;
          `);
        }
      });
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() { this.#db.close(); }

  // Online copy of the whole database, consistent even while it is in use.
  backup(destination) { return backup(this.#db, destination); }

  // Prepared statement for stores that own their tables (PushStore).
  prepare(sql) { return this.#db.prepare(sql); }

  transaction(operation) {
    if (this.#transactionActive) return operation();
    this.#db.exec("BEGIN IMMEDIATE");
    this.#transactionActive = true;
    this.#afterCommit = [];
    let result;
    try {
      result = operation();
      this.#db.exec("COMMIT");
    } catch (error) {
      try { this.#db.exec("ROLLBACK"); } catch { /* SQLite may already have rolled back the transaction. */ }
      throw error;
    } finally {
      this.#transactionActive = false;
    }
    for (const update of this.#afterCommit) update();
    return result;
  }

  // Memory that mirrors the database changes here: COMMIT itself can fail (e.g. a locked file).
  onCommit(update) {
    if (this.#transactionActive) this.#afterCommit.push(update);
    else update();
  }

  readDocument(name) {
    const row = this.#db.prepare("SELECT document FROM dashboard_documents WHERE name = ?").get(name);
    return row && JSON.parse(row.document);
  }

  saveDocument(name, document) {
    this.#db.prepare(`
      INSERT INTO dashboard_documents (name, document) VALUES (?, ?)
      ON CONFLICT (name) DO UPDATE SET document = excluded.document
    `).run(name, JSON.stringify(document));
  }

  readWidgets() {
    return this.#db.prepare("SELECT definition FROM dashboard_widgets ORDER BY position").all().map(row => JSON.parse(row.definition));
  }

  saveWidgets(widgets) {
    this.transaction(() => {
      this.#db.exec("DELETE FROM dashboard_widgets");
      const insert = this.#db.prepare("INSERT INTO dashboard_widgets (id, position, definition) VALUES (?, ?, ?)");
      widgets.forEach((widget, position) => insert.run(String(widget.id).trim(), position, JSON.stringify(widget)));
    });
  }

  readConfiguration() {
    return {
      widgets: this.readWidgets(),
      deviceWidgets: this.readDocument("devices"),
      metadata: this.readDocument("metadata"),
      dashboardSettings: this.readDocument("settings"),
    };
  }

  saveConfiguration({ widgets, deviceWidgets, metadata, dashboardSettings }) {
    this.transaction(() => {
      this.saveWidgets(widgets);
      this.saveDocument("devices", deviceWidgets);
      this.saveDocument("metadata", metadata);
      this.saveDocument("settings", dashboardSettings);
    });
  }

  replaceConfiguration(configuration, previousSettings) {
    return this.transaction(() => {
      const id = randomUUID();
      const previous = { ...this.readConfiguration(), dashboardSettings: previousSettings };
      this.#db.prepare("INSERT INTO dashboard_backups VALUES (?, ?, ?)").run(id, new Date().toISOString(), JSON.stringify(previous));
      // Each backup is a full configuration copy; keep the newest ten.
      this.#db.exec("DELETE FROM dashboard_backups WHERE id NOT IN (SELECT id FROM dashboard_backups ORDER BY created_at DESC, rowid DESC LIMIT 10)");
      this.saveConfiguration(configuration);
      return id;
    });
  }

  readBackup(id) {
    const row = this.#db.prepare("SELECT created_at, configuration FROM dashboard_backups WHERE id = ?").get(id);
    return row && { exportedAt: row.created_at, ...JSON.parse(row.configuration) };
  }

  readUsers() {
    if (!this.readDocument("usersInitialized")) return undefined;
    const users = new Map(this.#db.prepare("SELECT * FROM dashboard_users ORDER BY username").all().map(row => [
      row.username, {
        username: row.username, passwordHash: row.password_hash, roomIds: row.all_rooms ? null : [],
        writeRoomIds: [], mustChangePassword: Boolean(row.must_change_password),
        canEditDeviceSettings: Boolean(row.can_edit_device_settings),
      },
    ]));
    for (const { username, room_id, can_write } of this.#db.prepare("SELECT * FROM dashboard_room_grants ORDER BY room_id").all()) {
      const user = users.get(username);
      user.roomIds?.push(room_id);
      if (can_write) user.writeRoomIds.push(room_id);
    }
    return [...users.values()];
  }

  saveUsers(users) {
    this.transaction(() => {
      this.#db.exec("DELETE FROM dashboard_users");
      const insertUser = this.#db.prepare(`
        INSERT INTO dashboard_users (username, password_hash, all_rooms, must_change_password, can_edit_device_settings)
        VALUES (?, ?, ?, ?, ?)
      `);
      const insertGrant = this.#db.prepare("INSERT INTO dashboard_room_grants (username, room_id, can_write) VALUES (?, ?, ?)");
      for (const { username, passwordHash, roomIds, writeRoomIds, mustChangePassword, canEditDeviceSettings } of users) {
        insertUser.run(username, passwordHash, Number(roomIds === null), Number(mustChangePassword === true), Number(canEditDeviceSettings === true));
        const writable = new Set(writeRoomIds);
        for (const id of new Set(roomIds ?? writeRoomIds)) insertGrant.run(username, id, Number(writable.has(id)));
      }
      this.saveDocument("usersInitialized", true);
    });
  }
}

module.exports = { DashboardDatabase };

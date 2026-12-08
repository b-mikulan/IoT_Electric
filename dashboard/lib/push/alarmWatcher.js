// Detects controller alarm transitions (raised / back to normal) by polling.
const MAX_PAGES = 100;

// Shared by the update path and the resync diff; the startup baseline never calls it.
// An unknown alarm already back in normal (3) was raised and cleared between two reads.
function transition(prev, state) {
  if (state === 1 && prev !== 1) return "raised";
  if (state === 3 && prev !== 3) return prev === undefined ? "raised" : "normal";
  return null;
}

class AlarmWatcher {
  constructor({ telemetry, controllerWork = fn => fn(), intervalMs = 15000, isActive = () => true, onEvents, log = console }) {
    Object.assign(this, { telemetry, controllerWork, intervalMs, isActive, onEvents, log });
    this.states = null; // Map(id -> state); null means a new baseline is needed
    this.lastUpdate = null;
    this.resync = false; // states are kept but must be checked against a full read
    this.running = false;
    this.stopped = true;
    this.timer = null;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = async () => {
      await this.tick();
      if (!this.stopped) this.timer = setTimeout(loop, this.intervalMs).unref();
    };
    this.timer = setTimeout(loop, 0).unref();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
  }

  async readAll(read) {
    const rows = [];
    let moreDataRef;
    let page;
    let pages = 0;
    do {
      if (++pages > MAX_PAGES) throw new Error(`more than ${MAX_PAGES} pages of alarms`);
      page = await this.controllerWork(() => read(moreDataRef));
      if (page.needsRefresh) return { needsRefresh: true, rows };
      rows.push(...page.rows);
      moreDataRef = page.moreDataRef;
    } while (page.moreDataAvailable);
    return { rows, lastUpdate: page.lastUpdate };
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      if (!this.isActive()) { this.states = null; this.resync = false; return; }
      if (!this.states || this.resync) {
        const r = await this.readAll(ref => this.telemetry.query("alarms", { moreDataRef: ref }));
        this.scanPaused = false;
        if (r.needsRefresh) return;
        const old = this.states;
        this.states = new Map(r.rows.map(a => [a.id, Number(a.state)]));
        this.lastUpdate = r.lastUpdate;
        this.resync = false;
        if (!old) return; // startup baseline: nothing is sent
        const events = this.apply(r.rows, old);
        if (events.length) await this.onEvents(events);
        return;
      }
      const r = await this.readAll(ref => this.telemetry.alarmUpdates({ lastUpdate: this.lastUpdate, moreDataRef: ref }));
      this.scanPaused = false;
      if (r.needsRefresh) { this.startResync("controller requested refresh"); return; }
      const events = this.apply(r.rows, this.states);
      this.lastUpdate = r.lastUpdate;
      if (events.length) await this.onEvents(events);
    } catch (error) {
      // A catalog scan only defers reading: keep the known states and resume from lastUpdate afterwards.
      if (error?.code === "CATALOG_SCAN_ACTIVE") {
        if (!this.scanPaused) this.log.warn("Alarm watcher: paused while the catalog scan runs");
        this.scanPaused = true;
        return;
      }
      if (this.states) this.startResync(error.message);
      else this.log.warn(`Alarm watcher: ${error.message}`);
    } finally {
      this.running = false;
    }
  }

  // Applies the rows to states in order and returns the transitions found.
  apply(rows, states) {
    const events = [];
    for (const alarm of rows) {
      const state = Number(alarm.state);
      const kind = transition(states.get(alarm.id), state);
      if (kind) events.push({ kind, alarm });
      states.set(alarm.id, state);
    }
    return events;
  }

  // Keeps the known states so alarms raised around an error are still reported after the resync.
  startResync(reason) {
    if (!this.resync) this.log.warn(`Alarm watcher: ${reason}, resyncing`);
    this.resync = true;
  }
}

module.exports = { AlarmWatcher };

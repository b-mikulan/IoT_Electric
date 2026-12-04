// Detects controller alarm transitions (raised / back to normal) by polling.
class AlarmWatcher {
  constructor({ telemetry, controllerWork = fn => fn(), intervalMs = 15000, isActive = () => true, onEvents, log = console }) {
    Object.assign(this, { telemetry, controllerWork, intervalMs, isActive, onEvents, log });
    this.states = null; // Map(id -> state); null means a new baseline is needed
    this.lastUpdate = null;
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
    do {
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
      if (!this.isActive()) { this.states = null; return; }
      if (!this.states) {
        const r = await this.readAll(ref => this.telemetry.query("alarms", { moreDataRef: ref }));
        this.scanPaused = false;
        if (r.needsRefresh) return;
        this.states = new Map(r.rows.map(a => [a.id, Number(a.state)]));
        this.lastUpdate = r.lastUpdate;
        return;
      }
      const r = await this.readAll(ref => this.telemetry.alarmUpdates({ lastUpdate: this.lastUpdate, moreDataRef: ref }));
      this.scanPaused = false;
      if (r.needsRefresh) { this.states = null; this.log.warn("Alarm watcher: controller requested refresh, rebaselining"); return; }
      const events = [];
      for (const alarm of r.rows) {
        const state = Number(alarm.state);
        const prev = this.states.get(alarm.id);
        if (state === 1 && prev !== 1) events.push({ kind: "raised", alarm });
        else if (state === 3 && prev !== 3 && prev !== undefined) events.push({ kind: "normal", alarm });
        this.states.set(alarm.id, state);
      }
      this.lastUpdate = r.lastUpdate;
      if (events.length) await this.onEvents(events);
    } catch (error) {
      // A catalog scan only defers reading: keep the known states and resume from lastUpdate afterwards.
      if (error?.code === "CATALOG_SCAN_ACTIVE") {
        if (!this.scanPaused) this.log.warn("Alarm watcher: paused while the catalog scan runs");
        this.scanPaused = true;
        return;
      }
      this.states = null;
      this.log.warn(`Alarm watcher: ${error.message}`);
    } finally {
      this.running = false;
    }
  }
}

module.exports = { AlarmWatcher };

// Filters alarm events per subscriber, throttles them and sends FCM pushes.
const ALARM_COOLDOWN_MS = 600000;
const USER_INTERVAL_MS = 60000;
const SUMMARY_THRESHOLD = 3;
const MAX_BODY = 1000;
const PATH = "/trends.html#alarmi";

function matchesFilter(filter, event) {
  if (event.kind === "normal" && !filter.notifyNormal) return false;
  if (filter.types?.length && !filter.types.includes(event.alarm.type)) return false;
  return filter.maxPriority == null || Number(event.alarm.priority) <= filter.maxPriority;
}

// Croatian plural: 1, 21… / 2–4, 22–24… / everything else, with 11–14 in the last group.
function plural(n, one, few, many) {
  const d = n % 10;
  const dd = n % 100;
  if (d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14)) return `${n} ${few}`;
  if (d === 1 && dd !== 11) return `${n} ${one}`;
  return `${n} ${many}`;
}

function summaryTitle(events) {
  const raised = events.filter(e => e.kind === "raised").length;
  const normal = events.length - raised;
  const raisedPart = plural(raised, "novi alarm", "nova alarma", "novih alarma");
  if (!normal) return raisedPart;
  if (!raised) return `${plural(normal, "alarm vraćen", "alarma vraćena", "alarma vraćeno")} u normalu`;
  return `${raisedPart}, ${normal} u normalu`;
}

const text = ({ message, source }) => [message, source].filter(Boolean).join(" — ");
const heading = ({ kind, alarm }) => (kind === "normal" ? `Normalizirano: ${alarm.type}` : `Alarm: ${alarm.type} (P${alarm.priority})`);

function formatMessage(events) {
  // Most urgent: a new alarm before a return to normal, then the lowest priority, then the earliest.
  // Listed lines follow the same order, so a collapsed notification shows the headline event first.
  const rank = e => (e.kind === "raised" ? 0 : 1e9) + Number(e.alarm.priority);
  const ordered = [...events].sort((a, b) => rank(a) - rank(b));
  const urgent = ordered[0];
  const many = events.length > SUMMARY_THRESHOLD;
  const title = many ? summaryTitle(events) : heading(urgent);
  const body = events.length === 1 ? text(urgent.alarm)
    : many ? `${heading(urgent)}: ${text(urgent.alarm)}`
      : ordered.map(e => `${heading(e)}: ${text(e.alarm)}`).join("\n");
  return { title, body: body.slice(0, MAX_BODY), path: PATH };
}

class PushDispatcher {
  constructor({ store, sender, now = Date.now, log = console }) {
    Object.assign(this, { store, sender, now, log });
    this.seen = new Map(); // `${user}|${kind}:${id}` -> last queued time
    this.users = new Map(); // username -> { queue, retry, lastSent }
    this.flushing = false;
  }

  state(username) {
    if (!this.users.has(username)) this.users.set(username, { queue: [], retry: null, lastSent: -Infinity });
    return this.users.get(username);
  }

  handle(events) {
    try {
      const t = this.now();
      for (const [key, at] of this.seen) if (t - at >= ALARM_COOLDOWN_MS) this.seen.delete(key);
      for (const { username, filter } of this.store.subscribers()) {
        if (!filter?.enabled) continue;
        for (const event of events) {
          if (!matchesFilter(filter, event)) continue;
          const key = `${username}|${event.kind}:${event.alarm.id}`;
          if (this.seen.has(key)) continue;
          this.seen.set(key, t);
          this.state(username).queue.push(event);
        }
      }
    } catch (err) {
      this.log.error?.("push dispatch failed", err);
    }
  }

  // Returns the tokens that failed with a retryable error and the number sent.
  // Failures are logged by outcome only: never the token, key or JWT.
  async deliver(username, message, tokens) {
    const retry = [];
    let sent = 0;
    for (const token of tokens) {
      // A phone removed while an earlier one was being sent to gets nothing.
      const origin = this.store.originFor(username, token);
      if (origin === null) continue;
      let r;
      let outcome;
      try {
        r = await this.sender.send(token, origin ? { ...message, origin } : message);
      } catch {
        r = { ok: false, invalidToken: false, retry: true };
        outcome = "sender error";
      }
      if (r.ok) { sent += 1; continue; }
      if (r.invalidToken) this.store.removeToken(token);
      else if (r.retry) retry.push(token);
      outcome ??= r.invalidToken ? "invalid token removed" : r.retry ? "temporary failure" : "rejected";
      this.log.warn?.(`push to ${username} failed: ${outcome}`);
    }
    return { retry, sent };
  }

  async flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      // Re-checked here: the user or the admin may have changed the filter or removed phones since handle().
      const filters = new Map(this.store.subscribers().filter(s => s.filter?.enabled).map(s => [s.username, s.filter]));
      for (const [username, st] of this.users) {
        const filter = filters.get(username);
        if (!filter) { st.queue = []; st.retry = null; continue; }
        if (this.now() - st.lastSent < USER_INTERVAL_MS) continue;
        st.queue = st.queue.filter(event => matchesFilter(filter, event));
        if (st.retry) st.retry.events = st.retry.events.filter(event => matchesFilter(filter, event));
        if (st.retry && !st.retry.events.length) st.retry = null;
        const batch = st.retry || (st.queue.length ? { events: st.queue, tokens: null, retried: false } : null);
        if (!batch) continue;
        if (batch === st.retry) st.retry = null;
        else st.queue = [];
        st.lastSent = this.now();
        const current = this.store.tokensFor(username);
        const tokens = batch.tokens ? batch.tokens.filter(token => current.includes(token)) : current;
        const { retry: failed } = await this.deliver(username, formatMessage(batch.events), tokens);
        if (failed.length && !batch.retried) st.retry = { events: batch.events, tokens: failed, retried: true };
        else if (failed.length) this.log.warn?.(`push to ${username} failed twice, dropped`);
      }
    } finally {
      this.flushing = false;
    }
  }

  async sendTest(username) {
    const message = { title: "Probna obavijest", body: "Obavijesti s ovog servera stižu na ovaj telefon.", path: PATH };
    const tokens = this.store.tokensFor(username);
    const { sent } = await this.deliver(username, message, tokens);
    return { sent, total: tokens.length };
  }
}

module.exports = { PushDispatcher, matchesFilter, formatMessage, ALARM_COOLDOWN_MS, USER_INTERVAL_MS, SUMMARY_THRESHOLD };

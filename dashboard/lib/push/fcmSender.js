// Sends FCM HTTP v1 messages using a service-account JWT; no external dependencies.
const crypto = require("node:crypto");
const fs = require("node:fs");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const RETRY = { ok: false, invalidToken: false, retry: true };

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

function missingFields(credentials) {
  return ["project_id", "client_email", "private_key"].filter((k) => typeof credentials?.[k] !== "string" || !credentials[k]);
}

class FcmSender {
  constructor({ credentials, fetchImpl = fetch, now = Date.now, timeoutMs = 10000 }) {
    const missing = missingFields(credentials);
    if (missing.length) throw new Error(`FCM credentials are missing: ${missing.join(", ")}`);
    try { crypto.createPrivateKey(credentials.private_key); }
    catch { throw new Error("FCM credentials private_key is not a usable private key"); }
    this.credentials = credentials;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.cached = null; // { promise, expiresAt }
  }

  static fromFile(file) {
    let credentials;
    try {
      credentials = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      throw new Error("FCM credentials file cannot be read or is not valid JSON");
    }
    return new FcmSender({ credentials });
  }

  assertion() {
    const iat = Math.floor(this.now() / 1000);
    const input = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
      iss: this.credentials.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600
    })}`;
    const signature = crypto.createSign("RSA-SHA256").update(input).sign(this.credentials.private_key);
    return `${input}.${signature.toString("base64url")}`;
  }

  async requestToken() {
    const res = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: this.assertion() }).toString()
    });
    if (res.status !== 200) throw new Error(`OAuth token request failed with status ${res.status}`);
    const data = await res.json();
    if (!data?.access_token) throw new Error("OAuth token response has no access_token");
    return { accessToken: data.access_token, expiresAt: this.now() + (Number(data.expires_in || 0) - 60) * 1000 };
  }

  // The promise is cached so concurrent sends share one request; failures are dropped.
  accessToken() {
    if (!this.cached || this.cached.expiresAt <= this.now()) {
      const entry = { expiresAt: Infinity };
      entry.promise = this.requestToken().then((t) => {
        entry.expiresAt = t.expiresAt;
        return t.accessToken;
      }, (err) => {
        if (this.cached === entry) this.cached = null;
        throw err;
      });
      this.cached = entry;
    }
    return this.cached.promise;
  }

  async post(token, { title, body, path, origin }) {
    const accessToken = await this.accessToken();
    return this.fetchImpl(`https://fcm.googleapis.com/v1/projects/${this.credentials.project_id}/messages:send`, {
      method: "POST",
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          data: { path, ...(origin && { origin }) },
          android: { priority: "HIGH", notification: { channel_id: "alarms" } }
        }
      })
    });
  }

  async send(token, message) {
    try {
      let res = await this.post(token, message);
      if (res.status === 401) {
        this.cached = null;
        res = await this.post(token, message);
        if (res.status === 401) return { ok: false, invalidToken: false, retry: false };
      }
      if (res.status === 200) return { ok: true };
      if (res.status === 404) return { ok: false, invalidToken: true, retry: false };
      if (res.status === 400) {
        // Only a 400 that names the token removes it; any other INVALID_ARGUMENT drops this message only.
        const error = (await res.json().catch(() => null))?.error;
        const details = Array.isArray(error?.details) ? error.details : [];
        const invalid = details.some((d) => d?.errorCode === "UNREGISTERED"
          || (Array.isArray(d?.fieldViolations) && d.fieldViolations.some((v) => v?.field === "message.token")))
          || /registration token/i.test(String(error?.message ?? ""));
        return { ok: false, invalidToken: invalid, retry: false };
      }
      if (res.status === 429 || res.status >= 500) return RETRY;
      return { ok: false, invalidToken: false, retry: false };
    } catch {
      return RETRY;
    }
  }
}

module.exports = { FcmSender };

# Known issues left open

Open findings from the repository audit of 2026-11-16 and subsequent release
reviews. Each entry describes the behaviour, its impact and a possible fix.

## 1. Trends and alarms are not limited by room

- **Where:** `dashboard/app.js` (`/api/history/catalog`, `/api/history/query`,
  `/api/history/browse`, `/api/alarms/query`) and the `viewerEndpoints` /
  `userPostEndpoints` lists in `dashboard/lib/auth/dashboardAuth.js`.
- **Behaviour:** Live values, device cards, refresh and commands respect a
  regular user's assigned rooms. The four trend and alarm routes do not look at
  rooms, so any logged-in user can list every trend, query any trend by ID,
  browse the controller's container tree and read every alarm.
- **Alarm push:** Phone notifications are not limited by room either. Every
  user who turns them on gets building-wide alarms, including the alarm text,
  and that text passes through Google's FCM servers to each subscribed phone.
- **Decision:** Accepted. All dashboard users may see building-wide history and
  alarms; this is read-only data and not treated as a security risk.
- **If this changes:** For role `user`, keep only catalog items whose device is
  in `roomAccess.devices`, accept a `historyItemId` only from that filtered
  list, and remove browse and alarms from `userPostEndpoints` (or filter alarms
  by `sourceId`). Filter push events by room in `pushDispatcher.handle` (in
  `dashboard/lib/push/pushDispatcher.js`) as well. Add a test with a one-room
  user.

## 9. Middleware image runs as root

- **Where:** root `Dockerfile`.
- **Fixed on 2026-11-30:** the middleware port is no longer published to the
  network. Both Compose files bind it to the server itself
  (`127.0.0.1:${MIDDLEWARE_HOST_PORT:-3000}:3000`), because `POST
  /api/values/write` can write any controller point and skips dashboard
  accounts, room permissions and the per-point "writable" flag. Swagger,
  Postman and the mapper CLI on another machine use an SSH tunnel
  (`ssh -L 3000:localhost:3000 user@SERVER`). To undo, remove `127.0.0.1:`
  from the `ports` line of the `middleware` service in both files and
  redeploy.
- **Behaviour (still open):** The middleware image has no `USER node` line,
  unlike the dashboard image, so the process runs as root inside its
  container.
- **Risk:** If a bug in Node.js, Express or the XML parser let someone run code
  in the container, root could change more files, including the generated
  password in the `middleware-credentials` volume.
- **If this changes:**
  1. (Done: port bound to `127.0.0.1`, see above.)
  2. Run the image as a normal user. `USER node` alone breaks new installations:
     the middleware writes its generated password into the
     `middleware-credentials` volume at `/run/iot-electric`, and a new volume
     is owned by root unless the image already has that folder. Add before
     `CMD` in the root `Dockerfile`:

     ```dockerfile
     RUN mkdir -p /run/iot-electric && chown node:node /run/iot-electric
     USER node
     ```

     `generatedCredentials.js` already copes (it changes the file's group only
     when running as root, and the dashboard also runs as `node`); update its
     "runs as root" comment. Existing installations keep a root-owned volume:
     their password file stays readable, but if it is deleted the volume must
     be recreated before the middleware can write a new one.

  Step 1 closed the network exposure; step 2 is a second layer.

## 11. Unused code in the middleware

- **Where:** `middleware/ewsClient.js`: `acknowledgeAlarmEvents`,
  `forceValues`, `unforceValues`, their `build...Body` functions and
  `SOAP_ACTIONS` entries, and `formatXmlForDisplay`.
  `middleware/routes/dataRoutes.js`: `GET
  /api/values/test`, which reads six hard-coded `01/ES/Test4EWS/...` points
  (also listed in `middleware/swaggerDocument.js`).
- **Behaviour:** No route, test or tool calls these functions. They are kept as
  a starting point for future alarm acknowledgement and value forcing.
- **Risk:** Code that is not covered by tests. Force, unforce and
  acknowledge are write operations; if a route is ever added for them, it needs
  the same validation and tests as `/api/values/write` first.
- **If this changes:** Delete the functions, the test route and its Swagger
  entry.

## 12. EWS can round large decimal values during XML parsing (P3)

- **Confirmed in** `v0.20.2` in `middleware/ewsClient.js` (`tagValueProcessor`
  and `telemetryScalar`).
- **Behaviour** — For `<Value>1000000000000000100.0</Value>`, `telemetryScalar`
  preserves the original text because the integer exceeds JavaScript's safe
  range. When the processor returns that same string, `fast-xml-parser` tries
  numeric conversion again. The resulting number represents
  `1000000000000000128`, even though it prints as `1000000000000000100`.
- **Suggested fix** — For decimal `Value` elements that `telemetryScalar` leaves
  as text, return `null` from `tagValueProcessor` to skip automatic conversion.
  In `test/ewsClient.test.js`, verify that `parseGetValuesResponse` returns the
  exact input string for this example and still returns a number for `21.0`.

## 13. 1Home Monitor ignores offline devices when the total is zero (P3)

- **Confirmed in** `v0.20.2` in `tools/1home-monitor/status.py` and
  `tools/1home-monitor/checker.py`.
- **Behaviour** — If `devices.total` is `0` and `byStatus` is empty, the checker
  records `empty` and the CLI reports `BEZ UREĐAJA` with exit code 0 even when
  `problems` lists an offline device. This can hide a device outage.
- **Suggested fix** — In `summarize()`, treat a zero total with a nonempty
  list of offline devices as contradictory so `probe()` returns `INCOMPLETE`.
  Cover both cases in the checker and CLI tests. A contradictory report
  should produce `offline` and exit code 1. A genuinely empty server should
  still produce `empty` and exit code 0.

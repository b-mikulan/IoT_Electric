# 1Home monitor servis Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `tools/1home-monitor` into a small Docker service that checks every 1Home connection on a schedule or on demand. It shows the results on one web page, and you can manage connections from that page without ever being able to read back their URL or key.

**Architecture:** A single Python process.
- Starlette serves a JSON API and one static HTML page.
- SQLite stores connections and check results. The URL and token of each connection are encrypted together with Fernet.
- A `Checker` runs checks with a concurrency limit, reusing the existing check logic in `status.py`.
- An asyncio loop inside the process starts a full check every `MONITOR_INTERVAL_S`.

**Tech Stack:** Python ≥3.12. No new dependencies: the `mcp` package already brings `starlette`, `uvicorn` and `cryptography`. Also stdlib `sqlite3` and `unittest`.

**Spec:** `docs/superpowers/specs/2026-12-11-1home-monitor-servis-design.md`

## Global Constraints

- All code lives in `tools/1home-monitor/` and does not touch dashboard, middleware or the root compose files.
- The only MCP tool the service may call is `system_overview`. It is a constant in code.
- No API response, log line, stored error or stored overview may contain a connection's URL, host, `host:port`, path or token. Masked values are replaced with `***`.
- In the database, the URL and token are stored only inside the Fernet-encrypted `secret` column, as JSON `{url, token}`.
- The service refuses to start without `MONITOR_SECRET_KEY` and prints how to generate one: `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`.
- Environment variables and defaults:
  - `MONITOR_DB_FILE` = `/data/monitor.sqlite`
  - `MONITOR_INTERVAL_S` = `3600`; `0` turns the loop off
  - `MONITOR_CONCURRENCY` = `10`
  - `MONITOR_PORT` = `3010`
  - `MONITOR_ALLOWED_HOSTS` = `127.0.0.1:<port>,localhost:<port>`
- History older than 30 days is deleted after each full check.
- The UI text is Croatian.
- Do not add a login, notifications or import in this version.
- Tests run from `tools/1home-monitor`: `.venv\Scripts\python -m unittest discover -s . -p "test_*.py" -v`. They must never reach a real 1Home server.
- The `status.py` command-line tool must keep behaving exactly as it does today.

## Review Focus

1. **A connection error that contains only the host** (DNS "getaddrinfo failed for a403.example.com") must still be masked. Covered by `test_mask_host_only`, Task 2.
2. **A URL with a port or different letter case** (`HTTPS://Host:8443/mcp`) must be masked in the host-only and host:port forms. Covered by `test_mask_host_port_and_case`, Task 2.
3. **Two "Provjeri sve" clicks in a row** must not double-check a connection. The second click skips the connections already running. Covered by `test_skips_running`, Task 3.
4. **Deleting a connection while its check is running** must not crash or leave an orphan result. `record_check` on a missing connection is a no-op. Covered by `test_record_after_delete`, Task 1.
5. **A form request that leaves the URL or key empty, or sends a non-http URL** (`ftp://…`, `javascript:`) must not change the stored secret and must return 400. Covered by `test_patch_empty_keeps_secret` and `test_rejects_non_http_url`, Task 4.

---

### Task 1: Encrypted storage

**Files:**
- Create: `tools/1home-monitor/store.py`
- Test: `tools/1home-monitor/test_store.py`

**Interfaces:**
- Produces `Store(db_path: str, secret_key: str)`. A sqlite3 connection with `check_same_thread=False` and `PRAGMA foreign_keys=ON`. It creates its tables at construction.
  - `add_connection(name: str, url: str, token: str | None) -> dict` returns `{"id": int, "name": str}`.
  - `update_connection(id: int, name: str | None = None, url: str | None = None, token: str | None = None) -> bool`. `None` means "leave unchanged". The return is `False` when the id is not found.
  - `delete_connection(id: int) -> bool`. Deleting also cascades to that connection's checks.
  - `connection_ids() -> list[int]`
  - `get_secret(id: int) -> dict | None` returns `{"url": str, "token": str | None}`. The service uses it only inside the checker.
  - `list_connections() -> list[dict]`. Each item has `id`, `name`, `last` (the newest check dict or `None`) and `recent`, a list of at most 24 status strings, newest first.
  - `record_check(connection_id: int, result: dict) -> None`. `result` keys: `started_at`, `finished_at` (ISO UTC strings), `status` (`"ok"`, `"degraded"` or `"offline"`), `online`, `total`, `knx` (list), `offline_devices` (list), `error` (str or `None`), `overview` (dict or `None`). It silently does nothing if the connection no longer exists.
  - `checks(connection_id: int, limit: int = 100) -> list[dict]`. Newest first, without `overview`.
  - `last_overview(connection_id: int) -> dict | None`
  - `prune(days: int = 30) -> int`

- [ ] **Step 1: Write failing tests in `test_store.py`.** Use a temp-file database and a key from `Fernet.generate_key()`.
  - `test_secret_not_plaintext`: after `add_connection("A403", "https://a403.example.com/mcp", "tok-123")`, reading the raw database file bytes contains neither `b"a403.example.com"` nor `b"tok-123"`, and `get_secret(id) == {"url": "https://a403.example.com/mcp", "token": "tok-123"}`.
  - `test_list_has_no_secret`: no item from `list_connections()` contains the keys `url`, `token` or `secret`.
  - `test_update_partial`: `update_connection(id, name="X")` keeps the old secret. `update_connection(id, token="new")` keeps the URL and changes the token.
  - `test_delete_cascades`: after `record_check` then `delete_connection`, `checks(id) == []`.
  - `test_record_after_delete`: `record_check` on a deleted id raises nothing.
  - `test_recent_24_newest_first`: after 30 recorded checks, `recent` has length 24 and starts with the newest status.
  - `test_prune`: a check with `finished_at` 31 days ago is removed, and one from 1 day ago stays.
  - `test_wrong_key_fails`: opening the same database with a different key makes `get_secret` raise `cryptography.fernet.InvalidToken`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `.venv\Scripts\python -m unittest test_store -v`. Expected: an ImportError for `store`.
- [ ] **Step 3: Implement `store.py` to match the Interfaces block.**
  - Tables `connections(id, name, secret, created_at, updated_at)` and `checks(id, connection_id REFERENCES connections ON DELETE CASCADE, started_at, finished_at, status, online, total, knx, offline_devices, error, overview)`.
  - JSON columns are stored as text.
  - Guard writes with a `threading.Lock`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run the same command. Expected: all OK.
- [ ] **Step 5: Commit.** Run `git add tools/1home-monitor/store.py tools/1home-monitor/test_store.py` and `git commit -m "feat(1home-monitor): encrypted storage for connections and check results"`.

### Task 2: Masking and `probe` in status.py

**Files:**
- Modify: `tools/1home-monitor/status.py`. Add `probe` and make `check` use it.
- Create: `tools/1home-monitor/mask.py`
- Test: `tools/1home-monitor/test_mask.py`, and extend `tools/1home-monitor/test_status.py`

**Interfaces:**
- Produces `mask.secrets_for(url: str, token: str | None) -> list[str]`. These are the strings to hide:
  - the full URL,
  - the URL without its scheme,
  - the netloc (`host:port`),
  - the hostname,
  - the path, when it is longer than `/`,
  - the token.
  The list drops empty values and is sorted longest first.
- Produces `mask.mask_text(text: str, secrets: list[str]) -> str`. A case-insensitive replacement of each secret with `***`.
- Produces `mask.mask_json(obj, secrets: list[str])`. It returns a copy in which every string value and dict key is passed through `mask_text`.
- Produces `status.probe(server: dict) -> tuple[dict | None, dict | None, str | None]`, returning `(summary, overview, error)`. It reuses the timeout and ExceptionGroup unwrapping that `check` has today. The `check` function becomes `label, (summary, _, err)` built on `probe`, and its CLI output does not change.

- [ ] **Step 1: Write failing tests.**
  - `test_mask_host_only`: masking `"ConnectError: getaddrinfo failed for a403.example.com"` with the secrets of `https://a403.example.com/mcp` contains no `a403.example.com`.
  - `test_mask_host_port_and_case`: for `https://Host.Example:8443/x/mcp`, the strings `"host.example:8443"`, `"HOST.EXAMPLE"` and `"/x/mcp"` are all masked.
  - `test_mask_token`: the token is masked.
  - `test_mask_json_nested`: `{"a": ["see https://h.example/mcp"], "h.example": 1}` contains no `h.example` anywhere after masking.
  - In `test_status.py`, add `test_probe_error_is_offline`: with `status.fetch_overview` patched to raise `ExceptionGroup("g", [OSError("boom")])`, `probe` returns `(None, None, "OSError: boom")`.
  - Also add `test_probe_ok`: with `fetch_overview` patched to return `OVERVIEW`, `probe` returns `summarize(OVERVIEW)`, then `OVERVIEW`, then `None`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `.venv\Scripts\python -m unittest test_mask test_status -v`. Expected: FAIL.
- [ ] **Step 3: Implement `mask.py` and `probe`, and rewire `check` to use `probe`.** Use `urllib.parse.urlsplit`.
- [ ] **Step 4: Run the tests and confirm they pass.** Run the same command, then run the CLI against the fake server in the scratchpad (`fake_1home.py`, `e2e.json`). Expected: the same output as before, with exit code 1.
- [ ] **Step 5: Commit.** Commit with the message `feat(1home-monitor): masking helpers and probe() returning the full overview`.

### Task 3: Checker and schedule

**Files:**
- Create: `tools/1home-monitor/checker.py`
- Test: `tools/1home-monitor/test_checker.py`

**Interfaces:**
- Consumes `Store` (Task 1), `status.probe`, and `mask.secrets_for`, `mask_text` and `mask_json` (Task 2).
- Produces `Checker(store: Store, concurrency: int = 10, probe=status.probe)`.
  - `running: set[int]`: connection ids currently being checked.
  - `last_full: str | None`: ISO UTC time of the last finished full check.
  - `next_full: str | None`: ISO UTC time of the next scheduled full check, or `None` when the loop is off.
  - `async run(ids: list[int] | None = None) -> None`. `None` means all connections and counts as a full check: afterwards it calls `store.prune(30)` and sets `last_full`. Ids already in `running` are skipped. At most `concurrency` probes run at once, using an `asyncio.Semaphore`.
    - For each id it reads the secret.
    - It calls `probe({"url":…, "token":…})`. It never passes a tool name, because `probe` hard-codes `system_overview`.
    - It masks `error` and `overview` with that connection's secrets.
    - It sets `status`: `"offline"` if there is an error, else `"ok"` if `offline_count == 0`, else `"degraded"`.
    - It calls `store.record_check`.
  - `start(ids: list[int] | None = None) -> None` schedules `run` as a background task and returns at once. Keep a reference to the task so it is not garbage-collected.
  - `async loop(interval_s: int) -> None`. It runs `run()` straight away, then every `interval_s` seconds, updating `next_full` each time. It does nothing when `interval_s == 0`.
  - Add a module constant `TOOL = "system_overview"`, and have `status.fetch_overview` use the same name. The test asserts that this is the only tool name that appears in `status.py`.

- [ ] **Step 1: Write failing tests.** Use a fake `probe` that records its calls; for the slow case it does `await asyncio.sleep`.
  - `test_records_ok_degraded_offline`: three connections give statuses `ok`, `degraded` and `offline` in `store.list_connections()`.
  - `test_error_and_overview_masked`: the fake probe returns an error containing the host, and an overview whose `system.name` contains the URL. The stored `error` and `last_overview` contain neither.
  - `test_skips_running`: start `run([id])` with a slow probe, call `run([id])` again before it finishes, and the probe is called once.
  - `test_concurrency_limit`: with 5 connections and `concurrency=2`, the maximum number of probes in flight at once is 2.
  - `test_full_run_sets_last_full_and_prunes`
  - `test_only_system_overview`: the source text of `status.py` contains `call_tool(` exactly once, with argument `TOOL`, and `TOOL == "system_overview"`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `.venv\Scripts\python -m unittest test_checker -v`. Expected: an ImportError.
- [ ] **Step 3: Implement `checker.py`, and in `status.py` replace the literal `"system_overview"` in `fetch_overview` with `TOOL`.**
- [ ] **Step 4: Run the whole suite.** Run `.venv\Scripts\python -m unittest discover -s . -p "test_*.py" -v`. Expected: all OK.
- [ ] **Step 5: Commit.** Commit with the message `feat(1home-monitor): checker with concurrency limit and hourly loop`.

### Task 4: HTTP API with Host/Origin guard

**Files:**
- Create: `tools/1home-monitor/app.py`
- Test: `tools/1home-monitor/test_app.py`

**Interfaces:**
- Consumes `Store` and `Checker`.
- Produces `create_app(store: Store, checker: Checker, allowed_hosts: list[str], interval_s: int = 0) -> Starlette`. On startup the app starts `checker.loop(interval_s)` as a background task, through the lifespan.
- Produces `main() -> None`.
  - It reads the env variables from Global Constraints.
  - It exits with code 2 and prints the key-generation hint if `MONITOR_SECRET_KEY` is missing.
  - It runs `uvicorn.run(app, host="0.0.0.0", port=MONITOR_PORT)`. The container binds to all interfaces; compose restricts it to `127.0.0.1`.
  - Add an `if __name__ == "__main__": main()` entry point.
- Routes are as in the spec table. Response shapes:
  - `GET /api/connections` returns `store.list_connections()`, with each item's `running: bool` added from `checker.running`.
  - `POST` (create) returns 201 with `{id, name}`.
  - `PATCH` and `DELETE` return 204, or 404 for an unknown id.
  - `GET /api/connections/{id}/checks` returns `{"checks": [...], "overview": <last masked overview or null>}`.
  - `POST /api/check` and `POST /api/connections/{id}/check` return 202 with `{"started": true}`.
  - `GET /api/status` returns `{"running": [ids], "last_full", "next_full"}`.
  - `GET /` serves `static/index.html`, and `/static` serves the static folder.
- Validation:
  - `name` is required, trimmed, and 1–100 characters.
  - On create, `url` is required and its scheme must be `http` or `https` with a non-empty host.
  - `token` is optional.
  - On `PATCH`, a missing field or an empty string for `url` or `token` means "do not change". The name, if sent, must be valid.
  - Any other input returns 400 with `{"error": "<Croatian message>"}`. The error message must never echo the submitted URL or token.
- Guard middleware:
  - Return 403 when the `Host` header is not in `allowed_hosts`.
  - For `POST`, `PATCH` and `DELETE`, also return 403 when an `Origin` header is present and its `host:port` is not in `allowed_hosts`.

- [ ] **Step 1: Write failing tests with `starlette.testclient.TestClient`.** Use `allowed_hosts=["testserver"]` and a `Checker` whose probe is a fake.
  - `test_no_secret_in_any_response`: add a connection with URL `https://secret-host.example/mcp` and token `tok-xyz`, run a check whose fake error contains the URL, then call every GET route. No response body contains `secret-host.example` or `tok-xyz`.
  - `test_create_validates`: a missing name, a missing URL, or the URL `ftp://x` each return 400.
  - `test_rejects_non_http_url`: on create and on `PATCH`, `javascript:alert(1)` returns 400.
  - `test_patch_empty_keeps_secret`: `PATCH {"url": "", "token": ""}` returns 204, and `store.get_secret` is unchanged.
  - `test_delete_then_404`
  - `test_check_returns_202_and_records`: after the 202, the fake probe was called and a check was recorded. Await the background task or drain it in the test.
  - `test_bad_host_403`: the header `Host: evil.example` returns 403.
  - `test_foreign_origin_403_on_post`: `Origin: http://evil.example` on `POST /api/check` returns 403. The same Origin on a `GET` returns 200.
  - `test_main_requires_key`: with `MONITOR_SECRET_KEY` unset, `main()` raises `SystemExit(2)`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `.venv\Scripts\python -m unittest test_app -v`.
- [ ] **Step 3: Implement `app.py`.**
- [ ] **Step 4: Run the whole suite.** Expected: all OK.
- [ ] **Step 5: Commit.** Commit with the message `feat(1home-monitor): HTTP API with host/origin guard`.

### Task 5: Web page

**Files:**
- Create: `tools/1home-monitor/static/index.html`, `static/app.js`, `static/style.css`

**Interfaces:**
- Consumes the Task 4 API.

- [ ] **Step 1: Build the page to match the spec's "Sučelje" section and sketch.**
  - Header: last and next full check, and the buttons "Provjeri sve" and "+ Dodaj".
  - One row per connection with:
    - a coloured status dot,
    - `ONLINE`, `DEGRADED` or `OFFLINE`,
    - `online/total uređaja`,
    - KNX,
    - the time,
    - 24 squares, oldest on the left,
    - a "Provjeri" button and a `⋯` menu (Uredi, Obriši).
  - The offline device names go under the row. The error text goes inline for an offline connection.
  - Clicking a row expands its details: the history table and the `problems` list from the overview.
  - The Add/Edit dialog uses a `<dialog>` with inputs for Naziv, URL and API ključ.
    - URL and key are always empty and `autocomplete="off"`. The key input is `type="password"`.
    - In edit mode they carry the placeholder "ostavi prazno = bez promjene".
  - Deleting asks for confirmation with `confirm()`.
  - Poll `/api/connections` and `/api/status` every 3 s while anything is running, otherwise every 60 s.
  - Insert text with `textContent`, never `innerHTML` with data.
  - Follow the spirit of `docs/ui-style-guide.md`: readable contrast, visible focus, and buttons with labels.
- [ ] **Step 2: Verify in the browser.**
  - Run the service locally against the scratchpad fake server: `MONITOR_SECRET_KEY=<generated> MONITOR_DB_FILE=<scratch>/m.sqlite MONITOR_INTERVAL_S=0 .venv\Scripts\python app.py`.
  - Open `http://127.0.0.1:3010`.
  - Add the fake connection and an unreachable one (`http://127.0.0.1:9/mcp`).
  - Check them one at a time and then all together.
  - Edit and delete a connection.
  - Confirm that the page source and the network responses never show a URL or token.
- [ ] **Step 3: Commit.** Commit with the message `feat(1home-monitor): status page`.

### Task 6: Docker and documentation

**Files:**
- Create: `tools/1home-monitor/Dockerfile`, `docker-compose.yml`, `.env.example`, `.dockerignore`
- Modify: `tools/1home-monitor/.gitignore` (add `.env`), `tools/1home-monitor/README.md`

- [ ] **Step 1: Write the Docker files.**
  - `Dockerfile`:
    - base image `python:3.13-slim`,
    - `pip install --no-cache-dir -r requirements.txt`,
    - copy `*.py` and `static/`,
    - a non-root user,
    - `VOLUME /data`,
    - `EXPOSE 3010`,
    - `CMD ["python", "app.py"]`.
  - `.dockerignore`: `.venv`, `servers.json`, `.env`, `__pycache__`, `test_*.py`.
  - `docker-compose.yml`:
    - one service, `onehome-monitor`, built from the local folder,
    - port `"127.0.0.1:3010:3010"`,
    - `env_file: .env`,
    - a named volume at `/data`,
    - `restart: unless-stopped`.
  - `.env.example`: `MONITOR_SECRET_KEY=` with the generation command in a comment, plus the optional variables and their defaults.
- [ ] **Step 2: Update the README in Croatian.**
  - What the service is.
  - Generating the key.
  - **A warning: if the key is lost, every connection has to be entered again.**
  - Running locally and running with `docker compose up --build`.
  - The env variables.
  - That there is no login yet, so it stays on `127.0.0.1`.
  - That `status.py` remains as a command-line tool.
- [ ] **Step 3: Verify.**
  - Run `docker compose config`; expected: valid.
  - Run `docker compose up --build -d` from `tools/1home-monitor`. Then `curl -s http://127.0.0.1:3010/api/status` should return JSON, and `curl -s -H "Host: evil.example" http://127.0.0.1:3010/api/status` should return 403.
  - Run `docker compose down`.
  - If Docker is not available, say so and skip this step.
- [ ] **Step 4: Run the whole unittest suite.** Expected: all OK.
- [ ] **Step 5: Commit.** Commit with the message `feat(1home-monitor): Dockerfile, compose and README for the service`.

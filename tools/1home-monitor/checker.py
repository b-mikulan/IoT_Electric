"""Runs status checks for stored connections and records masked results."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from cryptography.fernet import InvalidToken

import status
from mask import mask_json, mask_text, secrets_for
from store import Store


log = logging.getLogger("onehome-monitor")
KEY_ERROR = "Ne mogu dešifrirati konekciju: MONITOR_SECRET_KEY nije isti kao kad je spremljena. Obriši je i dodaj ponovno."


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Checker:
    def __init__(self, store: Store, concurrency: int = 10, probe=status.probe):
        if concurrency < 1:
            raise ValueError("MONITOR_CONCURRENCY mora biti barem 1.")
        self.store = store
        self.probe = probe
        self.concurrency = concurrency
        self._sem = asyncio.Semaphore(concurrency)  # shared: parallel single checks share one limit
        self._inflight: dict[int, asyncio.Task] = {}  # connection id -> its running check
        self.last_full: str | None = None
        self.next_full: str | None = None
        self._tasks: set[asyncio.Task] = set()

    async def _check_one(self, cid: int) -> None:
        async with self._sem:
            while not await self._probe_and_record(cid):
                pass  # URL/key changed mid-check: the result was dropped, check the new server

    async def _probe_and_record(self, cid: int) -> bool:
        """True when done: a result was recorded or the connection is gone."""
        started = _now().isoformat()
        try:
            found = self.store.get_secret_versioned(cid)
        except InvalidToken:
            self.store.record_check(cid, {"started_at": started, "finished_at": _now().isoformat(),
                                          "status": "offline", "error": KEY_ERROR})
            return True
        if found is None:  # deleted meanwhile
            return True
        secret, version = found
        try:
            summary, overview, err = await self.probe({"url": secret["url"], "token": secret["token"]})
        except Exception as e:  # probe already catches network errors; this is a bug guard
            summary, overview, err = None, None, f"{type(e).__name__}: {e}"
        hide = secrets_for(secret["url"], secret["token"])
        # A 1Home server with no devices answers byIntegration=null, which fails its own output schema.
        if err and "byIntegration" in err and '"null"' in err:
            summary, overview, err = {"online": 0, "total": 0, "offline_count": 0,
                                      "knx": [], "offline_devices": []}, None, None
            result_status = "empty"
        elif not err and summary["total"] is None:
            summary, overview, err = None, None, "Nepotpun odgovor servera: nema broja uređaja."
            result_status = "offline"
        elif not err and summary["total"] == 0:
            result_status = "empty"
        elif err:
            result_status = "offline"
        else:
            result_status = "ok" if summary["offline_count"] == 0 else "degraded"
        return self.store.record_check(cid, {
            "started_at": started,
            "finished_at": _now().isoformat(),
            "status": result_status,
            "online": summary["online"] if summary else None,
            "total": summary["total"] if summary else None,
            "knx": mask_json(summary["knx"], hide) if summary else [],
            "offline_devices": mask_json(summary["offline_devices"], hide) if summary else [],
            "error": mask_text(err, hide) if err else None,
            "overview": mask_json(overview, hide) if overview is not None else None,
        }, version=version)

    @property
    def running(self) -> set[int]:
        return set(self._inflight)

    def _launch(self, cid: int) -> asyncio.Task:
        task = asyncio.get_running_loop().create_task(self._check_one(cid))
        self._inflight[cid] = task

        def finished(t: asyncio.Task) -> None:
            if self._inflight.get(cid) is t:
                del self._inflight[cid]
            if not t.cancelled() and t.exception() is not None:
                log.error("check failed: %s", type(t.exception()).__name__)
        task.add_done_callback(finished)
        return task

    async def run(self, ids: list[int] | None = None) -> None:
        full = ids is None
        waits = []
        for cid in self.store.connection_ids() if full else ids:
            if cid not in self._inflight:
                waits.append(self._launch(cid))
            elif full:
                waits.append(self._inflight[cid])  # a full run ends only when every flat has a fresh result
        if waits:
            await asyncio.wait(waits)  # wait, not gather: cancelling this run must not cancel shared checks
        self.store.prune(30)  # also after single checks: with the hourly loop off there may be no full run
        if full:
            self.last_full = _now().isoformat()

    def start(self, ids: list[int] | None = None) -> None:
        task = asyncio.get_running_loop().create_task(self.run(ids))
        self._tasks.add(task)  # keep a reference so the task is not garbage-collected
        task.add_done_callback(self._tasks.discard)

    async def loop(self, interval_s: int) -> None:
        if interval_s <= 0:
            return
        while True:
            try:
                await self.run()
            except Exception as e:  # keep the schedule alive; message may hold data, log only the type
                log.error("full check failed: %s", type(e).__name__)
            self.next_full = (_now() + timedelta(seconds=interval_s)).isoformat()
            await asyncio.sleep(interval_s)

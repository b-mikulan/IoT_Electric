"""Runs status checks for stored connections and records masked results."""

import asyncio
from datetime import datetime, timedelta, timezone

import status
from mask import mask_json, mask_text, secrets_for
from store import Store


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Checker:
    def __init__(self, store: Store, concurrency: int = 10, probe=status.probe):
        self.store = store
        self.probe = probe
        self.concurrency = concurrency
        self.running: set[int] = set()
        self.last_full: str | None = None
        self.next_full: str | None = None
        self._tasks: set[asyncio.Task] = set()

    async def _check_one(self, cid: int, sem: asyncio.Semaphore) -> None:
        async with sem:
            secret = self.store.get_secret(cid)
            if secret is None:  # deleted meanwhile
                return
            started = _now().isoformat()
            summary, overview, err = await self.probe({"url": secret["url"], "token": secret["token"]})
            hide = secrets_for(secret["url"], secret["token"])
            if err:
                result_status = "offline"
            else:
                result_status = "ok" if summary["offline_count"] == 0 else "degraded"
            self.store.record_check(cid, {
                "started_at": started,
                "finished_at": _now().isoformat(),
                "status": result_status,
                "online": summary["online"] if summary else None,
                "total": summary["total"] if summary else None,
                "knx": mask_json(summary["knx"], hide) if summary else [],
                "offline_devices": mask_json(summary["offline_devices"], hide) if summary else [],
                "error": mask_text(err, hide) if err else None,
                "overview": mask_json(overview, hide) if overview is not None else None,
            })

    async def run(self, ids: list[int] | None = None) -> None:
        full = ids is None
        todo = [i for i in (self.store.connection_ids() if full else ids) if i not in self.running]
        self.running.update(todo)
        sem = asyncio.Semaphore(self.concurrency)
        try:
            await asyncio.gather(*(self._check_one(i, sem) for i in todo))
        finally:
            self.running.difference_update(todo)
        if full:
            self.store.prune(30)
            self.last_full = _now().isoformat()

    def start(self, ids: list[int] | None = None) -> None:
        task = asyncio.get_running_loop().create_task(self.run(ids))
        self._tasks.add(task)  # keep a reference so the task is not garbage-collected
        task.add_done_callback(self._tasks.discard)

    async def loop(self, interval_s: int) -> None:
        if interval_s <= 0:
            return
        while True:
            await self.run()
            self.next_full = (_now() + timedelta(seconds=interval_s)).isoformat()
            await asyncio.sleep(interval_s)

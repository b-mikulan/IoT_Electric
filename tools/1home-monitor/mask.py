"""Hide a connection's URL, host, path and token in text and JSON."""

import re
from urllib.parse import urlsplit


def secrets_for(url: str, token: str | None) -> list[str]:
    parts = urlsplit(url)
    values = [url, url.split("://", 1)[-1], parts.netloc, parts.hostname or "", token or ""]
    if len(parts.path) > 1:
        values.append(parts.path)
    if parts.query:
        values.append(parts.query)
    # longest first so the full URL is replaced before its host
    return sorted({v for v in values if v}, key=len, reverse=True)


def mask_text(text: str, secrets: list[str]) -> str:
    for s in secrets:
        text = re.sub(re.escape(s), "***", text, flags=re.IGNORECASE)
    return text


def mask_json(obj, secrets: list[str]):
    if isinstance(obj, str):
        return mask_text(obj, secrets)
    if isinstance(obj, list):
        return [mask_json(v, secrets) for v in obj]
    if isinstance(obj, dict):
        return {mask_text(k, secrets): mask_json(v, secrets) for k, v in obj.items()}
    return obj

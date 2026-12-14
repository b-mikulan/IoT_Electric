# 1Home monitor: tagovi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Obojeni tagovi na stanovima, spremljeni za ponovnu upotrebu, s filterom ima/nema.

**Architecture:** Dvije nove SQLite tablice u `store.py`, pet ruta u `app.py`, prikaz i filtriranje u `static/`.

**Tech Stack:** Python 3.13, sqlite3, Starlette, vanilla JS.

**Spec:** `docs/superpowers/specs/2026-12-14-1home-monitor-tagovi-design.md`

## Global Constraints
- Naziv taga: 1–30 znakova nakon trimanja, jedinstven po `casefold()`.
- Boje (ključevi): `green, blue, purple, orange, red, grey`.
- Poruke grešaka na hrvatskom; sav tekst na stranicu ide kroz `textContent`.
- Zaštita Host/Origin vrijedi za sve metode koje mijenjaju stanje, uključujući PUT.
- Testovi: iz `tools/1home-monitor`: `.venv\Scripts\python -m unittest discover -s tests -t .`

## Review Focus
- PUT bez Origin provjere → cross-site dodavanje taga. Test `test_put_cross_origin_refused`.
- Dupli naziv drugačijim slovima („Router” / „router”, „Č” / „č”) → 400. Test `test_duplicate_name_casefold`.
- Brisanje stana ili taga ostavlja veze → cascade. Test `test_delete_cascades`.
- Dodavanje taga stanu koji ne postoji ili nepostojećeg taga → 404. Test `test_tag_unknown_404`.
- Preimenovanje u naziv drugog taga → 400. Test `test_rename_to_existing_400`.

### Task 1: Store

**Files:** Modify `tools/1home-monitor/store.py`; Test `tools/1home-monitor/tests/test_store.py`

**Interfaces — Produces:**
- `TAG_COLORS = ("green","blue","purple","orange","red","grey")`
- `list_tags() -> list[{id,name,color}]` po nazivu
- `add_tag(name, color) -> {id,name,color}`; dupli naziv → `ValueError`
- `update_tag(id, name=None, color=None) -> bool`; dupli → `ValueError`
- `delete_tag(id) -> bool`
- `tag_connection(cid, tid, on: bool) -> bool` (False ako stan ili tag ne postoji)
- `list_connections()` stavke dobivaju `tags: list[int]`

- [ ] Testovi: `test_tags_crud`, `test_duplicate_name_casefold`, `test_tag_connection_and_list`, `test_delete_cascades` (brisanje taga i brisanje stana), `test_tag_unknown` → RED
- [ ] Implementacija, GREEN, cijeli suite.

### Task 2: API

**Files:** Modify `tools/1home-monitor/app.py`; Test `tests/test_app.py`

- [ ] Testovi: `test_tags_api_crud` (POST 201, GET, PATCH 204, DELETE 204), `test_tag_validation` (prazan/31 znak/kriva boja → 400), `test_duplicate_name_casefold` (400), `test_rename_to_existing_400`, `test_connection_tag_put_delete` (+ vidljivo u `/api/connections`), `test_tag_unknown_404`, `test_put_cross_origin_refused` → RED
- [ ] Rute `GET/POST /api/tags`, `PATCH/DELETE /api/tags/{id:int}`, `PUT/DELETE /api/connections/{id:int}/tags/{tag_id:int}`; `GuardMiddleware` dodaje PUT. GREEN, suite.

### Task 3: Stranica

**Files:** Modify `static/index.html`, `static/app.js`, `static/style.css`, `README.md`

- [ ] Oznake uz ime, gumb „Tagovi” u retku (prozor s kvačicama + novi tag), gumb „Tagovi” u zaglavlju (uređivanje), traka filtera (✓/✗/isključeno, „Očisti”, „Prikazano X od Y”).
- [ ] Provjera u pregledniku protiv lažnog servera; README odlomak.
- [ ] Commit.

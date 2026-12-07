"""Inspect or repair AC, FH and E1 widget settings in offline GPA archives."""

import argparse
from contextlib import nullcontext
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
import zipfile

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gpa_translator.translate import read_archive, save_new_archive
from r1_updater.project import NS, field, require
from r1_updater.rule_config import DEFAULT_RULES, GROUPS, load_rules
from r1_updater.widget_rules import repair


def report_datapoints(files, names, report):
    # Match the displayed name. Copied points for another room can retain
    # the original room prefix in LogicalName.
    if isinstance(names, str):
        names = [names]
    prefixes = {name: re.compile(re.escape(name) + r"(?=$|[\W_])", re.IGNORECASE) for name in names}
    kinds = {"internaldatapoints": "interni", "knxdatapoints": "KNX"}
    missing = dict.fromkeys(prefixes)
    for path, data in files.items():
        parts = path.rsplit("/", 2)
        if not path.endswith(".xml") or len(parts) != 3 or parts[-2] not in kinds:
            continue
        node = ET.fromstring(data)
        label = field(node, "EntityName")
        matches = [name for name, prefix in prefixes.items() if prefix.match(label.strip())]
        if not matches:
            continue
        for name in matches:
            missing.pop(name, None)
        values = []
        for key in ("DefaultValueInit", "DefaultValue", "SaveValue"):
            element = node.find(NS + key)
            values.append("(nedostaje polje)" if element is None else element.text or "(prazno)")
        initial, default, keep = values
        print(f"[DATAPOINT] {label} ({kinds[parts[-2]]}) | Initial value: {initial} | "
              f"Default value: {default} | Keep value: {keep}", file=report)
    for name in missing:
        print(f"[DATAPOINT] {name} | Nema odgovarajuće točke.", file=report)


def project_sources(source):
    if source.is_file():
        return [source]
    require(source.is_dir(), f"Nema datoteke ili mape {source}.")
    sources = sorted((p for p in source.rglob("*") if p.is_file() and p.suffix.lower() == ".gpa"),
                     key=lambda p: (str(p).casefold(), str(p)))
    require(sources, "Mapa i njezine podmape ne sadrže GPA datoteke.")
    return sources


def check_output_folder(source, output):
    require(not output.resolve().is_relative_to(source.resolve()),
            "Odaberite izlaznu mapu izvan ulazne mape.")


def checked_repair(files, config, groups, selected=None):
    checks, notes = repair(files, config, groups, selected)
    if selected is not None:
        actual = {row.key: (row.old, row.wanted) for row in checks if row.changed}
        require(actual == selected, "Projekt ili pravila su se promijenili. Ponovite pregled.")
    if any(row.changed for row in checks):
        verified, _ = repair(files.copy(), config, groups, selected)
        require(len(verified) == len(checks) and not any(row.changed for row in verified),
                "Završna provjera popravaka nije uspjela.")
    return checks, notes


def process(source, output, report, *, only_fixes=False, datapoint=None, config=None, groups=None,
            selected=None, display_name=None):
    if output:
        require(not output.exists(), f"Izlaz već postoji: {output}")
    files = read_archive(source)
    if datapoint:
        report_datapoints(files, datapoint, report)
    checks, notes = checked_repair(files, config, groups, selected)
    changed = sum(row.changed for row in checks)
    if output:
        output.parent.mkdir(exist_ok=True, parents=True)
        save_new_archive(output, files)
    action = "POPRAVLJENO" if output else "ZA POPRAVAK"
    if only_fixes and changed and not datapoint:
        print(f"\n{display_name or source.name}", file=report)
    for row in checks:
        if row.changed:
            print(f"[{action}] {row.widget} | {row.setting}: {row.old!r} -> {row.wanted!r}", file=report)
        elif not only_fixes:
            print(f"[OK] {row.widget} | {row.setting}: {row.old!r}", file=report)
    for message in notes:
        if not only_fixes or message.startswith(("Datapoints |", "G1 |")):
            print(f"[PRESKOČENO] {display_name or source.name} | {message}", file=report)
    if only_fixes:
        return changed
    print(f"{action}: {changed} | OK: {len(checks) - changed}", file=report)
    if output:
        print(f"Spremljeno: {output}", file=report)
    return changed


def main():
    parser = argparse.ArgumentParser(description="Provjera klima, podnog grijanja, statusa vrata E1 i odgode obavijesti.")
    parser.add_argument("source", type=Path, nargs="?", help="GPA datoteka ili mapa s GPA projektima")
    parser.add_argument("--output", type=Path, help="Nova GPA datoteka ili izlazna mapa. Bez opcije: samo pregled.")
    parser.add_argument("--report", type=Path, help="Nova tekstualna datoteka za dijagnostiku (zadano: konzola).")
    parser.add_argument("--only-fixes", action="store_true", help="Prikaži samo odstupanja, greške i završni sažetak.")
    parser.add_argument("--datapoint", metavar="NAZIV", nargs="+", action="append", default=[],
                        help="Oznake internih i KNX točaka, npr. --datapoint BR1 BR2 WC.")
    parser.add_argument("--rules", type=Path, default=DEFAULT_RULES, help="JSON datoteka s pravilima.")
    parser.add_argument("--group", action="append", choices=GROUPS, help="Obradi samo odabranu grupu. Opciju možete ponoviti.")
    args = parser.parse_args()
    try:
        # A trailing source in the original '--datapoint BR1 ulaz' syntax
        # is consumed by argparse as part of the last group of names.
        if args.source is None and args.datapoint and len(args.datapoint[-1]) > 1:
            args.source = Path(args.datapoint[-1].pop())
        if args.source is None:
            parser.error("Navedite GPA datoteku ili mapu s GPA projektima.")
        names = [name.strip() for group in args.datapoint for name in group]
        require(all(names), "Unesite naziv podatkovne točke.")
        datapoints = {}
        for name in names:
            datapoints.setdefault(name.casefold(), name)
        batch = args.source.is_dir()
        config = load_rules(args.rules)
        sources = project_sources(args.source)
        if batch:
            if args.output:
                check_output_folder(args.source, args.output)
                args.output.mkdir(parents=True, exist_ok=True)
        else:
            if args.output:
                require(args.output.suffix.lower() == ".gpa", "Izlaz mora imati nastavak .gpa.")
        if args.report:
            require(args.report.suffix.lower() != ".gpa", "Za izvještaj odaberite tekstualnu datoteku.")
        stream = args.report.open("x", encoding="utf-8-sig") if args.report else nullcontext(sys.stdout)
        failures = 0
        total_changed = 0
        with stream as report:
            for index, source in enumerate(sources, 1):
                relative = source.relative_to(args.source) if batch else Path(source.name)
                if not args.only_fixes or args.datapoint:
                    print(f"\n[{index}/{len(sources)}] {relative}", file=report)
                output = args.output / relative if batch and args.output else args.output
                try:
                    total_changed += process(source, output, report, only_fixes=args.only_fixes, datapoint=datapoints.values(),
                                             config=config, groups=args.group, display_name=relative)
                except (ValueError, KeyError, OSError, RuntimeError, ET.ParseError, zipfile.BadZipFile) as exc:
                    failures += 1
                    print(f"[GREŠKA] {relative}: {exc}", file=report)
            if args.only_fixes:
                action = "Popravljeno" if args.output else "Za popravak"
                print(f"{action}: {total_changed}", file=report)
            print(f"Projekti: {len(sources)} | uspješno: {len(sources)-failures} | greške: {failures}", file=report)
        if args.report:
            print(f"Izvještaj: {args.report} (greške: {failures})")
        return int(bool(failures))
    except (ValueError, OSError) as exc:
        print(f"Greška: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

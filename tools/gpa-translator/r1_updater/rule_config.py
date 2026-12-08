"""Configuration shared by the GPA tester and its graphical interface."""
import json
from pathlib import Path
import re

from .project import require


GROUPS = ("AC", "FH", "E1", "Notifications", "G1", "Datapoints")
SECTIONS = (*GROUPS, "AC-room", "FH-links")
DP_FIELDS = ("DefaultValueInit", "DefaultValue", "SaveValue")
DEFAULT_RULES = Path(__file__).with_name("pravila.json")
if not DEFAULT_RULES.is_file():
    DEFAULT_RULES = DEFAULT_RULES.parent.parent / "pravila.json"


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, f"Ponovljeni ključ u pravilima: {key}")
        result[key] = value
    return result


def group(section):
    return section.split("-", 1)[0]


def validate(config):
    require(isinstance(config, dict) and not config.keys() - {*SECTIONS, "_primjeri"}, "Nepoznata skupina pravila.")
    for section, settings in config.items():
        require(isinstance(settings, dict), f"{section}: očekivan je JSON objekt.")
        if section == "_primjeri":
            continue
        for key, target in settings.items():
            require(isinstance(key, str) and key.strip() == key and key, f"{section}: prazan ili neispravan naziv.")
            if section == "Datapoints":
                require(isinstance(target, dict) and target and not target.keys() - set(DP_FIELDS),
                        f"{key}: nepoznata ili prazna postavka točke.")
                require(target.get("DefaultValueInit", "none") in ("none", "defaultvalue")
                        and target.get("SaveValue", "true") in ("true", "false")
                        and isinstance(target.get("DefaultValue", ""), str), f"{key}: neispravne vrijednosti točke.")
                continue
            require(isinstance(target, str), f"{section}.{key}: vrijednost mora biti tekst.")
            if section == "G1":
                require(key == "FloorCall.Melody" and target.isdigit(), "G1: očekivana je brojčana FloorCall.Melody.")
            if section == "Notifications":
                require(key == "OnDelayBy" and re.fullmatch(r"(?:\d+\.)?(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d", target),
                        "Notifications: očekivan je OnDelayBy u obliku hh:mm:ss.")
            if section == "FH-links":
                require(key in ("OnOff", "Set-Point") and target.lower() in ("enable", "setpoint"),
                        f"Nepoznata FH veza {key}: {target}.")
    for first, second in (("AC", "AC-room"), ("FH", "FH-links")):
        require(not (config.get(first, {}).keys() & config.get(second, {}).keys()), f"Ponovljeno pravilo u {first}.")
    names = config.get("Datapoints", {})
    require(len(names) == len({s.casefold() for s in names}), "Ponovljeni naziv podatkovne točke.")
    return config


def load_rules(path=DEFAULT_RULES):
    return validate(json.loads(Path(path).read_text(encoding="utf-8-sig"), object_pairs_hook=unique_keys))

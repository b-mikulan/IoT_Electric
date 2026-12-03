"""Repair the R1 fan-coil, floor-heating and door-status widget configuration."""

from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import re
import unicodedata
from uuid import uuid4
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

from gpa_translator.status_texts import replace_parameter_value
from .notification_delay import repair_notification_delay
from .rule_config import GROUPS, group, load_rules
from .project import NS, Project, field, one, require, uid, xml_field


AC = "de.gira.schema.channels.KNX.FanCoil"
FH = "de.gira.schema.channels.KNX.HeatingCoolingSwitchable"
BINARY = "de.gira.schema.channels.Binary"


@dataclass(frozen=True)
class Check:
    widget: str
    setting: str
    old: str
    wanted: str
    entity: str = ""
    rule: str = ""

    @property
    def key(self):
        return self.entity, self.rule

    @property
    def changed(self):
        return self.old != self.wanted


def set_parameters(p, widget, label, prefix, settings, checks, section="", device=False):
    if not settings:
        return
    container = "DeviceParameters" if device else "FunctionParameters"
    nodes = p.xml(widget).findall(f"{NS}{container}[@ParameterSet='Visu']/*")
    for key, wanted in settings.items():
        parameter = f"{prefix}.{key}" if prefix else key
        node = one((x for x in nodes if x.get("id") == parameter), parameter)
        old = node.text or ""
        value_type = node.get("type")
        require(value_type in ("enum", "float", "integer", "bool", "string"),
                f"{parameter}: nepodržan tip parametra {value_type}.")
        if value_type == "enum":
            require(wanted in node.get("values", "").split(";"), f"{parameter}: nepodržana opcija {wanted}.")
        equivalent = old == wanted
        if value_type in ("float", "integer"):
            try:
                value = Decimal(wanted)
                require(value.is_finite() and (value_type != "integer" or value == value.to_integral_value()),
                        f"{parameter}: neispravan broj {wanted}.")
                for bound in ("min", "max"):
                    if node.get(bound):
                        limit = Decimal(node.get(bound))
                        require(value >= limit if bound == "min" else value <= limit,
                                f"{parameter}: {wanted} izvan granice {bound}={limit}.")
                equivalent = Decimal(old) == value
            except InvalidOperation as exc:
                raise ValueError(f"{parameter}: neispravna brojčana vrijednost {old!r}.") from exc
        elif value_type == "bool":
            require(wanted.lower() in ("true", "false"), f"{parameter}: očekuje se True ili False.")
            equivalent = old.lower() == wanted.lower()
        if not equivalent:
            path = widget + ".xml"
            p.files[path] = replace_parameter_value(p.files[path], parameter, old, wanted, device=device)
        checks.append(Check(label, parameter, old, old if equivalent else wanted, widget, f"{section}.{key}"))


def pin(p, widget, logical_name):
    return one((s for s in p.children(widget + "/datapointviews")
                if field(p.xml(s), "LogicalName") == logical_name), f"Priključak {logical_name}")


def outgoing(p, slot):
    return [k[:-6] for k in p.files if k.startswith(slot + "/") and k.endswith(".assoc")]


def vertical_exempt(name, room):
    # AC10 is a different unit; AC1, AC1.1 etc. are the common-area variants.
    if re.match(r"^AC\s*1(?:\b|_)", name.strip(), re.I):
        return True
    words = unicodedata.normalize("NFKD", f"{name} {room}".casefold())
    words = "".join(c for c in words if not unicodedata.combining(c))
    return bool(re.search(r"\b(?:borav|dnev|kuhin|blagova|living|kitchen|dining)", words))


def fh_number(p, widget, name):
    match = re.match(r"^FH\s*(\d+)\b", name, re.I)
    if match:
        return int(match[1])
    # A translated widget name may have no FH number. Identify the circuit
    # independently of the two links being repaired, using its current sensor.
    current = pin(p, widget, "Current")
    target = p.target(one(outgoing(p, current), "Veza senzora Current"), current)
    ref = target.removeprefix(p.base)
    zones = set()
    for k in p.files:
        if not k.endswith(".xml") or k.rsplit("/", 2)[-2] != "logicpages":
            continue
        page = k[:-4]
        match = re.match(r"^FH\s*(\d+)\b", field(p.xml(page), "LogicPageName"), re.I)
        if not match:
            continue
        for node in p.children(page + "/logicnodes"):
            if p.xml(node).find(f".//{NS}Parameter[@Name='datapoint'][@EntityId='{ref}']") is not None:
                zones.add(int(match[1]))
                break
    return one(zones, "FH zona iz senzora Current i stranice logike")


def internal_urn(p, target):
    device = target.split("/subdevices/")[0]
    subdevice = target.split("/channels/")[0]
    channel = target.split("/internaldatapoints/")[0]
    parts = [field(p.xml(path), "LogicalName") for path in (device, subdevice, channel, target)]
    require(all(parts), f"Nepotpuna URN putanja za {target}.")
    return f"urn:gds:dp:{parts[0]}.{parts[1]}:{parts[2]}:{parts[3]}"


def add_binding(p, slot, target):
    guid = str(uuid4())
    ends = [(slot, "datapointview", ""), (target, "internaldatapoint", "5")]
    paths = []
    for owner, folder, ordered in ((slot, "internaldatapoints", ends), (target, "datapointviews", ends[::-1])):
        link = f"{owner}/{folder}/${guid}"
        node = ET.Element("Association", uaid="cv2id", uid=guid, selfurl=link,
                          removable="true", xmlns=NS[1:-1])
        for href, category, sort in ordered:
            ET.SubElement(node, "End", href=href, cat=category, uid=uid(href), sortindex=sort)
        ET.indent(node)
        require(link + ".assoc" not in p.files, f"Kolizija nove veze {link}.")
        p.files[link + ".assoc"] = ET.tostring(node, encoding="utf-8")
        paths.append(link + ".assoc")
    p.pairs[f"${guid}.assoc"] = paths


def bind(p, slot, target, label, checks):
    slot_xml = p.xml(slot)
    slot_name = field(slot_xml, "LogicalName")
    expected_type = {"OnOff": "Binary", "Set-Point": "Float"}[slot_name]
    require(field(p.xml(target), "ValueTypeUrn") == f"de.gira.schema.valuetypes.{expected_type}",
            f"{slot_name}: neočekivan tip odredišne točke {target}.")
    old_urn = field(slot_xml, "DataPointUrn")
    links = outgoing(p, slot)
    old = None
    if links:
        link = one(links, "Postojeća veza " + field(slot_xml, "LogicalName"))
        require(link.startswith(slot + "/internaldatapoints/"), f"Neočekivan tip veze {link}.")
        old = p.target(link, slot)
        require("/internaldatapoints/" in old and old_urn == internal_urn(p, old),
                f"Postojeći URN i odredište veze nisu usklađeni: {slot}.")
    else:
        require(not old_urn, f"URN bez odgovarajuće veze: {slot}.")
        require(not any(uid(slot).encode() in raw for k, raw in p.files.items() if k.endswith(".assoc")),
                f"Nepotpuna povratna veza: {slot}.")
    old_name = field(p.xml(old), "EntityName") if old else "(nepovezano)"
    wanted_name = field(p.xml(target), "EntityName")
    if old and old != target and old_name == wanted_name:
        old_name += f" [{uid(old)}]"
    checks.append(Check(label, slot_name, old_name, wanted_name, slot, f"FH.{slot_name}"))
    if old == target:
        return
    if old:
        paths, _ = p.pair(link)
        new_paths = []
        for path in paths:
            raw = p.files.pop(path)
            node = ET.fromstring(raw)
            end = one((e for e in node if e.get("href") == old), "Odredište veze")
            require(node.get("uaid") == "cv2id" and end.get("uid") == uid(old)
                    and end.get("cat") == "internaldatapoint", f"Neočekivana veza {link}.")
            new_path = path.replace(old + "/", target + "/")
            require(new_path not in p.files, f"Kolizija veze {new_path}.")
            p.files[new_path] = raw.replace(old.encode(), target.encode()).replace(
                f'uid="{uid(old)}"'.encode(), f'uid="{uid(target)}"'.encode())
            new_paths.append(new_path)
        p.pairs[link.split("/")[-1] + ".assoc"] = new_paths
    else:
        add_binding(p, slot, target)
    raw = p.files[slot + ".xml"]
    if not old_urn:
        raw = re.sub(rb"<conf:DataPointUrn\s*/>", b"<conf:DataPointUrn></conf:DataPointUrn>", raw)
    p.files[slot + ".xml"] = xml_field(raw, "DataPointUrn", escape(old_urn), escape(internal_urn(p, target)))


def fh_targets(p):
    targets = defaultdict(list)
    for k in p.files:
        if k.endswith(".xml") and k.rsplit("/", 2)[-2] == "internaldatapoints":
            name = field(p.xml(k[:-4]), "EntityName")
            match = re.fullmatch(r"FH\s*(\d+)[ _]*(Setpoint|Enable)", name.strip(), re.I)
            if match:
                targets[k.split("/subdevices/")[0], int(match[1]), match[2].lower()].append(k[:-4])
    return targets


def datapoint_rules(p, rules, selected, checks, notes):
    names = {name.casefold(): name for name in rules}
    found = set()
    for path in p.files:
        if not path.endswith(".xml") or path.rsplit("/", 2)[-2] not in ("internaldatapoints", "knxdatapoints"):
            continue
        entity = path[:-4]
        node = p.xml(entity)
        name = names.get(field(node, "EntityName").strip().casefold())
        if name is None:
            continue
        require(name not in found, f"Datapoints: više točaka ima naziv {name!r}.")
        found.add(name)
        changes = {}
        for key, wanted in rules[name].items():
            rule = "Datapoints." + key
            if selected is not None and (entity, rule) not in selected:
                continue
            old = one(node.findall(NS + key), f"{name}: {key}").text or ""
            checks.append(Check(name, key, old, wanted, entity, rule))
            if old != wanted:
                changes[key] = (old, wanted)
        if not changes:
            continue
        if "DefaultValue" in changes:
            require(field(node, "ValueTypeUrn").endswith(".Binary") and changes["DefaultValue"][1] in ("", "0", "1"),
                    f"{name}: podržane zadane vrijednosti su 0 i 1 za binarne točke ili prazno polje.")
        initial = changes.get("DefaultValueInit", (None, field(node, "DefaultValueInit")))[1]
        default = changes.get("DefaultValue", (None, field(node, "DefaultValue")))[1]
        require(initial != "defaultvalue" or default != "", f"{name}: početna vrijednost Default traži i zadanu vrijednost.")
        raw = p.files[path]
        for key, (old, wanted) in changes.items():
            if not old:
                raw = re.sub(fr"<conf:{key}\s*/>".encode(), f"<conf:{key}></conf:{key}>".encode(), raw)
            raw = xml_field(raw, key, escape(old), escape(wanted))
        p.files[path] = raw
    for name in rules:
        if name not in found:
            notes.append(f"Datapoints | {name}: nema odgovarajuće točke.")


def repair(files, config=None, groups=None, selected=None):
    config = load_rules() if config is None else config
    groups = set(GROUPS if groups is None else groups)
    rules = {section: settings for section, settings in config.items() if group(section) in groups}
    selected_rules = None if selected is None else {rule for _, rule in selected}

    def settings(section, entity=None):
        prefix = group(section) + "."
        return {key: value for key, value in rules.get(section, {}).items()
                if selected is None or (prefix + key in selected_rules and
                    (entity is None or (entity, prefix + key) in selected))}

    p = Project(files)
    targets = fh_targets(p) if settings("FH-links") else {}
    checks, notes = [], []
    kinds = set()
    selected_widgets = None if selected is None else {entity.split("/datapointviews/")[0] for entity, _ in selected}
    if settings("AC") or settings("AC-room"):
        kinds.add(AC)
    if settings("FH") or settings("FH-links"):
        kinds.add(FH)
    if settings("E1"):
        kinds.add(BINARY)
    for w in (p.children(p.base + "/channelviews") if kinds else []):
        if selected_widgets is not None and w not in selected_widgets:
            continue
        widget = p.xml(w)
        name, kind = field(widget, "EntityName"), field(widget, "ChannelTypeUrn")
        if kind not in kinds:
            continue
        try:
            if kind == BINARY:
                if not settings("E1", w):
                    continue
                named_e1 = name.strip().casefold() in {"e1", "vrata status"}
                slots = [s for s in p.children(w + "/datapointviews") if field(p.xml(s), "LogicalName") == "Binary"]
                if not named_e1 and not any(field(p.xml(s), "DataPointUrn").endswith(":E1Status") for s in slots):
                    continue
                slot = one(slots, "Priključak Binary widgeta E1")
                urn = field(p.xml(slot), "DataPointUrn")
                dest = p.target(one(p.links(slot, "knxdatapoints"), "KNX veza E1"), slot)
                require(urn.endswith(":E1Status") and field(p.xml(dest), "LogicalName") == "E1Status",
                        "Nepodudarna točka E1Status.")
                set_parameters(p, w, name, "BinaryStatus", settings("E1", w), checks, "E1")
                continue
            room = p.target(one(p.links(w, "locations"), "Prostorija widgeta"), w)
            room_name = field(p.xml(room), "EntityName")
            label = f"{name} ({room_name})"
            if kind == AC:
                set_parameters(p, w, label, "KNX.FanCoil", settings("AC", w), checks, "AC")
                if not settings("AC-room", w):
                    continue
                skip_vertical = vertical_exempt(name, room_name)
                if not skip_vertical and not re.match(r"^AC\s*\d+", name, re.I):
                    switch = pin(p, w, "OnOff")
                    for link in p.links(switch, "knxdatapoints"):
                        switch_name = field(p.xml(p.target(link, switch)), "EntityName")
                        skip_vertical |= vertical_exempt(switch_name, room_name)
                if skip_vertical:
                    notes.append(f"{label} | vertikalno usmjeravanje: izuzeto")
                else:
                    set_parameters(p, w, label, "KNX.FanCoil", settings("AC-room", w), checks, "AC")
            elif kind == FH:
                set_parameters(p, w, label, "KNX.Heating", settings("FH", w), checks, "FH")
                links = {}
                for slot_name, suffix in settings("FH-links").items():
                    slot = pin(p, w, slot_name)
                    if selected is None or (slot, f"FH.{slot_name}") in selected:
                        links[slot] = suffix.lower()
                if links:
                    zone = fh_number(p, w, name)
                    device = p.target(one(p.links(w, "devices"), "Uređaj FH widgeta"), w)
                    for slot, suffix in links.items():
                        target = one(targets[device, zone, suffix], f"Odredište FH{zone} {suffix}")
                        bind(p, slot, target, label, checks)
        except ValueError as exc:
            raise ValueError(f"{name} [{uid(w)}]: {exc}") from exc
    if settings("Notifications", p.base):
        wanted = rules["Notifications"]["OnDelayBy"]
        delay = repair_notification_delay(p, wanted)
        if delay is None:
            notes.append("Notifications | projekt nema stranica logike")
        else:
            checks.append(Check("Notifications (E1 Status → On/off delay)", "OnDelayBy", delay, wanted,
                                p.base, "Notifications.OnDelayBy"))
    if settings("G1"):
        devices = [path[:-4] for path in files if path.endswith(".xml") and path.rsplit("/", 2)[-2] == "devices"]
        found = False
        for device in devices:
            node = p.xml(device)
            model = field(node, "DeviceType")
            if model not in ("GIG1LXKXIP", "GIGC02LXIP"):
                continue
            found = True
            sub = one((s for s in p.children(device + "/subdevices") if field(p.xml(s), "LogicalName") == model),
                      "G1 poduređaj " + model)
            set_parameters(p, sub, field(node, "EntityName"), "", settings("G1", sub), checks, "G1", device=True)
        if not found:
            notes.append("G1 | nema podržanog G1 uređaja")
    if rules.get("Datapoints"):
        datapoint_rules(p, rules["Datapoints"], selected, checks, notes)
    return checks, notes

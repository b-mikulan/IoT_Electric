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
from .notification_delay import ON_DELAY, repair_notification_delay
from .project import NS, Project, field, one, require, uid, xml_field


AC = "de.gira.schema.channels.KNX.FanCoil"
FH = "de.gira.schema.channels.KNX.HeatingCoolingSwitchable"
BINARY = "de.gira.schema.channels.Binary"
RANGE = {"SetPointRangeMin": "16", "SetPointRangeMax": "30"}
FAN = {"ShowFanSpeedLevel": "True", "FanSpeedLevel": "3", **RANGE,"StepSize":"0.5"}
VERTICAL = {
    "ShowFanUpDownLevel": "True", "ShowFanUpDownStopMove": "True", "FanUpDownLevel": "4",
    "FanUpDownLevelStop": "0", "FanUpDownLevelMove": "255",
    **{f"FanUpDownLevel{i}": str(i) for i in range(1, 5)},
}
HEATING = {**RANGE, "StepSize":"0.5","TileViewTemperature": "Setpoint", "StatusType": "Mode", "HeatCool": "Heating"}
DOOR = {"OnColor": "Orange", "OffColor": "Grey", "OnText": "Vrata otvorena", "OffText": "Vrata zatvorena"}


@dataclass(frozen=True)
class Check:
    widget: str
    setting: str
    old: str
    wanted: str

    @property
    def changed(self):
        return self.old != self.wanted


def set_parameters(p, widget, label, prefix, settings, checks):
    nodes = p.xml(widget).findall(f"{NS}FunctionParameters[@ParameterSet='Visu']/*")
    for key, wanted in settings.items():
        parameter = prefix + "." + key
        node = one((x for x in nodes if x.get("id") == parameter), parameter)
        old = node.text or ""
        value_type = node.get("type")
        if value_type == "enum":
            require(wanted in node.get("values", "").split(";"), f"{parameter}: nepodržana opcija {wanted}.")
        equivalent = old == wanted
        if value_type in ("float", "integer"):
            try:
                equivalent = Decimal(old) == Decimal(wanted)
            except InvalidOperation as exc:
                raise ValueError(f"{parameter}: neispravna brojčana vrijednost {old!r}.") from exc
        elif value_type == "bool":
            equivalent = old.lower() == wanted.lower()
        if not equivalent:
            path = widget + ".xml"
            p.files[path] = replace_parameter_value(p.files[path], parameter, old, wanted)
        checks.append(Check(label, parameter, old, old if equivalent else wanted))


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
    checks.append(Check(label, slot_name, old_name, wanted_name))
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


def repair(files):
    p = Project(files)
    targets = fh_targets(p)
    checks, notes = [], []
    for w in p.children(p.base + "/channelviews"):
        widget = p.xml(w)
        name, kind = field(widget, "EntityName"), field(widget, "ChannelTypeUrn")
        if kind not in (AC, FH, BINARY):
            continue
        try:
            if kind == BINARY:
                named_e1 = name.strip().casefold() in {"e1", "vrata status"}
                slots = [s for s in p.children(w + "/datapointviews") if field(p.xml(s), "LogicalName") == "Binary"]
                if not named_e1 and not any(field(p.xml(s), "DataPointUrn").endswith(":E1Status") for s in slots):
                    continue
                slot = one(slots, "Priključak Binary widgeta E1")
                urn = field(p.xml(slot), "DataPointUrn")
                dest = p.target(one(p.links(slot, "knxdatapoints"), "KNX veza E1"), slot)
                require(urn.endswith(":E1Status") and field(p.xml(dest), "LogicalName") == "E1Status",
                        "Nepodudarna točka E1Status.")
                set_parameters(p, w, name, "BinaryStatus", DOOR, checks)
                continue
            room = p.target(one(p.links(w, "locations"), "Prostorija widgeta"), w)
            room_name = field(p.xml(room), "EntityName")
            label = f"{name} ({room_name})"
            if kind == AC:
                set_parameters(p, w, label, "KNX.FanCoil", FAN, checks)
                skip_vertical = vertical_exempt(name, room_name)
                if not skip_vertical and not re.match(r"^AC\s*\d+", name, re.I):
                    switch = pin(p, w, "OnOff")
                    for link in p.links(switch, "knxdatapoints"):
                        switch_name = field(p.xml(p.target(link, switch)), "EntityName")
                        skip_vertical |= vertical_exempt(switch_name, room_name)
                if skip_vertical:
                    notes.append(f"{label} | vertikalno usmjeravanje: izuzeto")
                else:
                    set_parameters(p, w, label, "KNX.FanCoil", VERTICAL, checks)
            elif kind == FH:
                zone = fh_number(p, w, name)
                device = p.target(one(p.links(w, "devices"), "Uređaj FH widgeta"), w)
                set_parameters(p, w, label, "KNX.Heating", HEATING, checks)
                for slot_name, suffix in (("Set-Point", "setpoint"), ("OnOff", "enable")):
                    target = one(targets[device, zone, suffix], f"Odredište FH{zone} {suffix}")
                    bind(p, pin(p, w, slot_name), target, label, checks)
        except ValueError as exc:
            raise ValueError(f"{name} [{uid(w)}]: {exc}") from exc
    delay = repair_notification_delay(p)
    if delay is None:
        notes.append("Notifications | projekt nema stranica logike")
    else:
        checks.append(Check("Notifications (E1 Status → On/off delay)", "OnDelayBy", delay, ON_DELAY))
    return checks, notes

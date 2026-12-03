"""Synchronize the E1 notification timer in the editor and executable graph."""

import re

from .logic import load_graph, save_graph
from .project import NS, field, one, require, uid


ON_DELAY = "00:02:00"
EVENT = "LogicModule.Nodes.DatapointEvent"
DELAY = "LogicModule.Nodes.OnOffDelay"


def repair_notification_delay(project, wanted=ON_DELAY):
    pages = [k[:-4] for k in project.files if k.endswith(".xml") and k.rsplit("/", 2)[-2] == "logicpages"]
    if not pages:
        return None
    page = one((p for p in pages if field(project.xml(p), "LogicPageName").strip().casefold()
                in {"notifications", "obavijesti"}), "Stranica Notifications")
    nodes = {uid(p): project.xml(p) for p in project.children(page + "/logicnodes")}
    sources = set()
    for node_id, node in nodes.items():
        if field(node, "Type") == EVENT:
            param = one(node.findall(f"{NS}Inputs/{NS}Parameter[@Name='datapoint']"), "Točka ulaza Notifications")
            ref = param.get("EntityId", "")
            if "/knxdatapoints/" in ref and field(project.xml(project.base + ref), "LogicalName") == "E1Status":
                sources.add(node_id)
    edges = [project.xml(p) for p in project.children(page + "/logicconnections")]
    source, timer = one(((field(e, "From"), field(e, "To")) for e in edges if field(e, "From") in sources
                         and field(e, "FromName") == "Output" and field(e, "ToName") == "Input"
                         and field(nodes[field(e, "To")], "Type") == DELAY),
                        "Notifications: veza E1 Status → On/off delay")
    timer_inputs = [field(e, "ToName") for e in edges if field(e, "To") == timer]
    require(timer_inputs.count("Input") == 1 and "OnDelayBy" not in timer_inputs,
            "Notifications: ulaz ili vrijeme uključivanja ima dodatnu vezu.")
    param = one(nodes[timer].findall(f"{NS}Inputs/{NS}Parameter[@Name='OnDelayBy']"), "OnDelayBy")
    before = param.get("Value", "")
    require(param.get("EffectivePortType") == "TIMESPAN" and param.get("IsNull", "").lower() == "false"
            and param.get("IsConnected", "").lower() != "true"
            and re.fullmatch(r"(?:\d+\.)?\d{2}:[0-5]\d:[0-5]\d(?:\.\d{1,7})?", before),
            "Notifications: očekivana je konstantna vrijednost OnDelayBy.")

    record = load_graph(project, page, node_id=timer)
    graph = record[-1]
    by_id = {n["Id"]: i for i, n in enumerate(graph["Nodes"])}
    require(len(by_id) == len(graph["Nodes"]) and source in by_id, "Notifications: neusklađeni ID-evi čvorova.")
    event = graph["Nodes"][by_id[source]]
    block = graph["Nodes"][by_id[timer]]
    require(event["Type"] == EVENT and event["Config"]["datapoint"]["Address"].endswith(":E1Status")
            and block["Type"] == DELAY and block["Config"]["OnDelayBy"] == before,
            "Notifications: XML i izvršni zapis E1 timera razlikuju se.")
    incoming = [e for e in graph["Connections"] if e["TgtNode"] == str(by_id[timer])]
    wire = one((e for e in incoming if e["TgtPort"] == "Input"), "Notifications: izvršna veza na Input")
    require(wire["SrcNode"] == str(by_id[source]) and wire["SrcPort"] == "Output"
            and all(e["TgtPort"] != "OnDelayBy" for e in incoming),
            "Notifications: izvršna veza E1 timera razlikuje se od XML-a.")
    if before != wanted:
        path = f"{page}/logicnodes/${timer}.xml"
        pattern = rb'(<conf:Parameter\b(?=[^>]*\sName="OnDelayBy")[^>]*?\sValue=")' + re.escape(before.encode()) + b'"'
        raw, count = re.subn(pattern, lambda m: m[1] + wanted.encode() + b'"', project.files[path])
        require(count == 1, "Notifications: neprepoznat XML zapis OnDelayBy.")
        project.files[path] = raw
        block["Config"]["OnDelayBy"] = wanted
        save_graph(project, page, *record)
    return before

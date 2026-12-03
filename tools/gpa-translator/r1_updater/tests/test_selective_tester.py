import tempfile
import unittest
from pathlib import Path

from gpa_translator.translate import NS
from r1_updater.rule_config import load_rules
from r1_updater.tester import check_output_folder, checked_repair, project_sources
from r1_updater.widget_rules import repair


class SelectiveTesterTests(unittest.TestCase):
    def setUp(self):
        self.base = "projects/$p"
        device = self.base + "/projectparts/$pp/devices/$g1"
        self.sub = device + "/subdevices/$sub"
        self.dp = self.base + "/internaldatapoints/$br1"
        self.files = {self.base + ".xml": b""}

        def xml(path, tag, body):
            self.files[path + ".xml"] = (
                f'<conf:{tag} xmlns:conf="{NS[1:-1]}"><conf:EntityId>{path.split("$")[-1]}</conf:EntityId>'
                + body + f"</conf:{tag}>").encode()

        xml(device, "Device", "<conf:EntityName>Kat 1</conf:EntityName><conf:DeviceType>GIGC02LXIP</conf:DeviceType>")
        xml(self.sub, "Device", '<conf:LogicalName>GIGC02LXIP</conf:LogicalName>'
            '<conf:DeviceParameters ParameterSet="Visu">'
            '<FloorCallMelody id="FloorCall.Melody" type="integer" defaultValue="1" min="1" max="13">1</FloorCallMelody>'
            '<DoorMelody id="Door.Melody" type="integer">1</DoorMelody></conf:DeviceParameters>')
        xml(self.dp, "InternalDataPoint", "<conf:EntityName>BR1 Enable</conf:EntityName>"
            "<conf:ValueTypeUrn>de.gira.schema.valuetypes.Binary</conf:ValueTypeUrn>"
            "<conf:DefaultValueInit>none</conf:DefaultValueInit><conf:DefaultValue />"
            "<conf:SaveValue>false</conf:SaveValue>")
        self.config = {"G1": {"FloorCall.Melody": "2"}, "Datapoints": {
            "BR1 Enable": {"DefaultValueInit": "defaultvalue", "DefaultValue": "1", "SaveValue": "true"}}}

    def test_selected_point_or_melody_only(self):
        baseline = self.files.copy()
        preview, _ = checked_repair(baseline.copy(), self.config, None)
        self.assertEqual(len(preview), 4)
        for rule, entity, before, after in (
            ("G1.FloorCall.Melody", self.sub, b">1</FloorCallMelody>", b">2</FloorCallMelody>"),
            ("Datapoints.SaveValue", self.dp, b">false</conf:SaveValue>", b">true</conf:SaveValue>"),
        ):
            selected = {c.key: (c.old, c.wanted) for c in preview if c.rule == rule}
            files = baseline.copy()
            checked_repair(files, self.config, None, selected)
            self.assertEqual(files, {**baseline, entity + ".xml": baseline[entity + ".xml"].replace(before, after)})
            with self.assertRaisesRegex(ValueError, "Ponovite pregled"):
                checked_repair(files.copy(), self.config, None, selected)

    def test_invalid_melody_and_partial_default(self):
        self.config["G1"]["FloorCall.Melody"] = "14"
        with self.assertRaisesRegex(ValueError, "izvan granice"):
            repair(self.files.copy(), self.config, ["G1"])
        with self.assertRaisesRegex(ValueError, "zadanu vrijednost"):
            checked_repair(self.files.copy(), self.config, ["Datapoints"],
                           {(self.dp, "Datapoints.DefaultValueInit"): ("none", "defaultvalue")})

    def test_recursive_sources_and_invalid_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("C1/kat/stan.gpa", "C2/stan.GPA", "C2/biljeske.txt"):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            self.assertEqual([p.relative_to(root).as_posix() for p in project_sources(root)],
                             ["C1/kat/stan.gpa", "C2/stan.GPA"])
            with self.assertRaises(ValueError):
                check_output_folder(root, root/"izlaz")
            rules = root / "pravila.json"
            rules.write_text('{"G1": {}, "G1": {}}', encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Ponovljeni"):
                load_rules(rules)

import unittest

from gpa_translator.translate import NS
from r1_updater.project import Project, field, uid
from r1_updater.widget_rules import bind, set_parameters, vertical_exempt


class WidgetRuleTests(unittest.TestCase):
    def test_vertical_exclusions(self):
        for name, room in [("AC1", "Room"), ("AC1.2", "Soba"), ("AC2", "Kitchen"),
                           ("Klima blagovaonica", ""), ("Klima", "Living / Dining")]:
            self.assertTrue(vertical_exempt(name, room))
        self.assertFalse(vertical_exempt("AC10", "Bedroom"))
        self.assertFalse(vertical_exempt("Klima dječja 1", "Dječja soba 1"))

    def test_parameter_default_and_unrelated_settings_survive(self):
        widget = "projects/$p/channelviews/$w"
        raw = (f'<conf:ChannelView xmlns:conf="{NS[1:-1]}"><conf:EntityId>w</conf:EntityId>'
               '<conf:FunctionParameters ParameterSet="Visu">'
               '<Level id="Fan.Level" defaultValue="3" type="integer">4</Level>'
               '<Minimum id="Fan.Minimum" type="float">16.0</Minimum>'
               '</conf:FunctionParameters></conf:ChannelView>').encode()
        project = Project({"projects/$p.xml": b"", widget + ".xml": raw})
        checks = []
        set_parameters(project, widget, "AC2", "Fan", {"Level": "3", "Minimum": "16"}, checks)
        self.assertEqual([x.changed for x in checks], [True, False])
        self.assertEqual(project.files[widget + ".xml"], raw.replace(b">4<", b">3<"))

    def test_missing_and_misdirected_fh_link(self):
        base = "projects/$p"
        device = base + "/projectparts/$pp/devices/$device"
        sub = device + "/subdevices/$sub"
        channel = sub + "/channels/$var"
        old = channel + "/internaldatapoints/$three"
        target = channel + "/internaldatapoints/$four"
        slot = base + "/channelviews/$w/datapointviews/$slot"
        files = {base + ".xml": b""}
        for path, logical, name in [(device, "X1", ""), (sub, "Gira", ""), (channel, "VAR", ""),
                                    (old, "FH3Setpoint", "FH3 Setpoint"), (target, "FH4Setpoint", "FH4 Setpoint"),
                                    (slot, "Set-Point", "Set-Point")]:
            files[path + ".xml"] = (
                f'<conf:Entity xmlns:conf="{NS[1:-1]}"><conf:EntityId>{uid(path)}</conf:EntityId>'
                f'<conf:EntityName>{name}</conf:EntityName><conf:LogicalName>{logical}</conf:LogicalName>'
                '<conf:ValueTypeUrn>de.gira.schema.valuetypes.Float</conf:ValueTypeUrn>'
                '<conf:DataPointUrn /></conf:Entity>').encode()
        p = Project(files)
        checks = []
        bind(p, slot, old, "FH4", checks)
        forward, = p.links(slot, "internaldatapoints")
        self.assertEqual(p.target(forward, slot), old)
        bind(p, slot, target, "FH4", checks)
        reread = Project(files.copy())
        self.assertEqual(reread.target(forward, slot), target)
        reverse, = reread.links(target, "datapointviews")
        self.assertEqual(reread.target(reverse, target), slot)
        self.assertFalse(reread.links(old, "datapointviews"))
        self.assertEqual(field(reread.xml(slot), "DataPointUrn"), "urn:gds:dp:X1.Gira:VAR:FH4Setpoint")
        bind(reread, slot, target, "FH4", checks)
        self.assertEqual(reread.files, files)
        self.assertEqual([x.changed for x in checks], [True, True, False])

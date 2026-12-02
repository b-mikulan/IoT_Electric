import json
import unittest

from r1_updater.logic import digest, json_bytes
from r1_updater.notification_delay import DELAY, EVENT, ON_DELAY, repair_notification_delay
from r1_updater.project import NS, Project, uid


class NotificationDelayTests(unittest.TestCase):
    def setUp(self):
        base = "projects/$p"
        app = base + "/applications/$app"
        logic = app + "/logic/$logic"
        page = logic + "/logicpages/$00000001-0000-4000-8000-000000000001"
        point = "/projectparts/$pp/knxdatapoints/$door"
        files = {base + ".xml": b""}

        def entity(path, content):
            files[path + ".xml"] = (f'<conf:Entity xmlns:conf="{NS[1:-1]}">'
                                    f'<conf:EntityId>{uid(path)}</conf:EntityId>{content}</conf:Entity>').encode()

        entity(base + point, "<conf:LogicalName>E1Status</conf:LogicalName>")
        entity(page, "<conf:LogicPageName>Notifications</conf:LogicPageName><conf:DeviceId>d</conf:DeviceId>"
                     "<conf:IsActive>True</conf:IsActive>")
        entity(logic + "/devicetiles/$tile", "<conf:DeviceId>d</conf:DeviceId>"
                                             "<conf:TableOfContents>manifest</conf:TableOfContents>")
        entity(page + "/logicnodes/$source", f'<conf:Type>{EVENT}</conf:Type><conf:Inputs>'
               f'<conf:Parameter Name="datapoint" EntityId="{point}"/></conf:Inputs>')
        self.timer = page + "/logicnodes/$timer.xml"
        entity(self.timer[:-4], f'<conf:Type>{DELAY}</conf:Type><conf:Inputs>'
               '<conf:Parameter Name="OnDelayBy" Value="00:00:30" EffectivePortType="TIMESPAN" IsNull="FALSE"/>'
               '<conf:Parameter Name="OffDelayBy" Value="00:00:30"/></conf:Inputs>')
        entity(page + "/logicconnections/$edge", "<conf:From>source</conf:From><conf:To>timer</conf:To>"
               "<conf:FromName>Output</conf:FromName><conf:ToName>Input</conf:ToName>")
        graph = {"PageId": uid(page), "PageName": "Notifications",
                 "Nodes": [{"Id": "source", "Type": EVENT, "Config": {"datapoint": {"Address": "urn:knx:E1Status"}}},
                           {"Id": "timer", "Type": DELAY, "Config": {"OnDelayBy": "00:00:30", "OffDelayBy": "00:00:30"}}],
                 "Connections": [{"SrcNode": "0", "SrcPort": "Output", "TgtNode": "1", "TgtPort": "Input"}]}
        self.app = app
        self.manifest = app + "/roots/$manifest.bin"
        entries = []
        for uri, g in [("files/$other", dict(graph, Nodes=[], Connections=[])), ("files/$target", graph)]:
            data = json_bytes([g])
            files[app + "/" + uri + ".bin"] = data
            entries.append({"Uri": uri, "Hash": digest(data), "IsActive": True})
        files[self.manifest] = json_bytes({"Graphs": entries})
        self.files = files

    def test_only_on_delay_in_target_branch_changes(self):
        old_xml = self.files[self.timer]
        old_other = self.files[self.app + "/files/$other.bin"]
        self.assertEqual(repair_notification_delay(Project(self.files)), "00:00:30")
        self.assertEqual(self.files[self.timer], old_xml.replace(b'Name="OnDelayBy" Value="00:00:30"',
                                                                 b'Name="OnDelayBy" Value="00:02:00"'))
        self.assertEqual(self.files[self.app + "/files/$other.bin"], old_other)
        entry = json.loads(self.files[self.manifest])["Graphs"][1]
        data = self.files[self.app + "/" + entry["Uri"] + ".bin"]
        self.assertEqual(entry["Hash"], digest(data))
        self.assertEqual(json.loads(data)[0]["Nodes"][1]["Config"], {"OnDelayBy": ON_DELAY, "OffDelayBy": "00:00:30"})
        frozen = self.files.copy()
        self.assertEqual(repair_notification_delay(Project(self.files)), ON_DELAY)
        self.assertEqual(self.files, frozen)

    def test_conflicting_editor_value_stops_before_writing(self):
        self.files[self.timer] = self.files[self.timer].replace(b'Name="OnDelayBy" Value="00:00:30"',
                                                                 b'Name="OnDelayBy" Value="00:01:00"')
        before = self.files.copy()
        with self.assertRaisesRegex(ValueError, "XML i izvršni zapis"):
            repair_notification_delay(Project(self.files))
        self.assertEqual(self.files, before)

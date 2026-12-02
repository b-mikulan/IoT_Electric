from io import StringIO
import unittest

from r1_updater.tester import NS, report_datapoints


class DatapointReportTests(unittest.TestCase):
    def test_room_name_uses_display_label_and_read_only_fields(self):
        files = {}
        for folder, name in (("internaldatapoints", "BR1 Enable"), ("knxdatapoints", "BR1 NightReduction"),
                             ("internaldatapoints", "BR10 Enable"), ("internaldatapoints", "WC Enable")):
            files[f"channel/{folder}/{name}.xml"] = (
                f'<Point xmlns="{NS[1:-1]}"><EntityName>{name}</EntityName><LogicalName>BR1Enable</LogicalName>'
                '<DefaultValueInit>none</DefaultValueInit><DefaultValue/><SaveValue>false</SaveValue>'
                '</Point>').encode()
        original = files.copy()
        report = StringIO()
        report_datapoints(files, "br1", report)
        lines = report.getvalue().splitlines()
        self.assertEqual(len(lines), 2)
        self.assertIn("BR1 Enable (interni)", lines[0])
        self.assertIn("BR1 NightReduction (KNX)", lines[1])
        self.assertIn("Initial value: none | Default value: (prazno) | Keep value: false", lines[0])
        self.assertEqual(files, original)
        empty = StringIO()
        report_datapoints(files, "BR2", empty)
        self.assertIn("Nema odgovarajuće točke", empty.getvalue())

        combined = StringIO()
        report_datapoints(files, ["BR1", "BR1 Enable", "WC", "BR2"], combined)
        lines = combined.getvalue().splitlines()
        self.assertEqual(len(lines), 4)
        self.assertEqual(sum("BR1 Enable (interni)" in line for line in lines), 1)
        self.assertIn("WC Enable (interni)", lines[2])
        self.assertEqual(lines[3], "[DATAPOINT] BR2 | Nema odgovarajuće točke.")

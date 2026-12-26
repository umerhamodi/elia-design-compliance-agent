import os, sys, unittest
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import app

class EngineTest(unittest.TestCase):
    def setUp(self):
        docs, std = app.starter_payload()
        self.r = app.run_checks(docs, std)
        self.rules = [f["rule"] for f in self.r["findings"]]

    def test_starter_counts(self):
        self.assertEqual((self.r["entities_found"], self.r["mentions"]), (9, 16))
        self.assertEqual(len(self.r["findings"]), 10)

    def test_critical_clearance_with_clause(self):
        f = self.r["findings"][0]
        self.assertEqual((f["severity"], f["rule"]), ("Critical", "R2-CLEARANCE"))
        self.assertIn("STD-6.1", f["clause"])
        self.assertEqual(f["sources"][0]["line"], 8)

    def test_voltage_mismatch_traceable(self):
        f = next(f for f in self.r["findings"] if f["rule"] == "R1-VOLTAGE-MISMATCH")
        self.assertEqual(len(f["sources"]), 2)

    def test_csv_voltage_column_parsed_no_false_missing(self):
        titles = [f["title"] for f in self.r["findings"]]
        self.assertFalse(any(t.startswith("CAP-701: no voltage") for t in titles))

    def test_clean_design_passes(self):
        docs = [{"name": "a.txt", "text": "Revision: A\nApproved: X\nCB-101 Breaker 220 kV, 3150 A, clearance 3.5 m\n"},
                {"name": "bom.csv", "text": "tag,voltage_kv,current_a\nCB-101,220,3150\n"}]
        r = app.run_checks(docs, "min_clearance: 3.0 m\nallowed voltage levels: 220 kV\n")
        self.assertEqual(r["findings"], [])
        self.assertEqual(r["compliance_score"], 100)

    def test_json_standards(self):
        std = app.parse_standards('{"min_clearance_m": 2.0, "allowed_voltages_kv": [33]}')
        self.assertEqual(std["min_clearance_m"], 2.0)

    def test_suppression_learning(self):
        import json, tempfile
        fb = {"decisions": {}, "suppressed": [self.r["findings"][0]["pattern"]]}
        old = app.FEEDBACK
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as t:
            json.dump(fb, t); app.FEEDBACK = t.name
        try:
            docs, std = app.starter_payload()
            r = app.run_checks(docs, std)
            self.assertEqual(r["suppressed_count"], 1)
            self.assertNotIn("R2-CLEARANCE", [f["rule"] for f in r["findings"]])
        finally:
            app.FEEDBACK = old

if __name__ == "__main__":
    unittest.main()

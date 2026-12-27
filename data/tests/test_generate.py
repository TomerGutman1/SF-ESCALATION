import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
import generate  # noqa: E402


class SampleDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = generate.build()

    def test_counts_match_the_plan(self):
        self.assertEqual(len(self.data["accounts"]), 15)
        self.assertEqual(len(self.data["cases"]), 150)
        self.assertEqual(len(self.data["articles"]), 30)

    def test_same_records_every_time(self):
        self.assertEqual(self.data, generate.build())

    def test_ids_are_unique(self):
        for kind in ("cases", "articles"):
            ids = [record["id"] for record in self.data[kind]]
            self.assertEqual(len(ids), len(set(ids)))

    def test_no_placeholder_is_left(self):
        self.assertNotIn("{", str([(c["description"], c["comments"], c["resolution"]) for c in self.data["cases"]]))
        self.assertNotIn("{", "".join(a["body"] for a in self.data["articles"]))

    def test_open_cases_do_not_give_the_answer(self):
        for case in self.data["cases"]:
            if case["escalated"]:
                self.assertIsNone(case["area"])
                self.assertIsNone(case["resolution"])

    def test_every_cause_has_four_solved_cases(self):
        solved = Counter(c["resolution"].split(". Fix:")[0] for c in self.data["cases"] if c["resolution"])
        self.assertEqual(len(solved), 25)
        self.assertGreaterEqual(min(solved.values()), 4)

    def test_response_deadline_follows_the_service_level(self):
        sla = {a["key"]: a["sla"] for a in self.data["accounts"]}
        for case in self.data["cases"]:
            if case["escalated"]:
                hours = generate.RESPONSE_HOURS[sla[case["account"]]]
                start = generate.datetime.fromisoformat(case["escalated_at"])
                due = generate.datetime.fromisoformat(case["response_due"])
                self.assertEqual((due - start).total_seconds(), hours * 3600)

    def test_search_documents_are_current_and_hold_no_open_case(self):
        documents = generate.search_documents(self.data)
        open_ids = {c["id"] for c in self.data["cases"] if c["escalated"]}
        self.assertEqual(len(documents), 140)
        self.assertFalse(open_ids & {d["id"] for d in documents})
        self.assertNotIn(".example", str(documents))
        self.assertEqual(documents, generate.read("search_documents.json"))


if __name__ == "__main__":
    unittest.main()

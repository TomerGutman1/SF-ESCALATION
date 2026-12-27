import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).parents[2]
sys.path.insert(0, str(ROOT / "evals"))
try:
    import judge
except ModuleNotFoundError as missing:  # pydantic comes with the agent
    raise unittest.SkipTest(str(missing))


class JudgeTest(unittest.TestCase):
    def test_agreement(self):
        self.assertEqual(
            judge.agreement([5, 3, 2], [5, 4, 5]),
            {"exact": 0.333, "within_one": 0.667, "mean_gap": 1.33, "biggest_gap": 3},
        )
        with self.assertRaises(ValueError):
            judge.agreement([1], [])

    def test_every_sample_has_a_reference_that_says_who_gave_it(self):
        reference = json.loads((ROOT / "evals/reference_ratings.json").read_text(encoding="utf-8"))
        samples = json.loads((ROOT / "web/lib/samples.json").read_text(encoding="utf-8"))
        self.assertEqual({s["id"] for s in samples}, set(reference["ratings"]))
        self.assertIn("not ratings by a person", reference["rater"])


if __name__ == "__main__":
    unittest.main()

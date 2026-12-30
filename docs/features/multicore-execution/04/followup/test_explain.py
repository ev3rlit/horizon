"""Synthetic checks for post-hoc diagnostics. No product calls or measured data."""

import unittest
from decimal import Decimal as D

from explain import excess, sensitivity, within


class RankTests(unittest.TestCase):
    def test_ties_on_symmetric_limits(self):
        for x, y in [(100, 105), (105, 100)]:
            self.assertTrue(within(x, y))
            self.assertFalse(within(x, y + 1 if x < y else y - 1))

    def test_count_the_first_observation_past_the_allowance(self):
        for n in (100, 500):
            count = n // 20
            fast = [100] * n
            slow = [105] * (n - count) + [200] * count
            self.assertEqual(excess(fast, slow), 0)
            slow[0] = 106
            self.assertEqual(excess(fast, slow), 1)

    def test_swapping_labels_preserves_excess_and_original_samples(self):
        fast = ([100] * 100, [100] * 100, [D(0)] * 100)
        slow = ([110] * 100, [100] * 100, [D(10)] * 100)
        for a, b, label in [(fast, slow, "B"), (slow, fast, "A")]:
            r = sensitivity(a, b)
            self.assertEqual((r["slower"], r["excess"], r["p95_ok"]), (label, 95, 0))
            self.assertEqual((r["cpu95_ok"], r["less_50_ok"], r["less_100_ok"]), (1, 1, 1))
        self.assertEqual(slow[0], [110] * 100)


if __name__ == "__main__":
    unittest.main()

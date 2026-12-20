"""Offline checks for trade accounting and chronological strategy selection."""

import json
import unittest

import numpy as np
import pandas as pd

if __package__:
    from .strategies import build_comparison, simulate
else:
    from strategies import build_comparison, simulate


def opens(*values):
    # The first interval spans Friday to Monday.
    return pd.Series(values, index=pd.bdate_range("2025-01-03", periods=len(values)))


class TradeTests(unittest.TestCase):
    def test_long_and_short_keep_fixed_units_until_final_liquidation(self):
        for side, exit_price in [(1, 110), (-1, 90)]:
            with self.subTest(side=side):
                stats, curve = simulate(
                    opens(100, 120, exit_price), np.array([side, side]), 10, 0
                )
                fees = (100 + exit_price) * 0.001
                self.assertEqual(stats["trades"], 1)
                self.assertEqual(stats["grossReturnPct"], 10)
                self.assertAlmostEqual(stats["netReturnPct"], 10 - fees, places=2)
                self.assertAlmostEqual(
                    stats["doubleCostReturnPct"], 10 - 2 * fees, places=2
                )
                self.assertAlmostEqual(curve[-1], 10 - fees, places=2)

    def test_reversal_exits_long_and_enters_short_at_same_open(self):
        stats, _ = simulate(opens(100, 110, 99), np.array([1, -1]), 10, 0)
        expected = (1.1 - 0.001 * 2.1) * (1.1 - 0.001 * 1.9)
        self.assertEqual(stats["trades"], 2)
        self.assertEqual(stats["grossReturnPct"], 21)
        self.assertAlmostEqual(stats["netReturnPct"], 100 * (expected - 1), places=2)

    def test_carry_includes_weekend_and_is_fixed_in_double_cost_scenario(self):
        stats, _ = simulate(opens(100, 101), np.array([1]), 10, 365)
        # Annual carry of 365 bps costs 3 bps over this interval.
        self.assertAlmostEqual(stats["netReturnPct"], 1 - 0.201 - 0.03, places=2)
        self.assertAlmostEqual(stats["doubleCostReturnPct"], 1 - 0.402 - 0.03, places=2)
        self.assertAlmostEqual(stats["breakEvenBps"], 0.97 / 201 * 10_000, delta=0.01)

    def test_gross_gain_can_be_a_net_loss_from_initial_equity(self):
        stats, _ = simulate(opens(100, 100.1), np.array([1]), 10, 0)
        self.assertGreater(stats["grossReturnPct"], 0)
        self.assertLess(stats["netReturnPct"], 0)
        self.assertEqual(stats["winRatePct"], 0)
        self.assertAlmostEqual(stats["drawdownPct"], -0.1001, places=2)

    def test_short_wipeout_prevents_recovery_in_every_cost_scenario(self):
        stats, curve = simulate(opens(100, 201, 90, 110), np.array([-1, -1, 1]), 10, 0)
        np.testing.assert_equal(curve[1:], -100)
        self.assertEqual(stats["trades"], 1)
        self.assertEqual(stats["netReturnPct"], -100)
        self.assertEqual(stats["grossReturnPct"], -100)
        self.assertEqual(stats["doubleCostReturnPct"], -100)
        self.assertEqual(stats["breakEvenBps"], 0)

    def test_higher_fees_can_exhaust_equity_before_the_trade_exits(self):
        stats, _ = simulate(opens(100, 199.85, 90), np.array([-1, -1]), 10, 365)
        self.assertEqual(stats["grossReturnPct"], 10)
        self.assertGreater(stats["netReturnPct"], 0)
        self.assertEqual(stats["doubleCostReturnPct"], -100)
        # 15 bps of equity remain on Monday before the entry fee and 3 days' carry.
        self.assertAlmostEqual(stats["breakEvenBps"], 12, delta=0.001)

    def test_cash_pays_no_costs_or_financing(self):
        stats, curve = simulate(opens(100, 50, 110), np.zeros(2), 20, 365)
        np.testing.assert_equal(curve, 0)
        self.assertEqual(stats["trades"], 0)
        self.assertEqual(stats["netReturnPct"], 0)
        self.assertEqual(stats["exposurePct"], 0)
        self.assertIsNone(stats["winRatePct"])
        self.assertIsNone(stats["breakEvenBps"])


class SelectionTests(unittest.TestCase):
    def test_holdout_shock_cannot_change_selection_or_earlier_returns(self):
        rng = np.random.default_rng(451)
        prices = 100 * np.exp(rng.normal(0, 0.012, 499).cumsum())
        bars = pd.DataFrame(
            {
                "Open": prices,
                "High": prices * 1.02,
                "Low": prices * 0.98,
                "Close": prices * (1 + rng.uniform(-0.01, 0.01, 499)),
            },
            index=pd.bdate_range("2024-01-01", periods=len(prices)),
        )
        original = build_comparison(bars, 10, 0)
        json.dumps(original, allow_nan=False)
        self.assertLessEqual(original["validation"]["end"], original["test"]["start"])
        scores = {s["id"]: s["validation"] for s in original["strategies"]}
        best_net = max(s["netReturnPct"] for s in scores.values())
        self.assertEqual(scores[original["selectedId"]]["netReturnPct"], best_net)

        split = len(original["curve"]) // 2
        cutoff = original["curve"][split]["date"]
        bars.loc[cutoff:] *= 0.7
        shocked = build_comparison(bars, 10, 0)
        self.assertEqual(original["selectedId"], shocked["selectedId"])
        self.assertEqual(
            scores, {s["id"]: s["validation"] for s in shocked["strategies"]}
        )
        self.assertEqual(original["curve"][:split], shocked["curve"][:split])
        self.assertLess(
            shocked["curve"][-1]["returns"]["hold"],
            original["curve"][-1]["returns"]["hold"],
        )

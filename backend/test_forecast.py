"""Deterministic walk-forward checks using synthetic trading sessions."""

import json
import unittest

import numpy as np
import pandas as pd

if __package__:
    from .forecast import build_forecast
else:
    from forecast import build_forecast


def history(opens, closes=None):
    return pd.DataFrame(
        {"Open": opens, "Close": opens if closes is None else closes},
        index=pd.bdate_range("2016-01-01", periods=len(opens)),
    )


class ForecastTests(unittest.TestCase):
    def test_commodity_forecasts_use_only_full_horizons(self):
        prices = history(100 + np.sin(np.arange(499) / 15))
        for horizon, periods in ((5, 49), (20, 11)):
            with self.subTest(horizon=horizon):
                result = build_forecast(prices, horizon, 10, short_history=True)
                test = result["validation"]
                self.assertEqual(test["initialTrainingRows"], 126)
                self.assertEqual(test["periods"], periods)
                self.assertEqual(len(result["curve"]), periods * horizon + 1)
                self.assertLessEqual(test["end"], result["asOf"])
                self.assertLessEqual(
                    result["forecast"]["lowPct"], result["forecast"]["highPct"]
                )

    def test_short_history_cannot_support_validation(self):
        with self.assertRaises(ValueError):
            build_forecast(history(np.arange(1, 301)), 20, 10)

    def test_flat_prices_keep_strategy_in_cash_and_charge_benchmark_both_sides(self):
        result = build_forecast(history(np.full(1800, 100.0)), 5, 10)
        json.dumps(result, allow_nan=False)
        forecast = result["forecast"]
        self.assertEqual(forecast["stance"], "Cash")
        self.assertEqual(forecast["expectedReturnPct"], 0)
        self.assertAlmostEqual(forecast["netReturnPct"], -0.2, places=2)
        stats = result["validation"]
        self.assertEqual(stats["trades"], 0)
        self.assertEqual(stats["strategyReturnPct"], 0)
        self.assertAlmostEqual(stats["buyHoldReturnPct"], -0.2, places=2)

    def test_constant_open_to_open_growth_and_cost_threshold(self):
        # Vary intraday returns so a close-to-close benchmark would disagree.
        days = np.arange(1800)
        opens = 100 * 1.0005**days
        hist = history(opens, opens * (1 + 0.012 * np.sin(days)))
        result = build_forecast(hist, 20, 10)
        stats = result["validation"]
        start, end = stats["start"], stats["end"]
        self.assertEqual(len(hist.loc[start:end]) - 1, 20 * stats["periods"])
        gross = hist.loc[end, "Open"] / hist.loc[start, "Open"]
        expected = 100 * (gross * (1 - 0.001) ** 2 - 1)
        self.assertAlmostEqual(stats["buyHoldReturnPct"], expected, delta=0.01)
        self.assertAlmostEqual(stats["strategyReturnPct"], expected, delta=0.01)
        self.assertEqual(stats["trades"], 1)
        self.assertEqual(result["forecast"]["stance"], "Invested")

        expensive = build_forecast(hist, 20, 60)
        self.assertEqual(expensive["forecast"]["stance"], "Cash")
        self.assertEqual(expensive["validation"]["exposurePct"], 0)

    def test_later_market_shock_cannot_rewrite_earlier_results(self):
        rng = np.random.default_rng(131)
        closes = 100 * np.exp(rng.normal(0.0004, 0.015, 1800).cumsum())
        hist = history(closes * (1 + rng.normal(0, 0.003, len(closes))), closes)
        original = build_forecast(hist, 5, 10)
        cutoff = hist.index[-200].date().isoformat()
        hist.loc[cutoff:] *= 0.5
        shocked = build_forecast(hist, 5, 10)
        before = [row for row in original["curve"] if row["date"] < cutoff]
        self.assertGreater(len(before), 20)
        self.assertEqual(before, shocked["curve"][: len(before)])
        self.assertNotEqual(original["curve"][-1], shocked["curve"][-1])

    def test_next_open_is_not_observable_at_decision_time(self):
        hist = history(np.full(1800, 100.0))
        stats = build_forecast(hist, 5, 1)["validation"]
        # A surprise at the last exit cannot inform the preceding position.
        hist.loc[stats["end"] :] *= 2
        after = build_forecast(hist, 5, 1)["validation"]
        self.assertGreater(after["buyHoldReturnPct"], 99)
        self.assertEqual(after["trades"], 0)
        self.assertEqual(after["strategyReturnPct"], 0)

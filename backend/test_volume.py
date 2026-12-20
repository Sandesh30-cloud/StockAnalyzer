"""Synthetic exchange and broker data. No market connection needed."""

import unittest

import numpy as np
import pandas as pd

if __package__:
    from . import volume
else:
    import volume


def candles(index):
    return pd.DataFrame(
        {"Open": 99, "High": 102, "Low": 98, "Close": 100, "Volume": 30}, index=index
    )


class ActivityTests(unittest.TestCase):
    def setUp(self):
        self.times = pd.date_range(
            "2026-05-14 09:30", periods=120, freq="5min", tz="America/New_York"
        )
        self.bars = candles(self.times)
        self.now = self.times[-1] + pd.Timedelta(minutes=1)
        self.history = candles(pd.date_range(end=self.times[0].normalize(), periods=21))
        self.history.iloc[-1] = 500

    def test_forming_bar_and_daily_levels_do_not_leak(self):
        self.bars.loc[self.times[-2], "Volume"] = 90
        result = volume.pulse(self.bars, self.history, self.now)
        self.assertTrue(result["forming"])
        self.assertEqual(result["relativeVolume"], 3)
        self.assertEqual(result["vwap"], 100)
        self.assertEqual(result["resistance"], 102)
        self.assertEqual(result["support"], 98)
        self.assertEqual(result["pivot"], 100)
        self.bars.loc[self.times[-1]] = 50000
        updated = volume.pulse(self.bars, self.history, self.now)
        self.assertEqual(result["model"], updated["model"])
        self.assertIsNotNone(result["model"]["changePct"])
        self.assertEqual(updated["lastVolume"], 90)
        self.assertGreater(updated["sessionVolume"], result["sessionVolume"])

    def test_cached_live_activity_never_becomes_a_completed_observation(self):
        self.bars.iloc[-1] = 50000
        self.bars.attrs["observedAt"] = self.now
        first = volume.pulse(self.bars, self.history, self.now)
        self.assertTrue(first["forming"])
        after = self.times[-1] + pd.Timedelta(minutes=5)
        cached = volume.pulse(self.bars, self.history, after)
        self.assertFalse(cached["forming"])
        self.assertEqual(cached["price"], 100)
        self.assertEqual(cached["lastVolume"], 30)
        self.assertEqual(cached["model"]["through"], first["model"]["through"])
        self.assertIsNone(cached["model"]["changePct"])

    def test_market_closed_and_missing_volume(self):
        self.bars["Volume"] = 0
        data = volume.pulse(self.bars, self.history, self.now + pd.Timedelta(days=2))
        self.assertEqual(data["status"], "closed")
        self.assertEqual(data["volumeKind"], "unavailable")
        for key in ("sessionVolume", "vwap", "model", "relativeVolume"):
            self.assertIsNone(data[key])
        self.bars["Ticks"] = 5
        result = volume.pulse(
            self.bars, self.history, self.now + pd.Timedelta(days=2), ticks=True
        )
        self.assertEqual(result["volumeKind"], "ticks")
        self.assertEqual(result["sessionVolume"], 600)
        self.assertIsNone(result["model"]["changePct"])

    def test_growth_uses_matching_completed_slots_only(self):
        days = [candles(self.times[:4] - pd.Timedelta(days=d)) for d in (3, 2, 1, 0)]
        for group in days[:-1]:
            group["Volume"] = [10, 20, 1000, 5000]
        days[0].iloc[0, 4] = np.nan
        days[-1]["Volume"] = [20, 40, 500, 900]
        now = self.times[2] + pd.Timedelta(minutes=2)
        result = volume.growth(pd.concat(days), now)
        self.assertEqual(result["growthPct"], 100)
        self.assertEqual(result["history"], [30, 30, 60])
        cached = pd.concat(days)
        cached.attrs["observedAt"] = now
        later = volume.growth(cached, now + pd.Timedelta(minutes=3))
        self.assertEqual(later["history"], [30, 30, 60])
        with self.assertRaises(ValueError):
            volume.growth(pd.concat(days[-2:]), now)

"""Offline tests for intraday selection data."""

import json
import unittest

import numpy as np
import pandas as pd

if __package__:
    from .selection import profile
else:
    from selection import profile


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.start = pd.Timestamp("2026-05-14 09:15", tz="Asia/Kolkata")
        self.epoch = int(self.start.timestamp())
        self.bars = pd.DataFrame(
            {"Open": 100, "High": 109, "Low": 91, "Close": 100, "Volume": 10},
            index=pd.date_range(self.start, periods=15, freq="min"),
        )

    def test_path_ignores_other_sessions_and_unfinished_bars(self):
        frame = self.bars
        frame["Close"] = [100, 101, 99, 102, 104, 97, 99] + [107] * 8
        before = frame + 50
        before.index -= pd.Timedelta(days=1)
        result = profile(pd.concat([before, frame]).iloc[::-1], self.epoch + 420)
        self.assertEqual(
            result["path"],
            [[self.epoch, 0.0], [self.epoch + 300, 4.0], [self.epoch + 420, -1.0]],
        )
        self.assertEqual(result["fromOpenPct"], -1)
        self.assertEqual(sum(result["profile"]), 70)
        self.assertEqual(result["profileHigh"], 109)
        self.assertEqual(result["profileLow"], 91)
        json.dumps(result, allow_nan=False)

    def test_profile_weights_by_typical_price_and_deduplicates(self):
        frame = self.bars.iloc[:3].copy()
        frame.iloc[0] = [91, 91, 91, 91, 2]
        frame.iloc[1] = [100, 108, 99, 99, 7]  # HLC3 = 102
        frame.iloc[2] = [109, 109, 109, 109, 4]
        result = profile(pd.concat([frame, frame]), self.epoch + 180)
        self.assertEqual(len(result["profile"]), 18)
        self.assertEqual(result["profile"][0], 2)
        self.assertEqual(result["profile"][11], 7)
        self.assertEqual(result["profile"][-1], 4)
        self.assertEqual(sum(result["profile"]), 13)
        self.assertEqual(result["poc"], 102.5)

    def test_trailing_minutes_roll_at_each_close_and_use_the_last_revision(self):
        frame = self.bars.reindex(
            pd.date_range(self.start, periods=28, freq="min")
        ).ffill()
        # End at 09:42, not at a wall-clock five-minute boundary. The two
        # oldest bars and the unfinished one must not influence the windows.
        frame["Volume"] = [1000] * 2 + [10, 20, 30, 40, 50] * 5 + [9999]
        frame.iloc[21, 3] = 96
        frame.iloc[27, 3] = 109
        revision = frame.iloc[[26]].copy()
        revision.iloc[0] = [100, 109, 91, 102, 200]
        frame = pd.concat([frame.iloc[::-1], revision])
        data = profile(frame, self.epoch + 27 * 60)
        self.assertEqual(data["move5mPct"], 6.25)
        self.assertEqual(data["volume5m"], 300)
        self.assertEqual(data["volumeRatio5m"], 2)
        json.dumps(data, allow_nan=False)

    def test_volume_and_price_have_independent_coverage_requirements(self):
        first = profile(self.bars, self.epoch + 300)
        self.assertIsNone(first["move5mPct"])
        self.assertEqual(first["volume5m"], 50)
        self.assertIsNone(first["volumeRatio5m"])
        prices = profile(self.bars.drop(columns="Volume"), self.epoch + 360)
        self.assertEqual(prices["move5mPct"], 0)
        self.assertIsNone(prices["volume5m"])
        self.assertIsNone(prices["volumeRatio5m"])
        for invalid in (np.nan, -1, np.inf):
            frame = self.bars.astype(float)
            frame.iloc[-3, 4] = invalid
            data = profile(frame, self.epoch + 900)
            self.assertEqual(data["move5mPct"], 0)
            self.assertIsNone(data["volume5m"])
            self.assertIsNone(data["volumeRatio5m"])

    def test_recent_windows_require_uninterrupted_bars_through_the_requested_close(
        self,
    ):
        frame = self.bars.reindex(
            pd.date_range(self.start, periods=26, freq="min")
        ).ffill()
        end = self.epoch + 26 * 60
        for position in (-1, -3):
            data = profile(frame.drop(frame.index[position]), end)
            self.assertIsNone(data["move5mPct"])
            self.assertIsNone(data["volume5m"])
            self.assertIsNone(data["volumeRatio5m"])
        baseline_gap = profile(frame.drop(frame.index[-9]), end)
        self.assertEqual(baseline_gap["move5mPct"], 0)
        self.assertEqual(baseline_gap["volume5m"], 50)
        self.assertIsNone(baseline_gap["volumeRatio5m"])
        frame.iloc[0, 4] = np.nan
        recent = profile(frame, end)
        self.assertIsNone(recent["profile"])
        self.assertEqual(recent["volumeRatio5m"], 1)

    def test_tick_windows_require_same_day_and_positive_baseline(self):
        frame = self.bars.iloc[:6].copy()
        frame.index = pd.date_range(
            "2026-05-14 23:55", periods=6, freq="5min", tz="UTC"
        )
        frame["Ticks"] = [900, 2, 4, 6, 8, 15]
        frame.iloc[-1, 3] = 97
        midnight = int(frame.index[1].timestamp())
        first = profile(frame, midnight + 300, ticks=True)
        self.assertIsNone(first["move5mPct"])
        self.assertEqual(first["volume5m"], 2)
        self.assertIsNone(profile(frame, midnight + 1200, ticks=True)["volumeRatio5m"])
        end = midnight + 1500
        data = profile(frame, end, ticks=True)
        self.assertEqual(data["move5mPct"], -3)
        self.assertEqual(data["volume5m"], 15)
        self.assertEqual(data["volumeRatio5m"], 3)
        frame["Ticks"] = [900, 0, 0, 0, 0, 15]
        self.assertIsNone(profile(frame, end, ticks=True)["volumeRatio5m"])
        frame["Ticks"] = [900, 2, 4, 6, 8, 0]
        quiet = profile(frame, end, ticks=True)
        self.assertEqual(quiet["volume5m"], 0)
        self.assertEqual(quiet["volumeRatio5m"], 0)
        frame["Ticks"] = 0
        missing = profile(frame, end, ticks=True)
        self.assertIsNone(missing["volume5m"])
        self.assertIsNone(missing["volumeRatio5m"])

    def test_ticks_at_midnight_use_the_completed_candle_date(self):
        frame = self.bars.iloc[:3].copy()
        frame.index = pd.date_range(
            "2026-05-14 23:50", periods=3, freq="5min", tz="UTC"
        )
        frame["Ticks"] = [2, 3, 100]
        through = int(frame.index[-1].timestamp())
        result = profile(frame, through, ticks=True)
        self.assertEqual(sum(result["profile"]), 5)
        self.assertEqual(
            [p[0] for p in result["path"]], [through - 600, through - 300, through]
        )
        self.assertIsNone(
            profile(frame.drop(columns="Ticks"), through, ticks=True)["poc"]
        )

    def test_missing_or_invalid_weights_and_flat_market(self):
        frame = self.bars.copy()
        frame["High"] = frame["Low"] = 100
        end = self.epoch + 900
        self.assertEqual(profile(frame, end)["poc"], 100)
        self.assertEqual(sum(profile(frame, end)["profile"]), 150)
        for weights in [0, -2, np.inf, np.nan, [np.nan] + [2] * 14]:
            frame["Volume"] = weights
            result = profile(frame, end)
            self.assertIsNone(result["poc"])
            self.assertIsNone(result["profile"])
            self.assertEqual(result["fromOpenPct"], 0)
            json.dumps(result, allow_nan=False)
        with self.assertRaises(ValueError):
            profile(frame, self.epoch)
        with self.assertRaises(ValueError):
            profile(frame.tz_localize(None), end)

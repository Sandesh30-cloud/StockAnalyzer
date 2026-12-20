"""Synthetic, timezone-aware five-minute candles for the liquidity board."""

import json
import unittest

import numpy as np
import pandas as pd

if __package__:
    from .order_blocks import analyze
else:
    from order_blocks import analyze


def candles(n=25):
    times = pd.date_range("2026-05-14 09:15", periods=n, freq="5min", tz="Asia/Kolkata")
    return pd.DataFrame(
        {"Open": 100.0, "High": 101.0, "Low": 99.0, "Close": 100.0, "Volume": 10.0},
        index=times,
    )


def snapshot(frame, **kwargs):
    now = frame.index[-1].tz_convert("UTC") + pd.Timedelta(minutes=5)
    return analyze(frame, now, **kwargs)


class OrderBlockTests(unittest.TestCase):
    def test_cached_chart_only_uses_bars_closed_when_requested(self):
        frame = candles()
        frame.iloc[-1] = [100, 110, 99, 109, 100]
        frame.attrs["observedAt"] = frame.index[-1] + pd.Timedelta(seconds=299)
        result = snapshot(frame)
        self.assertEqual(result["asOf"], int(frame.index[-2].timestamp()))
        self.assertEqual(result["price"], 100)

    def test_targets_require_confirmed_untouched_swings_on_both_sides(self):
        frame = candles()
        frame.iloc[10] = [100.5, 101, 99, 100, 10]
        frame.iloc[11] = [100, 110, 99.5, 103, 20]
        frame.iloc[12:] = [103, 104, 102, 103, 10]
        frame.loc[frame.index[14], "High"] = 108
        frame.loc[frame.index[17], "High"] = 106
        mirror = frame.copy()
        mirror["Open"] = 200 - frame.Open
        mirror["Close"] = 200 - frame.Close
        mirror["Low"] = 200 - frame.High
        mirror["High"] = 200 - frame.Low
        for data, side, near, far, third in [
            (frame, "High", 106, 108, 110),
            (mirror, "Low", 94, 92, 90),
        ]:
            with self.subTest(side=side):
                first = {"level": near, "time": int(data.index[17].timestamp())}
                second = {"level": far, "time": int(data.index[14].timestamp())}
                outer = {"level": third, "time": int(data.index[11].timestamp())}
                # One subsequent close is still too early to confirm a swing.
                self.assertEqual(snapshot(data.iloc[:19])["targets"], [second, outer])
                self.assertEqual(snapshot(data.iloc[:20])["targets"], [first, second])
                # An equal wick consumes the level even if price closes inside.
                data.loc[data.index[-1], side] = near
                self.assertEqual(snapshot(data)["targets"], [second, outer])
                data.loc[data.index[-1], side] = third
                self.assertEqual(snapshot(data)["targets"], [])

    def test_targets_do_not_cross_chart_boundaries_or_use_missing_blocks(self):
        frame = candles(100)
        frame.loc[frame.index[5], "High"] = 120
        frame.iloc[-4] = [100.5, 101, 99, 100, 10]
        frame.iloc[-3] = [100, 104, 99.5, 103, 20]
        self.assertEqual(snapshot(frame.iloc[:15])["targets"], [])
        result = snapshot(frame)
        self.assertEqual(result["block"]["direction"], "bullish")
        self.assertEqual([t["level"] for t in result["targets"]], [104])
        frame.iloc[-1] = [100, 101, 98, 98.5, 10]
        result = snapshot(frame)
        self.assertIsNone(result["block"])
        self.assertEqual(result["targets"], [])

    def test_vwap_includes_off_screen_activity_but_excludes_prior_session(self):
        previous = candles(5) + 100
        previous.index -= pd.Timedelta(days=1)
        frame = candles(100)
        frame.iloc[0] = [107, 113, 106, 111, 990]  # typical price 110
        combined = pd.concat([previous, frame])
        self.assertEqual(snapshot(combined)["vwap"], 105)
        self.assertIsNone(snapshot(frame, ticks=True)["vwap"])
        frame["Ticks"] = 10
        self.assertAlmostEqual(snapshot(frame, ticks=True)["vwap"], 100.1)
        for missing in [np.nan, -1]:
            frame.iloc[0, 4] = missing
            self.assertIsNone(snapshot(frame)["vwap"])
        frame["Volume"] = 0
        self.assertIsNone(snapshot(frame)["vwap"])

    def test_confirmation_retest_and_invalidation_are_chronological(self):
        frame = candles()
        frame.iloc[-4] = [100.5, 101, 99, 100, 10]
        frame.iloc[-3] = [100, 104, 99.5, 103, 20]
        frame.iloc[-2] = [103, 103, 100, 102, 10]
        frame.iloc[-1] = [102, 102, 97, 98, 10]
        origin, confirmed, touched, invalidated = [
            int(t.timestamp()) for t in frame.index[-4:]
        ]

        self.assertIsNone(snapshot(frame.iloc[:-3])["block"])
        first = snapshot(frame.iloc[:-2])
        self.assertEqual(first["direction"], "bullish")
        self.assertEqual(first["resistance"], 101)
        self.assertEqual(first["relativeVolume"], 2)
        self.assertEqual(
            first["block"],
            {
                "direction": "bullish",
                "low": 99,
                "high": 101,
                "time": origin,
                "confirmedAt": confirmed,
                "retested": False,
            },
        )
        retest = snapshot(frame.iloc[:-1])
        self.assertTrue(retest["block"]["retested"])
        self.assertEqual(retest["block"]["retestedAt"], touched)
        self.assertIsNone(retest["blocks"][0]["invalidatedAt"])
        final = snapshot(frame)
        self.assertEqual(final["blocks"][0]["invalidatedAt"], invalidated)
        self.assertEqual(final["blocks"][0]["retestedAt"], touched)
        self.assertEqual(final["block"]["direction"], "bearish")
        self.assertFalse(final["block"]["retested"])
        self.assertNotIn("retestedAt", final["block"])
        json.dumps(final, allow_nan=False)

    def test_first_touch_survives_later_touches_on_either_side(self):
        frame = candles()
        frame.iloc[-4] = [100.5, 101, 99, 100, 10]
        frame.iloc[-3] = [100, 104, 99.5, 103, 20]
        frame.iloc[-2] = [103, 103, 101, 102, 10]
        frame.iloc[-1] = [102, 103, 100, 102, 10]
        for side in ("bullish", "bearish"):
            with self.subTest(side=side):
                zone = snapshot(frame)["block"]
                self.assertEqual(zone["direction"], side)
                self.assertEqual(zone["retestedAt"], int(frame.index[-2].timestamp()))
                self.assertNotIn("retestedAt", snapshot(frame.iloc[:-2])["block"])
            frame["Open"], frame["Close"] = 200 - frame.Open, 200 - frame.Close
            frame["High"], frame["Low"] = 200 - frame.Low, 200 - frame.High

    def test_invalidation_cannot_count_as_a_first_touch(self):
        frame = candles()
        frame.iloc[-3] = [100.5, 101, 99, 100, 10]
        frame.iloc[-2] = [100, 104, 99.5, 103, 20]
        frame.iloc[-1] = [103, 103, 97, 98, 10]
        zone = snapshot(frame)["blocks"][0]
        self.assertEqual(zone["invalidatedAt"], int(frame.index[-1].timestamp()))
        self.assertFalse(zone["retested"])
        self.assertNotIn("retestedAt", zone)

    def test_repeated_breakouts_keep_the_first_confirmation(self):
        frame = candles()
        frame.iloc[-3] = [100.5, 101, 99, 100, 10]
        frame.iloc[-2] = [100, 104, 99.5, 103, 20]
        frame.iloc[-1] = [103, 107, 102, 106, 30]
        result = snapshot(frame)
        self.assertEqual(len(result["blocks"]), 1)
        self.assertEqual(
            result["block"]["confirmedAt"], int(frame.index[-2].timestamp())
        )

    def test_sweep_requires_single_side_and_close_inside_range(self):
        frame = candles()
        for high, low, side, level in [(102, 99, "high", 101), (101, 97, "low", 99)]:
            with self.subTest(side=side):
                frame.iloc[-1] = [100, high, low, 100, 10]
                result = snapshot(frame)
                self.assertEqual(result["sweep"]["side"], side)
                self.assertEqual(result["sweep"]["level"], level)
                self.assertIsNone(result["block"])
        for high, low, close in [(102, 97, 100), (103, 99, 102), (101, 99, 100)]:
            frame.iloc[-1] = [100, high, low, close, 10]
            self.assertIsNone(snapshot(frame)["sweep"])
        frame.iloc[-13] = [100, 102, 99, 100, 10]
        self.assertIsNone(snapshot(frame)["sweep"])

    def test_forming_bar_cannot_change_setup(self):
        frame = candles()
        now = frame.index[-1] + pd.Timedelta(minutes=4)
        frame.iloc[-2] = [100.5, 101, 99, 100, 10]
        frame.iloc[-1] = [100, 120, 99, 119, 2000]
        self.assertEqual(analyze(frame, now), analyze(frame.iloc[:-1], now))
        self.assertEqual(snapshot(frame)["block"]["direction"], "bullish")
        self.assertEqual(snapshot(frame)["relativeVolume"], 200)

    def test_overnight_gap_only_affects_change_from_previous_close(self):
        today = candles(3) + 10
        prior = candles()
        prior.index -= pd.Timedelta(days=1)
        prior.iloc[-1] = [100.5, 101, 99, 100, 10]
        result = snapshot(pd.concat([prior, today]))
        self.assertEqual(result["changeBasis"], "previousClose")
        self.assertEqual(result["changePct"], 10)
        self.assertEqual(snapshot(today)["changeBasis"], "sessionOpen")
        self.assertEqual(snapshot(today)["changePct"], 0)
        self.assertEqual(len(result["bars"]), 3)
        self.assertEqual(result["score"], 0)
        for key in ["relativeVolume", "sweep", "block", "support", "resistance"]:
            self.assertIsNone(result[key])

    def test_missing_interval_resets_structure_and_preserves_session_open(self):
        frame = candles()
        frame.iloc[-1] = [110, 114, 109, 113, 10]
        result = snapshot(frame.drop(frame.index[-2]))
        self.assertEqual(result["changePct"], 13)
        self.assertEqual(len(result["bars"]), 1)
        self.assertIsNone(result["block"])
        self.assertIsNone(result["sweep"])
        self.assertEqual(result["direction"], "choppy")

    def test_scores_and_activity_quality(self):
        frame = candles()
        self.assertEqual(snapshot(frame)["score"], 0)
        for sign in [-1, 1]:
            frame["Close"] = 100 + sign * np.arange(len(frame))
            frame["Open"] = frame.Close - sign
            frame["High"] = frame.Close + 1
            frame["Low"] = frame.Close - 1
            result = snapshot(frame)
            self.assertEqual(result["direction"], "bullish" if sign > 0 else "bearish")
            self.assertGreater(result["score"], 0)
            self.assertLessEqual(result["score"], 100)
            missing = snapshot(frame, ticks=True)
            self.assertEqual(missing["volumeKind"], "unavailable")
            self.assertLess(missing["score"], result["score"])
            self.assertIsNone(missing["bars"][-1]["volume"])
        frame["Ticks"] = 10
        frame.loc[frame.index[-1], "Ticks"] = 30
        broker = snapshot(frame, ticks=True)
        self.assertEqual(broker["volumeKind"], "ticks")
        self.assertEqual(broker["relativeVolume"], 3)
        frame["Volume"] = 0
        self.assertEqual(snapshot(frame)["volumeKind"], "unavailable")
        frame["Volume"] = 10.0
        frame.loc[frame.index[-1], "Volume"] = np.nan
        self.assertIsNone(snapshot(frame)["relativeVolume"])
        json.dumps(snapshot(frame), allow_nan=False)

    def test_chart_bounds_status_and_input_quality(self):
        frame = candles(100)
        frame.iloc[20] = [100.5, 101, 99, 100, 10]
        frame.iloc[21] = [100, 104, 100, 103, 20]
        end = frame.index[-1] + pd.Timedelta(minutes=5)
        result = snapshot(frame, session_end=int(end.timestamp()))
        self.assertEqual(result["status"], "closed")
        self.assertEqual(len(result["bars"]), 78)
        self.assertFalse(result["blocks"])
        self.assertEqual(analyze(frame, end + pd.Timedelta(hours=1))["status"], "stale")
        self.assertEqual(snapshot(frame)["status"], "active")
        self.assertEqual(result["timeZone"], "Asia/Kolkata")
        self.assertEqual(result["asOf"], int(frame.index[-1].timestamp()))
        with self.assertRaises(ValueError):
            analyze(frame.tz_localize(None), end)
        with self.assertRaises(ValueError):
            analyze(frame, frame.index[0])
        frame.iloc[-1] = [103, 100, 101, 100, 10]
        with self.assertRaises(ValueError):
            snapshot(frame)

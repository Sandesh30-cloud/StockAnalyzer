"""Offline checks for the intraday ranking feed."""

import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException

if __package__:
    from . import liquidity, main, terminal
else:
    import liquidity
    import terminal

    import main


class StrengthTests(unittest.TestCase):
    def setUp(self):
        self.start = pd.Timestamp("2026-05-14 09:15", tz="Asia/Kolkata")
        self.day = pd.DataFrame(
            {"Open": 100, "High": 103, "Low": 99, "Close": 102, "Volume": 10},
            index=pd.date_range(self.start, periods=10, freq="1min"),
        )
        self.daily = pd.DataFrame(
            {"Open": 100, "High": 101, "Low": 99, "Close": 100},
            index=pd.date_range(end=self.start.normalize(), periods=61),
        )
        self.now = self.start + pd.Timedelta(minutes=10)

    def test_prior_days_only_and_ignore_open_bar(self):
        self.daily.iloc[-1] = [100, 500, 1, 200]
        self.daily.iloc[0] = [100, 600, 1, 200]
        self.day.iloc[-1] = [100, 900, 1, 200, 20]
        row = liquidity.strength(
            self.day, self.daily, self.now - pd.Timedelta(seconds=1)
        )
        self.assertEqual(row["sessions"], 50)
        self.assertEqual(row["strength"], 1.5)
        self.assertEqual(row["direction"], "bullish")
        self.assertEqual(row["changePct"], 2)

    def test_fetch_time_limits_rank_even_if_daily_history_arrives_after_close(self):
        self.day.iloc[-1] = [100, 110, 99, 109, 20]
        self.day.attrs["observedAt"] = self.now - pd.Timedelta(seconds=1)
        for interval in (1, 5):
            row = liquidity.strength(self.day, self.daily, self.now, interval=interval)
            expected = self.now - pd.Timedelta(minutes=interval)
            self.assertEqual(row["through"], int(expected.timestamp()))
            self.assertEqual(row["price"], 102)

    def test_dominance_is_strict_and_price_must_stay_on_that_side(self):
        self.day["High"] = 102
        self.assertEqual(
            liquidity.strength(self.day, self.daily, self.now)["strength"], 0
        )
        self.day["Low"] = 95
        self.assertEqual(
            liquidity.strength(self.day, self.daily, self.now)["direction"], "choppy"
        )
        self.day["Close"] = 97
        result = liquidity.strength(
            self.day, self.daily, self.now, int(self.now.timestamp())
        )
        self.assertEqual(result["direction"], "bearish")
        self.assertEqual(result["strength"], 2.5)
        self.assertEqual(result["status"], "closed")

    def test_first_minute_and_short_history(self):
        with self.assertRaises(ValueError):
            liquidity.strength(self.day, self.daily, self.start)
        with self.assertRaises(ValueError):
            liquidity.strength(self.day, self.daily.tail(10), self.now)

    def test_an_empty_scan_expires_at_the_next_minute(self):
        with patch.object(terminal, "pd", wraps=pd) as clock:
            clock.Timestamp.now.return_value = self.start + pd.Timedelta(seconds=59)
            self.assertEqual(terminal._expiry("SBIN.NS", None, 100), 102)
            clock.Timestamp.now.return_value = self.start
            self.assertEqual(terminal._expiry("SBIN.NS", None, 100), 130)

    def test_nse_close_needs_the_final_minute(self):
        end = self.start + pd.Timedelta(minutes=375)
        bars = self.day.copy()
        bars.index = pd.date_range(
            end=end - pd.Timedelta(minutes=1), periods=10, freq="min"
        )
        bars.attrs["quoteInfo"] = {
            "currentTradingPeriod": {"regular": {"end": int(end.timestamp())}}
        }
        with (
            patch.object(terminal, "pd", wraps=pd) as clock,
            patch.object(terminal.nse_intraday, "public_minutes") as feed,
            patch.object(terminal, "_history", return_value=self.daily),
        ):
            clock.Timestamp.now.return_value = end + pd.Timedelta(seconds=15)
            clock.Timestamp.side_effect = pd.Timestamp
            feed.return_value = bars.iloc[:-1]
            pending, _ = terminal._scan.__wrapped__("SBIN.NS", "SBIN.NS")
            self.assertEqual(pending["status"], "stale")
            feed.return_value = bars
            final, _ = terminal._scan.__wrapped__("SBIN.NS", "SBIN.NS")
            self.assertEqual(final["status"], "closed")

    def test_incomplete_buckets_and_missing_activity(self):
        self.day.loc[self.day.index[7], "Volume"] = None
        sample = pd.concat([self.day.drop(self.day.index[2]), self.day.tail(1)])
        bars = liquidity.five_minutes(sample)
        self.assertEqual(len(bars), 1)
        self.assertEqual(bars.index[0], self.day.index[5])
        self.assertTrue(pd.isna(bars.iloc[0].Volume))

    def test_missing_last_bucket_cannot_carry_over_a_retest(self):
        bars = pd.DataFrame(
            {"Open": 100.0, "High": 101.0, "Low": 99.0, "Close": 100.0, "Volume": 10},
            index=pd.date_range(self.start, periods=50, freq="min"),
        )
        bars.iloc[30:35] = [100.5, 101, 99, 100, 10]
        bars.iloc[35:40] = [100, 104, 99.5, 103, 20]
        bars.iloc[40:] = [103, 103, 100, 102, 10]
        with (
            patch.object(terminal.yf, "Ticker") as ticker,
            patch.object(terminal, "_history", return_value=self.daily),
        ):
            ticker.return_value.history_metadata = {}
            ticker.return_value.history.return_value = bars.iloc[:47]
            current, _ = terminal._scan.__wrapped__("AAPL", "AAPL")
            self.assertTrue(current["block"]["retested"])
            ticker.return_value.history.return_value = bars.drop(bars.index[46])
            row, chart = terminal._scan.__wrapped__("AAPL", "AAPL")
        self.assertTrue(chart["block"]["retested"])
        self.assertIsNone(row["block"])
        self.assertIsNone(row["flow"]["vwap"])
        self.assertEqual(row["flow"]["targets"], [])
        self.assertEqual(row["flow"]["path"][-1][0], row["through"])

    def test_batch_keeps_individual_successes_and_limits_fanout(self):
        def one(symbol, vendor):
            if symbol == "MISSING":
                return None
            return {"currency": "INR", "strength": 1, "symbol": symbol}, None

        with patch.object(terminal, "_scan", side_effect=one):
            result = main.order_block_board("m&m.ns,missing,M&M.NS")
        self.assertEqual(result["rows"][0]["currencySymbol"], "₹")
        self.assertEqual(result["missing"], ["MISSING"])
        with self.assertRaises(HTTPException):
            main.order_block_board(",".join(f"S{i}" for i in range(13)))

    def test_profile_response_is_opt_in_and_preserves_cached_rows(self):
        flow = {"path": [[1, 0.0], [301, 1.0]], "poc": 100.5}
        row = {"currency": "INR", "strength": 1, "symbol": "SBIN.NS", "flow": flow}
        with patch.object(terminal, "_scan", return_value=(row, None)):
            compact = main.order_block_board("SBIN.NS")["rows"][0]
            full = main.order_block_board("SBIN.NS", flow=True)["rows"][0]
            again = main.order_block_board("SBIN.NS")["rows"][0]
        self.assertNotIn("path", compact)
        self.assertNotIn("flow", compact)
        self.assertEqual(full, {**compact, **flow})
        self.assertEqual(again, compact)
        self.assertIs(row["flow"], flow)
        self.assertNotIn("currencySymbol", row)

"""Synthetic minute data and offline checks for the NSE intraday desk."""

import json
import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException

if __package__:
    from . import main
    from . import nse_intraday as desk
else:
    import nse_intraday as desk

    import main

OPEN = pd.Timestamp("2026-12-18 09:15", tz="Asia/Kolkata")


def at(minutes, seconds=0):
    return OPEN + pd.Timedelta(minutes=minutes, seconds=seconds)


def bars(count):
    return pd.DataFrame(
        {"Open": 100.0, "High": 101.0, "Low": 99.0, "Close": 100.0, "Volume": 10.0},
        index=pd.date_range(OPEN, periods=count, freq="min"),
    )


class MinuteTests(unittest.TestCase):
    def test_yahoo_metadata_cannot_break_five_minute_aggregation(self):
        desk.public_minutes.cache_clear()
        self.addCleanup(desk.public_minutes.cache_clear)
        with (
            patch.object(desk.yf, "Ticker") as ticker,
            patch.object(desk, "pd", wraps=pd) as clock,
        ):
            clock.Timestamp.now.return_value = at(20, 1)
            ticker.return_value.history.return_value = bars(20)
            ticker.return_value.history_metadata = {
                "tradingPeriods": pd.DataFrame({"start": [OPEN]}),
                "currency": "INR",
            }
            cached = desk.public_minutes("SBIN.NS")
        self.assertEqual(cached.attrs["quoteInfo"], {"currency": "INR"})
        self.assertTrue(desk.snapshot(cached, "SBIN.NS", at(20, 1))["chartCurrent"])

    def test_cache_hit_after_close_never_promotes_an_unfinished_breakout(self):
        frame = bars(20)
        frame.iloc[-1] = [100, 106, 99, 104, 10]
        desk.public_minutes.cache_clear()
        self.addCleanup(desk.public_minutes.cache_clear)
        with (
            patch.object(desk, "pd", wraps=pd) as clock,
            patch.object(desk.yf, "Ticker") as ticker,
        ):
            clock.Timestamp.now.return_value = at(19, 59)
            ticker.return_value.history.return_value = frame.tz_convert("UTC")
            desk.public_minutes("SBIN.NS")
            clock.Timestamp.now.return_value = at(20, 1)
            cached = desk.public_minutes("SBIN.NS")
            ticker.return_value.history.assert_called_once()
        view = desk.snapshot(cached, "SBIN.NS", at(20, 1))
        self.assertEqual(view["through"], int(at(19).timestamp()))
        self.assertEqual(view["price"], 100)
        self.assertEqual(view["events"], [])

    def test_only_completed_minutes_and_freshness_boundary(self):
        frame = bars(3)
        frame.iloc[2] = [100, 160, 90, 155, 1000]
        snapshot = desk.snapshot(frame.tz_convert("UTC"), "SBIN.NS", at(2, 59))
        self.assertEqual(snapshot["status"], "recent")
        self.assertEqual(snapshot["through"], int(at(2).timestamp()))
        self.assertEqual(snapshot["price"], 100)
        self.assertEqual(snapshot["high"], 101)
        self.assertEqual(len(snapshot["minutes"]), 2)
        self.assertIsNone(snapshot["chart"])
        self.assertFalse(snapshot["chartCurrent"])
        for seconds, status in ((90, "recent"), (91, "delayed")):
            view = desk.snapshot(frame, "SBIN.NS", at(3, seconds))
            self.assertEqual(view["status"], status)
        with self.assertRaises(ValueError):
            desk.snapshot(frame, "SBIN.NS", at(0, 59))
        with self.assertRaises(ValueError):
            desk.snapshot(frame.tz_localize(None), "SBIN.NS", at(3))

    def test_opening_range_needs_fifteen_minutes_and_breaks_only_on_close(self):
        frame = bars(35)
        # A wick, two closes above the range, then a close below it.
        frame.iloc[15:20] = [100, 105, 99, 101, 10]
        frame.iloc[20:30] = [101, 104, 100, 103, 10]
        frame.iloc[30:] = [103, 104, 97, 98, 10]
        self.assertIsNone(desk.snapshot(frame, "NIFTY", at(14, 59))["opening"])
        partial = desk.snapshot(frame, "NIFTY", at(24, 59))
        self.assertEqual(
            partial["opening"],
            {"high": 101, "low": 99, "through": int(at(15).timestamp())},
        )
        self.assertEqual(partial["price"], 103)
        self.assertEqual(partial["events"], [])
        full = desk.snapshot(frame, "NIFTY", at(35))
        breaks = [e for e in full["events"] if e["kind"] == "break"]
        self.assertEqual(
            [(e["time"], e["side"], e["value"]) for e in breaks],
            [
                (int(at(35).timestamp()), "bearish", 99),
                (int(at(25).timestamp()), "bullish", 101),
            ],
        )

    def test_volume_burst_requires_twenty_prior_complete_candles(self):
        frame = bars(105)
        frame.iloc[-5:, 4] = 20
        self.assertFalse(desk.snapshot(frame, "SBIN.NS", at(104, 59))["events"])
        view = desk.snapshot(frame, "SBIN.NS", at(105))
        self.assertEqual(
            view["events"],
            [
                {
                    "time": int(at(105).timestamp()),
                    "kind": "volume",
                    "side": "neutral",
                    "value": 2,
                }
            ],
        )
        self.assertEqual(len(view["minutes"]), 78)
        frame.iloc[5, 4] = float("nan")
        missing = desk.snapshot(frame, "SBIN.NS", at(105))
        self.assertEqual(missing["events"], [])
        self.assertIsNone(missing["chart"]["vwap"])
        json.dumps(missing, allow_nan=False)

    def test_indices_never_use_reported_volume_or_vwap(self):
        frame = bars(105)
        frame.iloc[-5:, 4] = 40
        for index in ("NIFTY", "BANKNIFTY"):
            with self.subTest(index=index):
                view = desk.snapshot(frame, index, at(105))
                self.assertTrue(all(m["volume"] is None for m in view["minutes"]))
                self.assertIsNone(view["chart"]["vwap"])
                self.assertIsNone(view["chart"]["relativeVolume"])
                self.assertEqual(view["events"], [])

    def test_gaps_do_not_create_ranges_or_let_old_charts_appear_current(self):
        frame = bars(20)
        frame.iloc[-5:] = [100, 105, 99, 104, 10]
        no_open = desk.snapshot(frame.drop(OPEN), "SBIN.NS", at(20))
        self.assertIsNone(no_open["open"])
        self.assertIsNone(no_open["opening"])
        self.assertIsNone(no_open["chart"]["vwap"])
        self.assertEqual(no_open["events"], [])
        delayed = desk.snapshot(frame.drop(at(18)), "SBIN.NS", at(20))
        self.assertFalse(delayed["complete"])
        self.assertFalse(delayed["chartCurrent"])
        self.assertEqual(delayed["price"], 104)
        self.assertEqual(delayed["chart"]["price"], 100)
        self.assertEqual(delayed["events"], [])

    def test_after_close_weekends_and_previous_day_are_never_current(self):
        frame = bars(376)
        frame.iloc[-1] = [100, 160, 90, 155, 1000]
        for now, status, poll in (
            (at(375), "review", True),  # 15:30 IST, allow delayed final bars.
            (at(390), "review", False),
            (at(1440 + 30), "review", False),  # Saturday
            (at(3 * 1440 + 30), "delayed", True),  # Monday
        ):
            with self.subTest(now=now):
                view = desk.snapshot(frame, "NIFTY", now)
                self.assertEqual(view["status"], status)
                self.assertEqual(view["poll"], poll)
                self.assertEqual(view["through"], int(at(375).timestamp()))
                self.assertEqual(view["price"], 100)


class EndpointTests(unittest.TestCase):
    def setUp(self):
        clock = self.enterContext(patch.object(main, "pd", wraps=pd))
        clock.Timestamp.now.return_value = at(20)
        self.broker = self.enterContext(patch.object(main, "upstox_data"))
        self.broker.configured.return_value = True
        self.public = self.enterContext(patch.object(desk, "public_minutes"))
        self.archive = self.enterContext(patch.object(main.nse_options, "chain"))

    def test_missing_credentials_use_public_data_and_dated_archive(self):
        self.broker.configured.return_value = False
        self.public.return_value = bars(20)
        self.archive.return_value = {"asOf": "2026-12-17", "rows": []}
        view = main.intraday_desk(" sbin ")
        self.public.assert_called_once_with("SBIN.NS")
        self.assertFalse(view["configured"])
        self.assertEqual(view["source"], "yahoo")
        report = main.option_chain("banknifty")
        self.assertEqual(report["asOf"], "2026-12-17")
        self.assertEqual(report["source"], "nse")
        self.archive.assert_called_once_with("BANKNIFTY", None)
        self.broker.chain.assert_not_called()
        self.broker.minutes.assert_not_called()

    def test_provider_outage_identifies_fallback_sources_and_failures(self):
        self.broker.minutes.side_effect = TimeoutError()
        self.broker.chain.side_effect = LookupError()
        self.public.return_value = bars(20)
        self.archive.return_value = {"asOf": "2026-12-17", "rows": []}
        view = main.intraday_desk("NIFTY")
        self.assertEqual(view["source"], "yahoo")
        self.assertTrue(view["notice"])
        chain = main.option_chain("M&M", "2026-12-29")
        self.assertEqual(chain["source"], "nse")
        self.assertTrue(chain["notice"])
        self.archive.assert_called_once_with("M&M.NS", "2026-12-29")
        self.public.side_effect = TimeoutError()
        self.archive.side_effect = LookupError()
        for endpoint in (main.intraday_desk, main.option_chain):
            with self.assertRaises(HTTPException) as error:
                endpoint("NIFTY")
            self.assertEqual(error.exception.status_code, 503)

    def test_prefer_configured_provider_during_session(self):
        self.broker.minutes.return_value = bars(20)
        self.broker.chain.return_value = {"symbol": "NIFTY"}
        self.assertEqual(main.intraday_desk("NIFTY")["source"], "upstox")
        self.assertEqual(main.option_chain("NIFTY")["source"], "upstox")
        self.public.assert_not_called()
        self.archive.assert_not_called()

    def test_missing_archive_expiry_during_broker_outage_is_retriable(self):
        self.broker.chain.side_effect = LookupError()
        self.archive.side_effect = ValueError()
        with self.assertRaises(HTTPException) as error:
            main.option_chain("NIFTY", "2026-12-29")
        self.assertEqual(error.exception.status_code, 503)

    def test_unknown_symbol_or_malformed_expiry_fails_before_provider(self):
        for endpoint in (main.intraday_desk, main.option_chain):
            with self.assertRaises(HTTPException) as error:
                endpoint("NOTLISTED.NS")
            self.assertEqual(error.exception.status_code, 422)
        for invalid in ("Dec 29", "2026-13-32"):
            with self.assertRaises(HTTPException) as error:
                main.option_chain("SBIN", invalid)
            self.assertEqual(error.exception.status_code, 422)
        self.broker.chain.assert_not_called()
        self.broker.minutes.assert_not_called()
        self.public.assert_not_called()
        self.archive.assert_not_called()

    def test_unlisted_expiry_never_silently_selects_another_contract(self):
        self.broker.chain.side_effect = ValueError()
        self.archive.side_effect = ValueError()
        for configured in (True, False):
            self.broker.configured.return_value = configured
            with self.assertRaises(HTTPException) as error:
                main.option_chain("SBIN", "2035-11-09")
            self.assertEqual(error.exception.status_code, 422)
        self.archive.assert_called_once()

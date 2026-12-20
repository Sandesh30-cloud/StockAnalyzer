"""Offline checks for the independently timestamped stock selection quotes."""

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


OPEN = pd.Timestamp("2026-12-18 09:15", tz=desk.IST)
NOW = OPEN + pd.Timedelta(minutes=3, seconds=15)
EPOCH = int(NOW.timestamp())


def minutes(**overrides):
    frame = pd.DataFrame(
        {"Open": 100, "High": 103, "Low": 99, "Close": 101, "Volume": [10, 20, 30]},
        index=pd.date_range(OPEN, periods=3, freq="min"),
    )
    frame.attrs["quoteInfo"] = {
        "regularMarketPrice": 102,
        "regularMarketTime": EPOCH - 5,
        "regularMarketVolume": 75,
        "chartPreviousClose": 98,
        **overrides,
    }
    return frame


class PublicQuoteTests(unittest.TestCase):
    def test_regular_window_uses_exchange_time_and_excludes_weekends(self):
        for offset, expected in [
            (-1, False),
            (0, True),
            (375 * 60 - 1, True),
            (375 * 60, False),
            (86400, False),
            (2 * 86400, False),
            (3 * 86400, True),
        ]:
            instant = OPEN.tz_convert("UTC") + pd.Timedelta(seconds=offset)
            with self.subTest(instant=instant):
                self.assertEqual(desk.regular_window(instant), expected)

    def test_intraminute_quote_is_separate_from_completed_candle(self):
        frame = minutes()
        with patch.object(desk, "public_minutes", return_value=frame):
            quote = desk.public_quote("SBIN.NS", NOW)
            index = desk.public_quote("NIFTY", NOW)
        self.assertEqual(quote["kind"], "quote")
        self.assertEqual(quote["price"], 102)
        self.assertEqual(quote["asOf"], EPOCH - 5)
        self.assertEqual(quote["open"], 100)
        self.assertEqual(quote["previousClose"], 98)
        self.assertEqual(quote["volume"], 75)
        self.assertIsNone(index["volume"])
        self.assertEqual(desk.snapshot(frame, "SBIN.NS", NOW)["price"], 101)

    def test_bad_quote_metadata_cannot_retimestamp_or_reprice_a_close(self):
        after_hours = OPEN.replace(hour=16)
        for now, fields in [
            (NOW, {"regularMarketTime": None}),
            (NOW, {"regularMarketTime": EPOCH + 1}),
            (NOW, {"regularMarketTime": EPOCH - 16}),
            (NOW, {"regularMarketTime": EPOCH * 1000}),
            (after_hours, {"regularMarketTime": int(after_hours.timestamp())}),
            (NOW, {"regularMarketPrice": float("nan")}),
            (NOW, {"regularMarketPrice": True}),
        ]:
            with (
                self.subTest(fields=fields),
                patch.object(desk, "public_minutes", return_value=minutes(**fields)),
            ):
                quote = desk.public_quote("SBIN.NS", now)
                self.assertEqual(quote["kind"], "close")
                self.assertEqual(quote["price"], 101)
                self.assertEqual(quote["asOf"], EPOCH - 15)
                self.assertEqual(quote["volume"], 60)
                self.assertIsNone(desk.public_quote("BANKNIFTY", now)["volume"])
                json.dumps(quote, allow_nan=False)

    def test_no_fabricated_open_or_total_when_minutes_are_missing(self):
        frame = minutes(regularMarketTime=None)
        with patch.object(desk, "public_minutes") as feed:
            feed.return_value = frame.iloc[1:]
            quote = desk.public_quote("SBIN.NS", NOW)
            self.assertIsNone(quote["open"])
            self.assertIsNone(quote["volume"])
            feed.return_value = frame.drop(frame.index[1])
            self.assertIsNone(desk.public_quote("SBIN.NS", NOW)["volume"])
            feed.return_value = frame.iloc[:0]
            self.assertIsNone(desk.public_quote("SBIN.NS", NOW))


class SelectionQuoteEndpointTests(unittest.TestCase):
    def setUp(self):
        self.clock = self.enterContext(patch.object(main, "pd", wraps=pd))
        self.enterContext(patch.object(desk, "pd", self.clock))
        self.clock.Timestamp.now.return_value = NOW
        self.broker = self.enterContext(patch.object(main, "upstox_data"))
        self.broker.configured.return_value = True
        self.feed = self.enterContext(patch.object(desk, "public_minutes"))
        self.feed.side_effect = lambda _symbol: minutes()

    def test_no_broker_limits_public_requests_to_indices_and_distinct_pins(self):
        self.broker.configured.return_value = False
        data = main.selection_quotes("sbin, SBIN.NS,itc,tcs")
        expected = {"NIFTY", "BANKNIFTY", "SBIN.NS", "ITC.NS", "TCS.NS"}
        self.assertEqual(set(data["quotes"]), expected)
        self.assertEqual(self.feed.call_count, len(expected))
        self.assertFalse(data["configured"])
        self.assertEqual(data["checkedAt"], EPOCH)
        self.assertTrue(
            all(row["source"] == "yahoo" for row in data["quotes"].values())
        )
        self.broker.market_quotes.assert_not_called()
        json.dumps(data, allow_nan=False)

    def test_broker_snapshot_keeps_fresh_unpinned_and_backfills_only_watched_names(
        self,
    ):
        self.broker.market_quotes.return_value = {
            "NIFTY": {"price": 23000, "asOf": EPOCH - 1},
            "BANKNIFTY": {"price": 42000, "asOf": EPOCH - 90},
            "SBIN.NS": {"price": 104, "asOf": EPOCH - 91},
            "TCS.NS": {"price": 210, "asOf": EPOCH - 2},
            "ITC.NS": {"price": 211, "asOf": EPOCH - 100},
            "INFY.NS": {"price": 212, "asOf": EPOCH + 1},
        }
        data = main.selection_quotes("SBIN")
        self.broker.market_quotes.assert_called_once()
        requested = self.broker.market_quotes.call_args.args[0]
        self.assertEqual(
            set(requested), set(desk.INDICES) | set(main.nse_universe.NSE_SECTORS)
        )
        self.feed.assert_called_once_with("SBIN.NS")
        quotes = data["quotes"]
        self.assertEqual(set(quotes), {"NIFTY", "BANKNIFTY", "SBIN.NS", "TCS.NS"})
        self.assertEqual(quotes["TCS.NS"]["source"], "upstox")
        self.assertEqual(quotes["TCS.NS"]["asOf"], EPOCH - 2)
        self.assertEqual(quotes["SBIN.NS"]["source"], "yahoo")
        self.assertEqual(quotes["SBIN.NS"]["price"], 102)
        self.assertTrue(data["notice"])

    def test_quote_received_while_waiting_for_the_provider_is_usable(self):
        def fetch(_symbol):
            self.clock.Timestamp.now.return_value = NOW + pd.Timedelta(seconds=3)
            return minutes(regularMarketTime=EPOCH + 2)

        self.broker.configured.return_value = False
        self.feed.side_effect = fetch
        data = main.selection_quotes()
        self.assertEqual(data["checkedAt"], EPOCH + 3)
        for row in data["quotes"].values():
            self.assertEqual(row["kind"], "quote")
            self.assertEqual(row["asOf"], EPOCH + 2)

    def test_outside_session_uses_dated_public_data_and_skips_broker(self):
        self.clock.Timestamp.now.return_value = NOW + pd.Timedelta(days=1)
        data = main.selection_quotes()
        self.assertTrue(data["configured"])
        self.assertEqual(set(data["quotes"]), set(desk.INDICES))
        self.assertEqual(data["quotes"]["NIFTY"]["asOf"], EPOCH - 5)
        self.broker.market_quotes.assert_not_called()

    def test_preopen_trades_are_excluded_even_when_recent(self):
        self.clock.Timestamp.now.return_value = OPEN + pd.Timedelta(seconds=10)
        stamp = int(OPEN.timestamp())
        self.broker.market_quotes.return_value = {
            "NIFTY": {"price": 23000, "asOf": stamp},
            "BANKNIFTY": {"price": 45000, "asOf": stamp},
            "INFY.NS": {"price": 100, "asOf": stamp - 1},
        }
        data = main.selection_quotes()
        self.assertEqual(set(data["quotes"]), set(desk.INDICES))
        self.feed.assert_not_called()

    def test_broker_request_crossing_close_uses_public_review(self):
        close = OPEN.replace(hour=15, minute=30)
        self.clock.Timestamp.now.return_value = close - pd.Timedelta(seconds=1)

        def fetch(_universe):
            self.clock.Timestamp.now.return_value = close
            return {"NIFTY": {"price": 23000, "asOf": int(close.timestamp()) - 1}}

        self.broker.market_quotes.side_effect = fetch
        data = main.selection_quotes()
        self.assertEqual(data["quotes"]["NIFTY"]["source"], "yahoo")
        self.assertEqual(self.feed.call_count, 2)

    def test_rejects_invalid_symbols_and_too_many_pins_before_provider_calls(self):
        for names in (
            "NIFTY",
            "AAPL",
            "SBIN,ITC,TCS,INFY",
            "SBIN,SBIN.NS,INFY,ITC,TCS",
        ):
            with self.subTest(names=names):
                with self.assertRaises(HTTPException) as exc:
                    main.selection_quotes(names)
                self.assertEqual(exc.exception.status_code, 422)
        self.feed.assert_not_called()
        self.broker.market_quotes.assert_not_called()

    def test_provider_outages_keep_partial_results_then_return_503(self):
        self.broker.market_quotes.side_effect = LookupError("broker unavailable")

        def partial(symbol):
            if symbol != "BANKNIFTY":
                raise TimeoutError()
            return minutes()

        self.feed.side_effect = partial
        data = main.selection_quotes("SBIN")
        self.assertTrue(data["notice"])
        self.assertEqual(set(data["quotes"]), {"BANKNIFTY"})
        self.feed.side_effect = TimeoutError()
        with self.assertRaises(HTTPException) as exc:
            main.selection_quotes()
        self.assertEqual(exc.exception.status_code, 503)

"""No broker account or network connection is required."""

import gzip
import json
import os
import unittest
from datetime import datetime
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

if __package__:
    from . import upstox_data as broker
else:
    import upstox_data as broker

NOW = datetime(2026, 12, 18, 9, 17, 35, tzinfo=broker._IST)
NIFTY = "NSE_INDEX|Nifty 50"
BANKNIFTY = "NSE_INDEX|Nifty Bank"
SBIN = "NSE_EQ|INE062A01020"
EXPIRY = "2026-12-22"


def contract(number, side, expiry=EXPIRY):
    return {
        "underlying_key": NIFTY,
        "segment": "NSE_FO",
        "instrument_key": f"NSE_FO|{number}",
        "expiry": expiry,
        "strike_price": 23000,
        "instrument_type": side,
        "lot_size": 50,
    }


def option(number, **data):
    return {
        "instrument_key": f"NSE_FO|{number}",
        "market_data": data,
        "option_greeks": {"iv": 14.1, "delta": 0.5},
    }


def snapshot():
    return {
        "underlying_key": NIFTY,
        "expiry": EXPIRY,
        "strike_price": 23000,
        "underlying_spot_price": 23003.4,
        "call_options": option(
            1, oi=500, prev_oi=600, volume=1100, ltp=102, ask_price=103, bid_price=101
        ),
        "put_options": option(2, oi=0, volume=0, ltp=0, ask_price=0, bid_price=0),
    }


class UpstoxTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, UPSTOX_ACCESS_TOKEN="dummy"))
        self.enterContext(patch.object(broker, "_now", return_value=NOW))
        self.enterContext(patch.object(broker, "_cooldown", 0.0))
        self.transport = self.enterContext(patch.object(broker, "HTTPSConnection"))
        self.response = (
            self.transport.return_value.getresponse.return_value.__enter__.return_value
        )
        self.response.status = 200
        for func in (
            broker._equities,
            broker._quote_batch,
            broker._contracts,
            broker._minutes,
            broker._snapshot,
        ):
            func.cache_clear()
            self.addCleanup(func.cache_clear)

    def test_optional_credentials_and_no_requests_for_unknown_market(self):
        with self.assertRaises(LookupError):
            broker.minutes("XAUUSD")
        os.environ["UPSTOX_ACCESS_TOKEN"] = " "
        self.assertFalse(broker.configured())
        with self.assertRaises(LookupError):
            broker.chain("NIFTY")
        with self.assertRaises(LookupError):
            broker.market_quotes(("NIFTY", "SBIN.NS"))
        self.transport.assert_not_called()

    def test_quotes_use_real_trade_age_and_index_snapshot_times(self):
        traded = int(NOW.timestamp()) - 180
        quote = {
            "instrument_token": SBIN,
            "last_price": 101,
            "ohlc": {"open": 102, "close": 101},
            "prev_close_price": 100,
            "volume": 4000,
            "timestamp": NOW.isoformat(),
            "last_trade_time": str(traded * 1000 + 999),
        }
        records = {
            "NSE_EQ:SBIN": quote,
            "NSE_INDEX:Nifty 50": {**quote, "instrument_token": NIFTY},
            "NSE_INDEX:Nifty Bank": {**quote, "instrument_token": BANKNIFTY},
        }
        self.response.read.return_value = json.dumps(
            {"status": "success", "data": records}
        ).encode()
        with patch.object(broker, "_equities", return_value={"SBIN.NS": SBIN}):
            symbols = ("NIFTY", "MISSING.NS", "SBIN.NS", "SBIN.NS")
            first = broker.market_quotes(symbols)
            self.assertEqual(set(first), {"NIFTY", "SBIN.NS"})
            self.assertEqual(
                first["SBIN.NS"],
                {
                    "price": 101,
                    "asOf": traded,
                    "open": 102,
                    "previousClose": 100,
                    "volume": 4000,
                },
            )
            self.assertEqual(first["NIFTY"]["asOf"], int(NOW.timestamp()))
            self.assertIsNone(first["NIFTY"]["volume"])
            first["SBIN.NS"]["price"] = 999
            cached = broker.market_quotes(("SBIN.NS", "NIFTY"))
            self.assertEqual(cached["SBIN.NS"]["price"], 101)
        self.transport.assert_called_once()
        request = self.transport.return_value.request.call_args
        self.assertEqual(request.args[0], "GET")
        url = urlsplit(request.args[1])
        self.assertEqual(url.path, "/v3/market-quote/quotes")
        self.assertEqual(parse_qs(url.query), {"instrument_key": [SBIN + "," + NIFTY]})
        self.assertNotIn("dummy", request.args[1])

    def test_quotes_cover_entire_fo_board_in_one_bounded_request(self):
        stocks = {f"S{i}.NS": f"NSE_EQ|INE{i:09d}" for i in range(218)}
        symbols = ("NIFTY", "BANKNIFTY", *stocks)

        def reply(path):
            keys = parse_qs(urlsplit(path).query)["instrument_key"][0].split(",")
            self.assertLess(len(path), 8192)
            self.assertEqual(set(keys), {NIFTY, BANKNIFTY, *stocks.values()})
            return {
                key: {
                    "instrument_token": key,
                    "last_price": 105,
                    "timestamp": NOW.isoformat(),
                    "last_trade_time": int(NOW.timestamp()) * 1000,
                }
                for key in keys
            }

        with (
            patch.object(broker, "_equities", return_value=stocks),
            patch.object(broker, "_read", side_effect=reply) as read,
        ):
            snapshot = broker.market_quotes(symbols)
            self.assertEqual(set(snapshot), set(symbols))
            self.assertIsNone(snapshot["S1.NS"]["previousClose"])
            self.assertIsNone(snapshot["S1.NS"]["open"])
            self.assertIsNone(snapshot["S1.NS"]["volume"])
            self.assertEqual(snapshot, broker.market_quotes(symbols[::-1]))
            with self.assertRaises(ValueError):
                broker.market_quotes(("NIFTY",) * 501)
            read.assert_called_once()

    def test_unusable_responses_retry_and_bad_rows_do_not_mask_valid_indices(self):
        bad = {
            "a": {
                "instrument_token": NIFTY,
                "last_price": 100,
                "timestamp": "2026-12-18T09:17:35",
            },
            "b": {
                "instrument_token": SBIN,
                "last_price": 100,
                "timestamp": NOW.isoformat(),
            },
            "c": {
                "instrument_token": BANKNIFTY,
                "last_price": float("nan"),
                "timestamp": NOW.isoformat(),
            },
            "d": None,
        }
        good = {
            **bad,
            "c": {
                "instrument_token": BANKNIFTY,
                "last_price": 50000,
                "timestamp": NOW.isoformat(),
            },
        }
        with (
            patch.object(broker, "_equities", return_value={"SBIN.NS": SBIN}),
            patch.object(broker, "_read", side_effect=[bad, good]) as read,
        ):
            symbols = ("NIFTY", "BANKNIFTY", "SBIN.NS")
            with self.assertRaises(LookupError):
                broker.market_quotes(symbols)
            self.assertEqual(set(broker.market_quotes(symbols)), {"BANKNIFTY"})
            self.assertEqual(read.call_count, 2)

    def test_master_is_public_and_candles_are_completed_and_local(self):
        master = [
            {
                "segment": "NSE_EQ",
                "instrument_type": "EQ",
                "trading_symbol": "SBIN",
                "instrument_key": "NSE_EQ|INE062A01020",
                "isin": "INE062A01020",
            },
            {"segment": "NSE_FO", "trading_symbol": "SBIN"},
        ]
        times = [
            "2026-12-18T09:17",
            "2026-12-18T09:16",
            "2026-12-18T09:15",
            "2026-12-17T15:29",
        ]
        data = {
            "candles": [[t + ":00+05:30", 100, 102, 99, 101, 200, 0] for t in times]
        }
        self.response.read.side_effect = [
            gzip.compress(json.dumps(master).encode()),
            json.dumps({"status": "success", "data": data}).encode(),
        ]
        first = broker.minutes("SBIN.NS")
        self.assertEqual(str(first.index.tz), "Asia/Kolkata")
        self.assertEqual(first.index.minute.tolist(), [15, 16])
        self.assertEqual(
            first.columns.tolist(), ["Open", "High", "Low", "Close", "Volume"]
        )
        first.iloc[0, 0] = 1
        self.assertEqual(broker.minutes("SBIN.NS").iloc[0, 0], 100)
        self.assertEqual(
            [call.args[0] for call in self.transport.call_args_list],
            ["assets.upstox.com", "api.upstox.com"],
        )
        master_call, quote_call = self.transport.return_value.request.call_args_list
        self.assertNotIn("Authorization", master_call.kwargs["headers"])
        self.assertEqual(quote_call.kwargs["headers"]["Authorization"], "Bearer dummy")
        self.assertEqual(
            quote_call.args,
            ("GET", "/v3/historical-candle/intraday/NSE_EQ%7CINE062A01020/minutes/1"),
        )

    def test_request_crossing_a_minute_boundary_keeps_partial_out_of_cache(self):
        before = NOW.replace(second=59)
        after = NOW.replace(minute=18, second=1)
        broker._now.return_value = before

        def reply(_):
            broker._now.return_value = after
            return {
                "candles": [
                    ["2026-12-18T09:16:00+05:30", 100, 102, 99, 101, 100],
                    ["2026-12-18T09:17:00+05:30", 101, 110, 99, 109, 100],
                ]
            }

        with patch.object(broker, "_read", side_effect=reply) as read:
            self.assertEqual(broker.minutes("NIFTY").Close.tolist(), [101])
            self.assertEqual(broker.minutes("NIFTY").Close.tolist(), [101])
            read.assert_called_once()

    def test_refuses_redirects_and_redacts_provider_errors(self):
        self.response.status = 302
        with self.assertRaises(LookupError):
            broker.minutes("BANKNIFTY")
        self.assertEqual(self.transport.call_count, 1)
        self.assertIn(
            "NSE_INDEX%7CNifty%20Bank",
            self.transport.return_value.request.call_args.args[1],
        )
        self.transport.return_value.request.side_effect = OSError("dummy")
        with self.assertRaises(LookupError) as exc:
            broker.chain("NIFTY")
        self.assertNotIn("dummy", str(exc.exception))

    def test_provider_rate_limit_backs_off(self):
        self.response.status = 429
        for symbol in ("NIFTY", "BANKNIFTY"):
            with self.assertRaisesRegex(LookupError, "rate limit"):
                broker.chain(symbol)
        self.transport.assert_called_once()

    def test_chain_matches_each_leg_and_preserves_volume_and_receipt_time(self):
        contracts = [
            contract(5, "CE", "2026-12-29"),
            contract(1, "CE"),
            contract(2, "PE"),
            contract(3, "CE", "2026-12-15"),
        ]
        with patch.object(
            broker, "_read", side_effect=[contracts, [snapshot()]]
        ) as read:
            result = broker.chain("NIFTY")
            self.assertEqual(broker.chain("NIFTY", EXPIRY), result)
            with self.assertRaises(ValueError):
                broker.chain("NIFTY", "2026-12-15")
            self.assertEqual(read.call_count, 2)
        self.assertEqual(result["expiry"], EXPIRY)
        self.assertEqual(result["expiries"], [EXPIRY, "2026-12-29"])
        self.assertEqual(result["fetchedAt"], int(NOW.timestamp()))
        self.assertEqual(result["asOf"], "2026-12-18")
        row = result["rows"][0]
        self.assertEqual(
            row["ce"],
            {
                "price": 102,
                "oi": 500,
                "changeOi": -100,
                "volume": 1100,
                "lotSize": 50,
                "ask": 103,
                "bid": 101,
                "iv": 14.1,
                "delta": 0.5,
            },
        )
        self.assertIsNone(row["pe"]["changeOi"])
        self.assertIsNone(row["pe"]["ask"])
        self.assertIsNone(row["pe"]["price"])
        self.assertEqual(row["pe"]["oi"], 0)
        json.dumps(result, allow_nan=False)

    def test_rejects_wrong_expiry_and_wrong_sides(self):
        for replacement in (
            {"expiry": "2026-12-29"},
            {"call_options": option(2, oi=200), "put_options": None},
        ):
            broker._snapshot.cache_clear()
            broker._contracts.cache_clear()
            with (
                patch.object(
                    broker,
                    "_read",
                    side_effect=[[contract(2, "PE")], [{**snapshot(), **replacement}]],
                ),
                self.assertRaises(LookupError),
            ):
                broker.chain("NIFTY")

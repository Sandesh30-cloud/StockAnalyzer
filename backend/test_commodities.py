"""Offline checks for Biquote's newest-first OHLC feed."""

import json
import unittest
from io import BytesIO
from unittest.mock import patch

if __package__:
    from . import commodities
else:
    import commodities


def response(symbol, interval, times):
    bars = [
        {
            "openTime": timestamp,
            "open": 100,
            "high": 105,
            "low": 97,
            "close": 100 + i,
            "tickVolume": 500,
            "isOpen": i == 0,
        }
        for i, timestamp in enumerate(times)
    ]
    data = {"symbol": symbol, "interval": interval, "bars": bars}
    return BytesIO(json.dumps(data).encode())


class CommodityTests(unittest.TestCase):
    def setUp(self):
        for func in (commodities._daily, commodities._intraday):
            func.cache_clear()
            self.addCleanup(func.cache_clear)

    def test_daily_omits_open_bar_and_orders_completed_bars(self):
        times = [f"2025-06-0{day}T00:00:00Z" for day in [4, 3, 2]]
        with patch.object(
            commodities, "urlopen", return_value=response("USOIL", "1d", times)
        ):
            bars = commodities.daily("USOIL")
        self.assertEqual(str(bars.index.tz), "UTC")
        self.assertEqual(bars.index.day.tolist(), [2, 3])
        self.assertEqual(bars.Close.tolist(), [102, 101])
        self.assertEqual(bars.Volume.sum(), 0)

    def test_intraday_retains_live_bar_and_preceding_utc_close(self):
        times = ["2025-06-03T00:05:00Z", "2025-06-03T00:00:00Z", "2025-06-02T23:55:00Z"]
        with patch.object(
            commodities, "urlopen", return_value=response("XAUUSD", "5m", times)
        ) as fetch:
            bars = commodities.minutes("XAUUSD")
            self.assertEqual(bars.attrs["previousClose"], 102)
            self.assertEqual(bars.Close.tolist(), [101, 100])
            bars["Close"] = 0
            self.assertEqual(commodities.minutes("XAUUSD").Close.iloc[-1], 100)
            fetch.assert_called_once()

    def test_missing_data_and_wrong_instrument_do_not_supply_prices(self):
        for data in (
            response("USOIL", "5m", ["2025-06-03T00:05:00Z"]),
            response("XAUUSD", "5m", []),
        ):
            with (
                patch.object(commodities, "urlopen", return_value=data),
                self.assertRaises(ValueError),
            ):
                commodities.minutes("XAUUSD")

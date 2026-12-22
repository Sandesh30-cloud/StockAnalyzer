"""Offline checks for the data feeding the dashboard."""

import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException
from fastapi.testclient import TestClient

if __package__:
    from . import main
else:
    import main


class ApiRoutingTests(unittest.TestCase):
    def test_local_and_vercel_paths(self):
        with TestClient(main.app) as client:
            for prefix in ("", "/api"):
                with self.subTest(prefix=prefix):
                    health = client.get(f"{prefix}/health")
                    self.assertEqual(health.status_code, 200)
                    self.assertEqual(health.json(), {"status": "ok"})
                    universe = client.get(f"{prefix}/order-blocks/universe")
                    self.assertEqual(universe.status_code, 200)
                    self.assertTrue(universe.json()["nse"])
            self.assertEqual(client.get("/api/api/health").status_code, 404)


class IpoTests(unittest.TestCase):
    def test_listing_uses_visible_figures_and_last_two_full_years(self):
        html = """
            <script>Price Band
            ₹999</script>
            <style>/* Current GMP ₹800 */</style>
            <noscript>QIB 99x</noscript>
            <div>Price Band</div><span>₹1,100-1,250</span>
            <p>Previous premium of ₹50</p>
            <div>Current GMP</div><span>₹90</span>
            <p>QIB 50% | NII 15% | Retail 35%</p>
            <div>QIB</div><b>0.22x</b>
            <div>NII</div><b>1.46×</b>
            <div>Retail</div><b>0.86X</b>
            <table>
                <tr><th>Period Ended</th><th>Total Income</th><th>PAT</th></tr>
                <tr><td>6M FY2026</td><td>60</td><td>4</td></tr>
                <tr><td>FY 2025</td><td>125</td><td>8</td></tr>
                <tr><td>FY 2024</td><td>100</td><td>10</td></tr>
                <tr><td>FY 2023</td><td>90</td><td>5</td></tr>
            </table>
        """
        with patch.object(main, "fetch_text_url", return_value=html) as fetch:
            data = main.fetch_ipo_data_by_company_name("Example")
        fetch.assert_called_once_with(data["sourceUrl"])
        self.assertEqual(data["issuePrice"], 1250)
        self.assertEqual(data["gmp"], 90)
        self.assertEqual(data["qibSubscription"], 0.22)
        self.assertEqual(data["hniSubscription"], 1.46)
        self.assertEqual(data["retailSubscription"], 0.86)
        self.assertIsNone(data["revenueGrowth"])
        self.assertEqual(data["totalIncomeGrowth"], 25)
        self.assertEqual(data["profitGrowth"], -20)

    def test_missing_price_returns_manual_entry_error(self):
        with patch.object(
            main, "fetch_text_url", return_value="<p>Price Band</p><p>TBA</p>"
        ):
            result = main.ipo_advisor(main.IpoAdvisorRequest(companyName="Example"))
        self.assertIn("manually", result["error"])


class MarketTests(unittest.TestCase):
    def test_commodity_model_retains_history_across_utc_midnight(self):
        times = pd.date_range("2026-05-14 14:00", periods=145, freq="5min", tz="UTC")
        bars = pd.DataFrame(
            {"Open": 99, "High": 102, "Low": 98, "Close": 100, "Ticks": 30},
            index=times,
        )
        for cache in (main.activity_bars, main.commodities._intraday):
            cache.cache_clear()
            self.addCleanup(cache.cache_clear)
        with patch.object(main.commodities, "_bars", return_value=bars) as fetch:
            quotes = main.commodities.minutes("XAUUSD")
            activity, _, _ = main.activity_bars("XAUUSD")
            fetch.assert_called_once_with("XAUUSD", "5m")
        self.assertEqual(len(quotes), 25)
        self.assertEqual(quotes.attrs["previousClose"], 100)
        self.assertEqual(quotes.attrs["observedAt"], activity.attrs["observedAt"])
        now = times[-1] + pd.Timedelta(minutes=1)
        activity = activity.copy()
        activity.attrs["observedAt"] = now
        pulse = main.volume.pulse(activity, pd.DataFrame(), now, ticks=True)
        self.assertEqual(pulse["sessionVolume"], 25 * 30)
        self.assertIsNotNone(pulse["model"])
        self.assertIsNotNone(pulse["model"]["changePct"])

    def test_activity_timestamps_the_snapshot_before_requesting_quotes(self):
        main.activity_bars.cache_clear()
        self.addCleanup(main.activity_bars.cache_clear)

        def history(**kwargs):
            return pd.DataFrame({"Close": [100]}, index=[pd.Timestamp.now(tz="UTC")])

        with patch.object(main.yf, "Ticker") as ticker:
            ticker.return_value.history.side_effect = history
            ticker.return_value.history_metadata = {}
            frame, _, _ = main.activity_bars("EXAMPLE")
            cached, _, _ = main.activity_bars("EXAMPLE")
            ticker.return_value.history.assert_called_once()
        self.assertLessEqual(frame.attrs["observedAt"], frame.index[0])
        self.assertEqual(frame.attrs["observedAt"], cached.attrs["observedAt"])

    def test_commodity_quotes_survive_missing_daily_history(self):
        bars = pd.DataFrame(
            {"High": [82], "Low": [78], "Close": [80]},
            index=pd.to_datetime(["2026-05-15T14:00:00Z"]),
        )
        bars.attrs["previousClose"] = 79
        with (
            patch.object(main.commodities, "minutes", return_value=bars),
            patch.object(main, "year_for", side_effect=ValueError),
        ):
            _, meta = main.commodity_intraday("USOIL")
        self.assertEqual(meta["previousClose"], 79)
        self.assertNotIn("fiftyTwoWeekHigh", meta)

    def test_commodity_forecast_does_not_substitute_futures(self):
        with (
            patch.object(main.commodities, "daily", side_effect=ValueError),
            patch.object(main.yf, "Ticker") as vendor,
            self.assertRaises(HTTPException) as error,
        ):
            main.forecast("xauusd")
        self.assertEqual(error.exception.status_code, 503)
        vendor.assert_not_called()

    def test_market_aliases_and_explicit_futures_labels(self):
        self.assertEqual(main.search_stock("XAU/USD")["results"][0]["symbol"], "XAUUSD")
        self.assertEqual(main.vendor_symbol("EURUSD"), "EURUSD=X")
        self.assertIn("Biquote", main.instrument_note("USOIL", "1y"))
        self.assertIn("CL=F", main.instrument_note("USOIL", "2y"))
        self.assertIn("GC=F", main.instrument_note("XAUUSD", "5y"))

    def test_negative_equity_and_losses_do_not_generate_buy_signals(self):
        info = {
            "totalStockholderEquity": -100,
            "netIncomeToCommon": -10,
            "totalDebt": 50,
            "trailingPE": 20,
            "forwardPE": -5,
        }
        result = main.build_recommendation_payload(
            "EXAMPLE", info, None, pd.DataFrame()
        )
        self.assertIsNone(result["metrics"]["roe"])
        self.assertEqual(result["metrics"]["debtToEquity"], -0.5)
        self.assertEqual(result["longTerm"]["score"], 0)

    def test_rsi_on_one_direction_and_flat_prices(self):
        for step, expected in ((1, 100), (-1, 0), (0, 50)):
            with self.subTest(step=step):
                prices = pd.Series([100 + i * step for i in range(15)])
                self.assertEqual(main.compute_rsi(prices).iloc[-1], expected)

    def test_market_keeps_successful_quotes_in_request_order(self):
        def intraday(symbol):
            if symbol == "MISSING":
                raise ValueError("No prices")
            return {"symbol": symbol, "price": 50}, None

        with patch.object(main, "intraday", side_effect=intraday):
            quotes = main.market(" example.ns, MISSING, EXAMPLE.NS, ^INDEX")["quotes"]
        self.assertEqual(
            [q["symbol"] for q in quotes], ["EXAMPLE.NS", "MISSING", "^INDEX"]
        )
        self.assertEqual(quotes[0]["price"], 50)
        self.assertIn("error", quotes[1])
        self.assertEqual(quotes[2]["price"], 50)

    def test_market_reports_outage_if_all_quotes_fail(self):
        with (
            patch.object(main, "intraday", side_effect=TimeoutError),
            self.assertRaises(HTTPException) as error,
        ):
            main.market("EXAMPLE,OTHER")
        self.assertEqual(error.exception.status_code, 503)

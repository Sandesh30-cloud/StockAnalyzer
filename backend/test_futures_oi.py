"""Offline checks for the common-expiry futures comparison."""

import unittest
from datetime import date, datetime, timedelta
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile
from zoneinfo import ZoneInfo

if __package__:
    from . import futures_oi as oi
else:
    import futures_oi as oi

DAY = date(2026, 11, 25)
PRIOR = DAY - timedelta(days=1)
FRONT = "2026-12-29"


def archive(day, *rows):
    out = BytesIO()
    header = "TradDt,Sgmt,Src,FinInstrmTp,OptnTp,TckrSymb,XpryDt,OpnIntrst,ChngInOpnIntrst,NewBrdLotQty,ClsPric\n"
    with ZipFile(out, "w") as z:
        z.writestr(oi._name(day), header + "".join(row + "\n" for row in rows))
    return out.getvalue()


class FuturesTests(unittest.TestCase):
    def tearDown(self):
        oi._latest.cache_clear()
        oi._report.cache_clear()

    def test_only_stock_futures_with_common_expiries(self):
        prior = oi._parse(
            archive(
                PRIOR,
                "2026-11-24,FO,NSE,STF,,M&M,2026-11-24,900,0,10,60",
                "2026-11-24,FO,NSE,STF,,M&M,2026-12-29,100,0,10,100",
                "2026-11-24,FO,NSE,STF,,M&M,2027-01-26,300,0,10,200",
            ),
            PRIOR,
        )
        current = oi._parse(
            archive(
                DAY,
                "2026-11-25,FO,NSE,STF,,M&M,2027-02-23,500,500,10,200",
                "2026-11-25,FO,NSE,STF,,M&M,2027-01-26,320,20,10,198",
                "2026-11-25,FO,NSE,STF,,M&M,2026-12-29,120,20,10,101",
                "2026-11-25,FO,NSE,STO,CE,M&M,2026-12-29,50,10,10,3",
                "2026-11-25,FO,NSE,IDF,,INDEX,2026-12-29,40,10,10,90",
            ),
            DAY,
        )
        self.assertEqual(list(current), ["M&M.NS"])
        row = oi._compare(DAY, current, PRIOR, prior)["M&M.NS"]
        self.assertEqual(row["previousDate"], PRIOR.isoformat())
        self.assertEqual(row["asOf"], DAY.isoformat())
        self.assertEqual(row["openInterest"], 440)
        self.assertEqual(row["changePct"], 10)
        self.assertEqual(row["frontExpiry"], FRONT)
        self.assertEqual(row["priceChangePct"], 1)
        self.assertTrue(row["source"].endswith("_20261125_F_0000.csv.zip"))

    def test_skip_missing_reports_and_cache_completed_comparison(self):
        prior = {"M&M.NS": {FRONT: oi.Future(100, 0, 10, None)}}
        current = {"M&M.NS": {FRONT: oi.Future(80, -20, 10, 99)}}
        missing = HTTPError("https://example.org", 404, "", {}, None)
        with patch.object(oi, "_report", side_effect=[missing, current, prior]) as read:
            row = oi._latest(DAY + timedelta(days=1))["M&M.NS"]
            self.assertEqual(row["changePct"], -20)
            self.assertIsNone(row["priceChangePct"])
            self.assertEqual(row["asOf"], DAY.isoformat())
            oi._latest(DAY + timedelta(days=1))
            self.assertEqual(read.call_count, 3)

    def test_next_refresh_retries_failed_comparison_and_reuses_success(self):
        prior = {"M&M.NS": {FRONT: oi.Future(100, 0, 10, None)}}
        current = {"M&M.NS": {FRONT: oi.Future(80, -20, 10, 99)}}
        with (
            patch.object(oi, "datetime") as clock,
            patch.object(
                oi, "_report", side_effect=[current, TimeoutError(), current, prior]
            ) as read,
        ):
            clock.now.return_value = datetime(
                2026, 11, 25, 16, tzinfo=ZoneInfo("Asia/Kolkata")
            )
            self.assertEqual(oi.latest(), {})
            for _ in range(2):
                self.assertEqual(oi.latest()["M&M.NS"]["changePct"], -20)
            self.assertEqual(
                [call.args[0] for call in read.call_args_list], [DAY, PRIOR, DAY, PRIOR]
            )

    def test_no_inferred_change_for_lot_adjustments_or_zero_baseline(self):
        current = {"M&M.NS": {FRONT: oi.Future(80, -20, 10, 99)}}
        for old in [oi.Future(100, 0, 5, 100), oi.Future(120, 0, 10, 100)]:
            self.assertEqual(
                oi._compare(DAY, current, PRIOR, {"M&M.NS": {FRONT: old}}), {}
            )
        prior = {"M&M.NS": {FRONT: oi.Future(0, 0, 10, 99)}}
        current = {"M&M.NS": {FRONT: oi.Future(80, 80, 10, 99)}}
        self.assertEqual(oi._compare(DAY, current, PRIOR, prior), {})

    def test_reject_mismatched_date_and_duplicate_rows(self):
        row = "2026-11-25,FO,NSE,STF,,M&M,2026-12-29,10,0,10,100"
        with self.assertRaises(ValueError):
            oi._parse(archive(PRIOR, row), PRIOR)
        with self.assertRaises(ValueError):
            oi._parse(archive(DAY, row, row), DAY)

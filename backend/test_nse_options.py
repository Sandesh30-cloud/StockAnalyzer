"""Offline tests for the dated NSE index and stock option chain."""

import json
import unittest
from datetime import date, datetime, timedelta
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError
from zipfile import ZipFile
from zoneinfo import ZoneInfo

if __package__:
    from . import nse_options as options
else:
    import nse_options as options

DAY = date(2026, 12, 22)
IST = ZoneInfo("Asia/Kolkata")
NEXT = "2026-12-29"
LATER = "2027-01-05"
HEADER = (
    "TradDt,Sgmt,Src,FinInstrmTp,OptnTp,TckrSymb,XpryDt,StrkPric,UndrlygPric,"
    "ClsPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,NewBrdLotQty,SttlmPric"
)


def archive(*rows):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr(options._name(DAY), "\n".join((HEADER, *rows)))
    return out.getvalue()


CALL = f"{DAY},FO,NSE,IDO,CE,NIFTY,{NEXT},100,101,6,1000,-50,7,25,7.3"
PUT = f"{DAY},FO,NSE,IDO,PE,NIFTY,{NEXT},100,101,4,125,25,2,25,5.0"


class OptionTests(unittest.TestCase):
    def tearDown(self):
        options._latest.cache_clear()
        options._report.cache_clear()

    def test_group_index_and_stock_legs_skip_futures_and_sort(self):
        report = options._parse(
            archive(
                CALL,
                PUT,
                CALL.replace("NIFTY", "BANKNIFTY"),
                f"{DAY},FO,NSE,STO,CE,M&M,{NEXT},3200,3250,86,200,0,1,200,99",
                f"{DAY},FO,NSE,STF,,M&M,{NEXT},,3250,3250,200,0,1,200,99",
                f"{DAY},FO,NSE,IDO,PE,NIFTY,{NEXT},95,101,1.50,25,0,0,25,0.40",
            ),
            DAY,
        )
        self.assertEqual(set(report), {"NIFTY", "BANKNIFTY", "M&M.NS"})
        with patch.object(options, "_latest", return_value=(DAY, report)):
            chain = options.chain("NIFTY")
            self.assertEqual(chain["asOf"], DAY.isoformat())
            self.assertEqual(chain["spot"], 101)
            lower, higher = chain["rows"]
            self.assertEqual(lower["strike"], 95)
            self.assertIsNone(lower["ce"])
            self.assertIsNone(lower["pe"]["price"])
            self.assertEqual(lower["pe"]["volume"], 0)
            self.assertEqual(higher["strike"], 100)
            self.assertEqual(
                higher["ce"],
                {"price": 6, "oi": 1000, "changeOi": -50, "volume": 7, "lotSize": 25},
            )
            self.assertEqual(higher["pe"]["changeOi"], 25)
            self.assertEqual(options.chain("m&m.ns")["rows"][0]["ce"]["lotSize"], 200)
            with self.assertRaises(LookupError):
                options.chain("UNKNOWN.NS")
            with self.assertRaises(ValueError):
                options.chain("NIFTY", LATER)

    def test_expiry_selection_reuses_report_and_isolates_results(self):
        data = archive(
            CALL.replace(NEXT, LATER), CALL, CALL.replace(NEXT, str(DAY)), PUT
        )
        with (
            patch.object(options, "datetime") as clock,
            patch.object(options, "urlopen", return_value=BytesIO(data)) as fetch,
        ):
            clock.now.return_value = datetime(2026, 12, 22, 15, 30, tzinfo=IST)
            chain = options.chain("NIFTY")
            self.assertEqual(chain["expiries"], [str(DAY), NEXT, LATER])
            self.assertEqual(chain["expiry"], NEXT)
            chain["rows"][0]["ce"]["price"] = 99
            self.assertEqual(options.chain("NIFTY", NEXT)["rows"][0]["ce"]["price"], 6)
            self.assertEqual(options.chain("NIFTY", str(DAY))["expiry"], str(DAY))
            # Publication lookup expires before the indexed report itself.
            options._latest.cache_clear()
            self.assertEqual(options.chain("NIFTY", LATER)["expiry"], LATER)
            fetch.assert_called_once()
            self.assertTrue(
                fetch.call_args.args[0].endswith(options._name(DAY) + ".zip")
            )

    def test_indian_cutoff_and_absent_reports(self):
        missing = HTTPError("https://example.org", 404, "", {}, None)
        report = options._parse(archive(CALL), DAY)
        with (
            patch.object(options, "datetime") as clock,
            patch.object(options, "_report", side_effect=[missing, report]) as read,
        ):
            clock.now.return_value = datetime(2026, 12, 24, 15, 29, tzinfo=IST)
            chain = options.chain("NIFTY")
            self.assertEqual(chain["asOf"], str(DAY))
            self.assertEqual(read.call_args_list[0].args[0], DAY + timedelta(days=1))
            self.assertEqual(read.call_args_list[1].args[0], DAY)
            self.assertEqual(clock.now.call_args.args[0].key, "Asia/Kolkata")

    def test_bad_report_returns_unavailable(self):
        for bad in (
            archive(CALL, CALL),
            archive(CALL.replace("FO", "CM")),
            archive(CALL.replace(str(DAY), "2026-12-21")),
            archive(CALL.replace("100,101", "nan,101")),
            b"not a zip",
        ):
            options._latest.cache_clear()
            with (
                patch.object(options, "datetime") as clock,
                patch.object(options, "urlopen", return_value=BytesIO(bad)) as fetch,
            ):
                clock.now.return_value = datetime(2026, 12, 22, 16, 0, tzinfo=IST)
                with self.assertRaises(LookupError):
                    options.chain("NIFTY")
                fetch.assert_called_once()

    def test_next_refresh_retries_failed_report_and_reuses_success(self):
        report = options._parse(archive(CALL), DAY)
        unavailable = HTTPError("https://example.org", 503, "", {}, None)
        with (
            patch.object(options, "datetime") as clock,
            patch.object(
                options, "_report", side_effect=[TimeoutError(), unavailable, report]
            ) as read,
        ):
            clock.now.return_value = datetime(2026, 12, 22, 16, 0, tzinfo=IST)
            for _ in range(2):
                with self.assertRaises(LookupError):
                    options.chain("NIFTY")
            for _ in range(2):
                self.assertEqual(options.chain("NIFTY")["asOf"], str(DAY))
            self.assertEqual([call.args[0] for call in read.call_args_list], [DAY] * 3)

    def test_unusable_quotes_and_inconsistent_spot_are_not_invented(self):
        bad = f"{DAY},FO,NSE,IDO,PE,NIFTY,{NEXT},100,111,inf,25,50,3,0,9"
        report = options._parse(archive(CALL, bad), DAY)
        with patch.object(options, "_latest", return_value=(DAY, report)):
            data = options.chain("NIFTY")
        self.assertIsNone(data["spot"])
        put = data["rows"][0]["pe"]
        self.assertIsNone(put["price"])
        self.assertIsNone(put["lotSize"])
        self.assertIsNone(put["changeOi"])
        json.dumps(data, allow_nan=False)

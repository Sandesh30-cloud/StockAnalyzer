"""End-of-day stock futures from NSE's final F&O UDiFF archive.

One report covers the exchange. Compare the latest two published dates, keeping
only expiries present in both. The exchange's OpnIntrst is in underlying units.
See https://www.nseindia.com/all-reports-derivatives.
"""

import csv
from datetime import date, datetime, time, timedelta
from http.client import HTTPException
from io import BytesIO, TextIOWrapper
from math import isfinite
from threading import Condition
from typing import NamedTuple
from urllib.error import HTTPError
from urllib.request import urlopen
from zipfile import BadZipFile, ZipFile
from zlib import error as CompressionError
from zoneinfo import ZoneInfo

from cachetools import TTLCache, cached

_ARCHIVE = "https://archives.nseindia.com/content/fo/"
_REPORT_ERRORS = (
    OSError,
    HTTPException,
    BadZipFile,
    CompressionError,
    EOFError,
    csv.Error,
    KeyError,
    TypeError,
    ValueError,
    AttributeError,
    RuntimeError,
)


class Future(NamedTuple):
    oi: int
    change: int
    lot: int
    close: float | None


Contracts = dict[str, dict[str, Future]]


def _name(day: date) -> str:
    return f"BhavCopy_NSE_FO_0_0_0_{day:%Y%m%d}_F_0000.csv"


def _parse(payload: bytes, day: date) -> Contracts:
    result: Contracts = {}
    with ZipFile(BytesIO(payload)) as archive:
        file = archive.getinfo(_name(day))
        if file.file_size > 64_000_000:
            raise ValueError("Unexpected F&O report size")
        with TextIOWrapper(
            archive.open(file), encoding="utf-8-sig", newline=""
        ) as stream:
            for row in csv.DictReader(stream):
                if row["FinInstrmTp"] != "STF" or row["OptnTp"]:
                    continue
                if (
                    row["TradDt"] != day.isoformat()
                    or row["Sgmt"] != "FO"
                    or row["Src"] != "NSE"
                ):
                    raise ValueError("Unexpected F&O report date or segment")
                symbol = row["TckrSymb"].strip()
                expiry = row["XpryDt"]
                oi, change, lot = (
                    int(row["OpnIntrst"]),
                    int(row["ChngInOpnIntrst"]),
                    int(row["NewBrdLotQty"]),
                )
                contracts = result.setdefault(symbol + ".NS", {})
                if (
                    not symbol
                    or expiry in contracts
                    or date.fromisoformat(expiry) < day
                    or oi < 0
                    or lot <= 0
                ):
                    raise ValueError("Invalid stock future")
                try:
                    close = float(row.get("ClsPric") or 0)
                except ValueError:
                    close = 0
                contracts[expiry] = Future(
                    oi, change, lot, close if isfinite(close) and close > 0 else None
                )
    if not result:
        raise ValueError("No stock futures in report")
    return result


@cached(TTLCache(maxsize=6, ttl=86400), condition=Condition())
def _report(day: date) -> Contracts:
    with urlopen(_ARCHIVE + _name(day) + ".zip", timeout=6) as response:
        payload = response.read(12_000_001)
    if len(payload) > 12_000_000:
        raise ValueError("Unexpected archive size")
    return _parse(payload, day)


def _compare(
    day: date, current: Contracts, prior_day: date, prior: Contracts
) -> dict[str, dict]:
    rows = {}
    for symbol, contracts in current.items():
        previous = prior.get(symbol, {})
        shared = contracts.keys() & previous.keys()
        # Exclude inconsistent histories and lot adjustments for the whole stock.
        if any(
            contracts[e].lot != previous[e].lot
            or contracts[e].oi - contracts[e].change != previous[e].oi
            for e in shared
        ):
            continue
        previous_oi = sum(previous[e].oi for e in shared)
        if not previous_oi:
            continue
        latest_oi = sum(contracts[e].oi for e in shared)
        front = min(shared)
        last, old = contracts[front].close, previous[front].close
        rows[symbol] = {
            "asOf": day.isoformat(),
            "previousDate": prior_day.isoformat(),
            "openInterest": latest_oi,
            "changePct": round(100 * (latest_oi - previous_oi) / previous_oi, 3),
            "frontExpiry": front,
            "priceChangePct": round(100 * (last / old - 1), 3)
            if last and old
            else None,
            "source": _ARCHIVE + _name(day) + ".zip",
        }
    return rows


@cached(TTLCache(maxsize=2, ttl=900), condition=Condition())
def _latest(through: date) -> dict[str, dict]:
    current = None
    # Weekend sessions can exist. Only skip dates explicitly absent from the archive.
    for offset in range(8):
        day = through - timedelta(days=offset)
        try:
            report = _report(day)
        except HTTPError as error:
            if error.code != 404:
                raise
            continue
        if current is not None:
            return _compare(*current, day, report)
        current = day, report
    return {}


def latest() -> dict[str, dict]:
    """Map Yahoo .NS symbols to final futures OI. Unavailable data yields an empty map."""
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    through = (
        now.date() if now.time() >= time(15, 30) else now.date() - timedelta(days=1)
    )
    # Keep temporary failures out of the publication cache so refresh can retry.
    try:
        return _latest(through)
    except _REPORT_ERRORS:
        return {}

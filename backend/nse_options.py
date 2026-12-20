"""Dated stock and index options from NSE's final UDiFF F&O bhavcopy.

https://www.nseindia.com/all-reports-derivatives

Open interest and its change are in underlying units. TtlTradgVol counts
contracts. Lot size is per contract and can vary across expiries. A zero-trade
row can carry forward an old close, so only show ClsPric for traded contracts.
The archive contains no current bid, ask or intraday quote timestamp.
"""

import csv
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from io import BytesIO, TextIOWrapper
from math import isfinite
from threading import Condition
from typing import NamedTuple
from urllib.error import HTTPError
from urllib.request import urlopen
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from cachetools import TTLCache, cached

if __package__:
    from .futures_oi import _ARCHIVE, _REPORT_ERRORS, _name
else:
    from futures_oi import _ARCHIVE, _REPORT_ERRORS, _name


class _Leg(NamedTuple):
    price: float | None
    oi: int | None
    changeOi: int | None
    volume: int | None
    lotSize: int | None


@dataclass
class _Underlying:
    spots: set[float] = field(default_factory=set)
    # Expiry -> strike -> ce / pe. Some strikes only have one listed side.
    expiries: dict[str, dict[float, dict[str, _Leg]]] = field(default_factory=dict)


def _price(raw: str | None) -> float | None:
    try:
        value = float(raw or 0)
    except ValueError:
        return None
    return value if isfinite(value) and value > 0 else None


def _number(raw: str | None, minimum: int | None = None) -> int | None:
    try:
        value = int(raw or "")
    except ValueError:
        return None
    return value if minimum is None or value >= minimum else None


def _leg(row: dict) -> _Leg:
    volume = _number(row["TtlTradgVol"], 0)
    oi = _number(row["OpnIntrst"], 0)
    change = _number(row["ChngInOpnIntrst"])
    if oi is None or (change is not None and change > oi):
        change = None  # An impossible negative previous OI cannot support a change.
    return _Leg(
        _price(row["ClsPric"]) if volume else None,
        oi,
        change,
        volume,
        _number(row["NewBrdLotQty"], 1),
    )


def _parse(payload: bytes, day: date) -> dict[str, _Underlying]:
    result: dict[str, _Underlying] = {}
    trade_date = day.isoformat()
    with ZipFile(BytesIO(payload)) as archive:
        file = archive.getinfo(_name(day))
        if file.file_size > 64_000_000:
            raise ValueError("Unexpected F&O report size")
        with TextIOWrapper(
            archive.open(file), encoding="utf-8-sig", newline=""
        ) as stream:
            for row in csv.DictReader(stream):
                kind = row["FinInstrmTp"]
                if kind not in ("IDO", "STO"):
                    continue
                ticker = row["TckrSymb"].strip()
                if kind == "IDO" and ticker not in ("NIFTY", "BANKNIFTY"):
                    continue
                expiry = row["XpryDt"]
                strike = _price(row["StrkPric"])
                side = row["OptnTp"].lower()
                if (
                    row["TradDt"] != trade_date
                    or row["Sgmt"] != "FO"
                    or row["Src"] != "NSE"
                    or not ticker
                    or not strike
                    or side not in ("ce", "pe")
                    or date.fromisoformat(expiry) < day
                ):
                    raise ValueError("Invalid option record")
                symbol = ticker if kind == "IDO" else ticker + ".NS"
                if symbol not in result:
                    result[symbol] = _Underlying()
                item = result[symbol]
                if spot := _price(row["UndrlygPric"]):
                    item.spots.add(spot)
                pair = item.expiries.setdefault(expiry, {}).setdefault(strike, {})
                if side in pair:
                    raise ValueError("Duplicate option contract")
                pair[side] = _leg(row)
    if not result:
        raise ValueError("No options in report")
    return result


@cached(TTLCache(maxsize=1, ttl=86400), condition=Condition())
def _report(day: date) -> dict[str, _Underlying]:
    """Download and index once for every underlying and expiry on this date."""
    with urlopen(_ARCHIVE + _name(day) + ".zip", timeout=6) as response:
        payload = response.read(12_000_001)
    if len(payload) > 12_000_000:
        raise ValueError("Unexpected archive size")
    return _parse(payload, day)


@cached(TTLCache(maxsize=1, ttl=600), condition=Condition())
def _latest(through: date) -> tuple[date, dict[str, _Underlying]] | None:
    # Recheck missing dates after publication without fetching the indexed
    # file again. A malformed report or a network error is not a holiday.
    for offset in range(8):
        day = through - timedelta(days=offset)
        try:
            return day, _report(day)
        except HTTPError as error:
            if error.code != 404:
                raise
    return None


def chain(symbol: str, expiry: str | None = None) -> dict:
    """Read a single expiry from the latest completed report, never a live feed."""
    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    through = (
        now.date() if now.time() >= time(15, 30) else now.date() - timedelta(days=1)
    )
    # Convert failures outside the cache. The next refresh can retry the same date.
    try:
        report = _latest(through)
    except _REPORT_ERRORS as error:
        raise LookupError("NSE closing report unavailable") from error
    if not report:
        raise LookupError("NSE closing report unavailable")
    day, instruments = report
    symbol = symbol.strip().upper()
    if symbol not in instruments:
        raise LookupError("No listed options for this underlying in the NSE report")
    item = instruments[symbol]
    expiries = sorted(item.expiries)
    if expiry is None:
        expiry = next((e for e in expiries if e > day.isoformat()), expiries[0])
    if expiry not in item.expiries:
        raise ValueError("Expiry not in the NSE report for this underlying")
    return {
        "symbol": symbol,
        "asOf": day.isoformat(),
        "spot": next(iter(item.spots)) if len(item.spots) == 1 else None,
        "expiry": expiry,
        "expiries": expiries,
        "rows": [
            {
                "strike": strike,
                "ce": pair["ce"]._asdict() if "ce" in pair else None,
                "pe": pair["pe"]._asdict() if "pe" in pair else None,
            }
            for strike, pair in sorted(item.expiries[expiry].items())
        ],
    }

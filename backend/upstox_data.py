"""Read-only Upstox snapshots for NSE stocks and indices.

https://upstox.com/developer/api-documentation/get-full-market-quote-v3/
https://upstox.com/developer/api-documentation/get-pc-option-chain/
https://upstox.com/developer/api-documentation/get-option-contracts/
https://upstox.com/developer/api-documentation/v3/get-intra-day-candle-data/

Option chain timestamps denote retrieval in India. The option chain response
has no exchange quote timestamp. OI and volume retain the broker's quantities.
"""

import gzip
import json
import os
from datetime import date, datetime, timedelta
from http.client import HTTPException, HTTPSConnection
from io import BytesIO
from math import isfinite
from threading import Condition
from time import monotonic
from urllib.parse import quote, urlencode
from zlib import error as CompressionError
from zoneinfo import ZoneInfo

import pandas as pd
from cachetools import TTLCache, cached

_IST = ZoneInfo("Asia/Kolkata")
_API = "api.upstox.com"
_INDICES = {"NIFTY": "NSE_INDEX|Nifty 50", "BANKNIFTY": "NSE_INDEX|Nifty Bank"}
_cooldown = 0.0
_INVALID = (TypeError, ValueError, AttributeError, KeyError, IndexError, OverflowError)


def configured() -> bool:
    return bool(os.environ.get("UPSTOX_ACCESS_TOKEN", "").strip())


def _now():
    return datetime.now(_IST)


def _read(path, *, master=False):
    """Only the fixed API host receives the bearer header. Never follow redirects."""
    global _cooldown
    if monotonic() < _cooldown:
        raise LookupError("Upstox rate limit. Retry later.")
    headers = {
        "User-Agent": "StockAnalyzer/1.0",
        "Accept": "*/*" if master else "application/json",
    }
    if not master:
        headers["Authorization"] = "Bearer " + os.environ["UPSTOX_ACCESS_TOKEN"].strip()
    client = HTTPSConnection("assets.upstox.com" if master else _API, timeout=7)
    try:
        client.request("GET", path, headers=headers)
        with client.getresponse() as response:
            if response.status == 429:
                _cooldown = monotonic() + 60
                raise LookupError("Upstox rate limit. Retry later.")
            if response.status in (401, 403) and not master:
                raise LookupError("Check the server's Upstox access token.")
            if response.status != 200:
                raise LookupError("Upstox market data unavailable.")
            raw = response.read(12_000_001)
        if len(raw) > 12_000_000:
            raise ValueError
        if master:
            with gzip.GzipFile(fileobj=BytesIO(raw)) as archive:
                raw = archive.read(96_000_001)
            if len(raw) > 96_000_000:
                raise ValueError
            return json.loads(raw)
        payload = json.loads(raw)
        if payload.get("status") != "success":
            raise ValueError
        return payload["data"]
    except (*_INVALID, OSError, HTTPException, EOFError, CompressionError):
        raise LookupError("Upstox market data unavailable.") from None
    finally:
        client.close()


@cached(TTLCache(maxsize=2, ttl=21_600), condition=Condition())
def _equities(day):
    records = _read("/market-quote/instruments/exchange/NSE.json.gz", master=True)
    return {
        row["trading_symbol"] + ".NS": row["instrument_key"]
        for row in records
        if row.get("segment") == "NSE_EQ"
        and row.get("instrument_type") == "EQ"
        and row.get("isin")
        and row.get("instrument_key") == "NSE_EQ|" + row["isin"]
    }


def _key(symbol, day):
    if not configured():
        raise LookupError("Upstox market data is not configured.")
    if symbol in _INDICES:
        return _INDICES[symbol]
    if not symbol.endswith(".NS"):
        raise LookupError("Choose an NSE underlying.")
    try:
        return _equities(day)[symbol]
    except _INVALID:
        raise LookupError("NSE instrument unavailable on Upstox.") from None


def _number(value):
    if (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and isfinite(value)
    ):
        return value
    return None


def _price(value):
    number = _number(value)
    return number if number is not None and number > 0 else None


def _quantity(value):
    number = _number(value)
    return (
        int(number)
        if number is not None and number >= 0 and number == int(number)
        else None
    )


def _quote_time(item, index):
    if index:
        # An index has no trades. Upstox timestamps its response in ISO 8601.
        stamp = datetime.fromisoformat(item["timestamp"])
        return int(stamp.timestamp()) if stamp.tzinfo is not None else None
    # A fresh HTTP response may still contain an old last trade. Never replace
    # a missing trade time with the time the provider generated the response.
    millis = str(item["last_trade_time"])
    if len(millis) == 13 and millis.isdecimal():
        return int(millis) // 1000
    return None


@cached(TTLCache(maxsize=8, ttl=5), condition=Condition())
def _quote_batch(keys):
    query = urlencode({"instrument_key": ",".join(keys)}, quote_via=quote)
    records = _read("/v3/market-quote/quotes?" + query)
    requested = set(keys)
    quotes = {}
    for item in records.values():
        try:
            token = item["instrument_token"]
            if token not in requested:
                continue
            index = token.startswith("NSE_INDEX|")
            price = _price(item["last_price"])
            stamp = _quote_time(item, index)
            if price is None or not stamp or stamp < 0:
                continue
            ohlc = item.get("ohlc") or {}
            quotes[token] = {
                "price": price,
                "asOf": stamp,
                "open": _price(ohlc.get("open")),
                "previousClose": _price(item.get("prev_close_price")),
                "volume": None if index else _quantity(item.get("volume")),
            }
        except _INVALID:
            # One malformed quote must not hide the rest of the market.
            continue
    if not quotes:
        raise LookupError("No timestamped Upstox quotes available.")
    return quotes


def market_quotes(symbols: tuple[str, ...]) -> dict[str, dict]:
    """Map NSE symbols to trade snapshots, preserving the provider's timestamps."""
    if not configured():
        raise LookupError("Upstox market data is not configured.")
    if len(symbols) > 500:
        raise ValueError("Choose up to 500 instruments.")
    try:
        stocks = (
            _equities(_now().date()) if any(s.endswith(".NS") for s in symbols) else {}
        )
        instruments = {
            token: symbol
            for symbol in symbols
            if (token := _INDICES.get(symbol) or stocks.get(symbol))
        }
        # A stable key lets overlapping refreshes share the same request. Keep
        # encoded URLs short enough for proxies while fitting all NSE F&O stocks.
        keys = sorted(instruments)
        result = {}
        for start in range(0, len(keys), 250):
            batch = _quote_batch(tuple(keys[start : start + 250]))
            for token, quote_data in batch.items():
                result[instruments[token]] = quote_data.copy()
        return result
    except _INVALID:
        raise LookupError("Invalid Upstox market quotes.") from None


@cached(TTLCache(maxsize=24, ttl=1_800), condition=Condition())
def _contracts(key, day):
    query = urlencode({"instrument_key": key}, quote_via=quote)
    records = _read("/v2/option/contract?" + query)
    contracts = {}
    for item in records:
        if item["underlying_key"] != key or item["segment"] != "NSE_FO":
            continue
        expiry = date.fromisoformat(item["expiry"])
        strike = _price(item["strike_price"])
        side = item["instrument_type"]
        if expiry < day or not strike or side not in ("CE", "PE"):
            continue
        contract = item["instrument_key"]
        if contract.startswith("NSE_FO|"):
            lots = contracts.setdefault(expiry.isoformat(), {})
            lots[contract] = (strike, side, _quantity(item.get("lot_size")) or None)
    if not contracts:
        raise LookupError("No available Upstox options for this underlying.")
    return contracts


def _leg(item, contracts, strike, side):
    if not item or not item.get("market_data"):
        return None
    spec = contracts.get(item["instrument_key"])
    if not spec or spec[:2] != (strike, side):
        return None
    data = item["market_data"]
    greeks = item.get("option_greeks") or {}
    oi = _quantity(data.get("oi"))
    prev = _quantity(data.get("prev_oi"))
    return {
        "price": _price(data.get("ltp")),
        "oi": oi,
        "changeOi": oi - prev if oi is not None and prev is not None else None,
        "volume": _quantity(data.get("volume")),
        "lotSize": spec[2],
        "bid": _price(data.get("bid_price")),
        "ask": _price(data.get("ask_price")),
        "iv": _price(greeks.get("iv")),
        "delta": _number(greeks.get("delta")),
    }


@cached(TTLCache(maxsize=32, ttl=12), condition=Condition())
def _snapshot(key, expiry):
    query = urlencode({"instrument_key": key, "expiry_date": expiry}, quote_via=quote)
    data = _read("/v2/option/chain?" + query)
    return data, _now()


def chain(symbol: str, expiry: str | None = None) -> dict:
    day = _now().date()
    key = _key(symbol, day)
    try:
        contracts = _contracts(key, day)
    except _INVALID:
        raise LookupError("Invalid Upstox contracts.") from None
    expiries = sorted(contracts)
    if expiry is None:
        expiry = expiries[0]
    elif expiry not in contracts:
        raise ValueError("Choose a listed option expiry.")
    try:
        data, received = _snapshot(key, expiry)
        rows = {}
        spot = None
        for record in data:
            if record["underlying_key"] != key or record["expiry"] != expiry:
                raise ValueError
            strike = _price(record["strike_price"])
            if not strike or strike in rows:
                raise ValueError
            spot = spot or _price(record.get("underlying_spot_price"))
            ce = _leg(record.get("call_options"), contracts[expiry], strike, "CE")
            pe = _leg(record.get("put_options"), contracts[expiry], strike, "PE")
            if ce or pe:
                rows[strike] = {"strike": strike, "ce": ce, "pe": pe}
        if not rows or received.date() != day:
            raise ValueError
        return {
            "symbol": symbol,
            "asOf": received.date().isoformat(),
            "fetchedAt": int(received.timestamp()),
            "spot": spot,
            "expiry": expiry,
            "expiries": expiries,
            "volumeUnit": "provider units",
            "rows": [rows[strike] for strike in sorted(rows)],
        }
    except _INVALID:
        raise LookupError("Upstox option chain unavailable.") from None


@cached(TTLCache(maxsize=32, ttl=12), condition=Condition())
def _minutes(key, day):
    # A request can straddle a close. Only accept bars already closed at send time.
    now = _now()
    data = _read(f"/v3/historical-candle/intraday/{quote(key, safe='')}/minutes/1")
    bars = {}
    for stamp, op, hi, lo, close, volume, *_ in data["candles"]:
        time = datetime.fromisoformat(stamp)
        if time.tzinfo is None:
            raise ValueError
        time = time.astimezone(_IST)
        if time.date() != day or time + timedelta(minutes=1) > now:
            continue
        if (
            time.second
            or time.microsecond
            or time in bars
            or not all(_price(v) for v in (op, hi, lo, close))
            or lo > min(op, close)
            or hi < max(op, close)
        ):
            raise ValueError
        bars[time] = [op, hi, lo, close, _quantity(volume)]
    if not bars or now.date() != day:
        raise LookupError("No completed Upstox candles for today.")
    return pd.DataFrame.from_dict(
        bars,
        orient="index",
        columns=["Open", "High", "Low", "Close", "Volume"],
        dtype=float,
    ).sort_index()


def minutes(symbol: str) -> pd.DataFrame:
    day = _now().date()
    key = _key(symbol, day)
    try:
        return _minutes(key, day).copy()
    except _INVALID:
        raise LookupError("Upstox intraday candles unavailable.") from None

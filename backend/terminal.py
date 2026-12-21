"""Cached market data for order-block charts and the intraday ranking board."""

from concurrent.futures import ThreadPoolExecutor
from threading import Condition
from time import monotonic

import pandas as pd
import yfinance as yf
from cachetools import TLRUCache, TTLCache, cached
from curl_cffi.requests.exceptions import RequestException
from yfinance.exceptions import YFException, YFRateLimitError

if __package__:
    from . import commodities, liquidity, nse_intraday, order_blocks, selection
    from .nse_universe import NSE_SECTORS
else:
    import commodities
    import liquidity
    import nse_intraday
    import order_blocks
    import selection
    from nse_universe import NSE_SECTORS


_workers = ThreadPoolExecutor(max_workers=6, thread_name_prefix="board")
_cooldown = 0.0
_ERRORS = (
    YFException,
    RequestException,
    OSError,
    ValueError,
    KeyError,
    TypeError,
    IndexError,
    AttributeError,
)


@cached(TTLCache(maxsize=384, ttl=86400), condition=Condition())
def _history(symbol, session):
    # A new trading date gets a new baseline, including yesterday's final bar.
    frame = yf.Ticker(symbol).history(
        period="3mo", interval="1d", auto_adjust=True, timeout=7, raise_errors=True
    )
    if frame.empty:
        raise ValueError("No daily range history")
    return frame


def _expiry(symbol, value, now):
    if value is None:
        # A missing first candle must not hide the next completed minute.
        return now + min(30, 61 - pd.Timestamp.now(tz="UTC").second)
    row, _ = value
    # Recheck more frequently on weekdays so an overnight cache does not
    # hide today's opening bars.
    clock = pd.Timestamp.now(tz=row["timeZone"])
    if row["status"] == "closed" and clock.weekday() >= 5:
        return now + 900
    # A manual refresh late in the minute must not hide the next close.
    if row["interval"] == 1:
        return now + min(45, 61 - clock.second)
    return now + 45


@cached(TLRUCache(maxsize=384, ttu=_expiry), condition=Condition())
def _scan(symbol, vendor):
    global _cooldown
    ticks = symbol in ("XAUUSD", "USOIL")
    try:
        if ticks:
            frame = commodities.minutes(symbol)
            daily = commodities.daily(symbol)
            name = "Gold / USD" if symbol == "XAUUSD" else "WTI crude oil"
            sector, currency, end = "Commodities", "USD", None
        else:
            if monotonic() < _cooldown:
                return None
            if symbol in NSE_SECTORS:
                frame = nse_intraday.public_minutes(symbol)
                info = frame.attrs.get("quoteInfo", {})
            else:
                ticker = yf.Ticker(vendor)
                observed = pd.Timestamp.now(tz="UTC")
                frame = ticker.history(
                    period="1d",
                    interval="1m",
                    auto_adjust=False,
                    timeout=7,
                    raise_errors=True,
                )
                frame.attrs["observedAt"] = observed
                info = ticker.history_metadata
            if frame.empty:
                return None
            end = ((info.get("currentTradingPeriod") or {}).get("regular") or {}).get(
                "end"
            )
            daily = _history(vendor, frame.index[-1].date())
            name = info.get("shortName") or info.get("longName") or symbol
            sector = (
                NSE_SECTORS.get(symbol)
                or liquidity.US_SECTORS.get(symbol)
                or ("Currencies" if vendor.endswith("=X") else "Other")
            )
            currency = info.get("currency") or ""

        now = pd.Timestamp.now(tz="UTC")
        rank = liquidity.strength(frame, daily, now, end, interval=5 if ticks else 1)
        if symbol in NSE_SECTORS:
            last = pd.Timestamp(rank["through"], unit="s", tz=nse_intraday.IST)
            local = now.tz_convert(nse_intraday.IST)
            if nse_intraday.regular_window(local):
                # Yesterday's exchange metadata may still say closed at today's open.
                if (
                    last.date() != local.date()
                    or local.timestamp() - rank["through"] >= 120
                ):
                    rank["status"] = "stale"
            elif last.hour == 15 and last.minute == 30:
                rank["status"] = "closed"
            elif local.weekday() < 5 and local.hour * 60 + local.minute >= 930:
                # A provider can mark the session ended before the final
                # candle arrives. Don't rank an earlier minute as the close.
                rank["status"] = "stale"
        # Chart and rank share exactly the same source. Never fill a missing minute.
        closed = frame.loc[
            frame.index < pd.Timestamp(rank["through"], unit="s", tz="UTC")
        ]
        candles = closed if ticks else liquidity.five_minutes(closed)
        chart = None
        if not candles.empty:
            chart = order_blocks.analyze(candles, now, end, ticks)
            chart.update(
                symbol=symbol,
                currency=currency,
                changeBasis="previousClose",
                changePct=round((chart["price"] / rank["previousClose"] - 1) * 100, 3),
            )
        profile = selection.profile(closed, rank["through"], ticks)
        # A missing minute can leave the chart a full candle behind. Keep it
        # available for inspection, but never rank today's retests on old bars.
        current = (
            chart is not None
            and chart["asOf"] >= profile["path"][0][0]
            and chart["asOf"] + 300 == rank["through"] // 300 * 300
        )
        activity = "ticks" if ticks else "exchange"
        row = {
            **rank,
            "symbol": symbol,
            "name": name,
            "sector": sector,
            "currency": currency,
            "block": chart["block"] if current else None,
            "sweep": chart["sweep"] if current else None,
            "relativeVolume": chart["relativeVolume"] if current else None,
            "flow": {
                **profile,
                "vwap": chart["vwap"] if current else None,
                "targets": chart["targets"] if current else [],
                "volumeKind": activity
                if ticks or profile["profile"] or profile["volume5m"] is not None
                else "unavailable",
            },
        }
        return row, chart
    except YFRateLimitError:
        _cooldown = monotonic() + 120
        return None
    except _ERRORS:
        return None


def scan(symbols, vendor_symbol):
    def lookup(symbol):
        return _scan(symbol, vendor_symbol(symbol))

    results = list(_workers.map(lookup, symbols))
    return {
        "rows": sorted(
            (item[0] for item in results if item), key=lambda row: -row["strength"]
        ),
        "missing": [s for s, item in zip(symbols, results, strict=True) if not item],
        "limited": monotonic() < _cooldown,
    }


def chart(symbol, vendor):
    result = _scan(symbol, vendor)
    return result[1] if result else None


def limited():
    return monotonic() < _cooldown

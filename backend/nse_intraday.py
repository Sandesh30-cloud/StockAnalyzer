"""Single-underlying regular-session observations for the intraday desk.

Quotes use completed one-minute bars. Structure, volume bursts and opening
range crossings require complete five-minute groups. All times are epochs in
seconds, and event times are the closes at which the observation was known.
"""

from datetime import time
from math import isfinite
from threading import Condition

import pandas as pd
import yfinance as yf
from cachetools import TLRUCache, cached

if __package__:
    from . import liquidity, order_blocks
else:
    import liquidity
    import order_blocks

IST = "Asia/Kolkata"
INDICES = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK"}
MINUTE = pd.Timedelta(minutes=1)
MAX_AGE = 90


def polling_window(now):
    # This is a refresh schedule, not an exchange holiday/status calendar.
    local = now.tz_convert(IST)
    return local.weekday() < 5 and time(9, 15) <= local.time() < time(15, 45)


def regular_window(now):
    local = now.tz_convert(IST)
    return local.weekday() < 5 and time(9, 15) <= local.time() < time(15, 30)


def _expiry(key, frame, now):
    # Let the scanner fetch a new close even if a quote poll ran just before it.
    clock = pd.Timestamp.now(tz=IST)
    if frame.attrs["observedAt"].floor("min") != clock.floor("min"):
        return now
    return now + min(14, 60 - clock.second)


@cached(TLRUCache(maxsize=64, ttu=_expiry), condition=Condition())
def public_minutes(symbol: str):
    ticker = yf.Ticker(INDICES.get(symbol, symbol))
    # A request or cache hit can span a minute boundary. Only a new fetch
    # can confirm the final price and volume of the then-forming candle.
    requested_at = pd.Timestamp.now(tz=IST)
    frame = ticker.history(
        period="1d", interval="1m", auto_adjust=False, timeout=7, raise_errors=True
    )
    if frame.empty or frame.index.tz is None:
        raise ValueError("Expected timestamped market data")
    frame = frame.tz_convert(IST).between_time("09:15", "15:30", inclusive="left")
    closed = frame.loc[
        (frame.index.second == 0) & (frame.index + MINUTE <= requested_at)
    ]
    info = ticker.history_metadata
    closed.attrs["observedAt"] = requested_at
    # Yahoo also includes a tradingPeriods DataFrame. Pandas compares attrs
    # during OHLC aggregation, so retain only the metadata we actually use.
    fields = (
        "regularMarketPrice",
        "regularMarketTime",
        "regularMarketVolume",
        "previousClose",
        "chartPreviousClose",
        "currency",
        "shortName",
        "longName",
        "currentTradingPeriod",
    )
    closed.attrs["quoteInfo"] = (
        {key: info[key] for key in fields if key in info}
        if isinstance(info, dict)
        else {}
    )
    return closed


def _positive(value):
    if (
        isinstance(value, (float, int))
        and not isinstance(value, bool)
        and isfinite(value)
        and value > 0
    ):
        return value
    return None


def public_quote(symbol, now=None):
    """A timestamped Yahoo quote, independent of the completed bars used for signals."""
    frame = public_minutes(symbol)
    now = pd.Timestamp.now(tz=IST) if now is None else now
    info = frame.attrs.get("quoteInfo", {})
    last = liquidity._valid(frame)
    current = _positive(info.get("regularMarketPrice"))
    stamp = _positive(info.get("regularMarketTime"))
    reported = int(stamp) if stamp and stamp <= now.timestamp() else None
    through = int((last.index[-1] + MINUTE).timestamp()) if not last.empty else None
    # Don't assign a quote timestamp to a candle close (or vice versa).
    use_quote = current and reported and (through is None or reported >= through)
    if use_quote:
        local = pd.Timestamp(reported, unit="s", tz=IST)
        use_quote = time(9, 15) <= local.time() <= time(15, 30)
    if not use_quote and not through:
        return None
    as_of = reported if use_quote else through
    day = pd.Timestamp(as_of, unit="s", tz=IST).normalize()
    session = last.loc[day:]
    open_price = None
    if not session.empty and session.index[0].time() == time(9, 15):
        open_price = float(session.Open.iloc[0])
    size = None
    if symbol not in INDICES:
        if use_quote:
            size = _positive(info.get("regularMarketVolume"))
        elif "Volume" in frame and open_price:
            weights = frame.Volume[~frame.index.duplicated(keep="last")].reindex(
                session.index
            )
            complete = len(weights) == (through - session.index[0].timestamp()) / 60
            if (
                complete
                and weights.ge(0).all()
                and isfinite(weights.sum())
                and weights.sum() > 0
            ):
                size = int(weights.sum())
    return {
        "source": "yahoo",
        "kind": "quote" if use_quote else "close",
        "price": current if use_quote else float(last.Close.iloc[-1]),
        "open": open_price,
        "previousClose": _positive(info.get("previousClose"))
        or _positive(info.get("chartPreviousClose")),
        "volume": size,
        "asOf": as_of,
    }


def _events(chart, opening, start):
    if not chart:
        return []
    events = []

    def record(epoch, kind, side, value):
        events.append({"time": epoch + 300, "kind": kind, "side": side, "value": value})

    for zone in chart["blocks"]:
        side = zone["direction"]
        price = zone["high" if side == "bullish" else "low"]
        record(zone["confirmedAt"], "block", side, price)
        if zone.get("retestedAt"):
            record(zone["retestedAt"], "retest", side, price)
        if zone["invalidatedAt"]:
            edge = zone["low" if side == "bullish" else "high"]
            record(zone["invalidatedAt"], "invalidated", side, edge)
    bars = chart["bars"]
    for i, bar in enumerate(bars):
        if opening and i and bar["time"] >= start + 900:
            previous = bars[i - 1]["close"]
            if previous <= opening["high"] < bar["close"]:
                record(bar["time"], "break", "bullish", opening["high"])
            if previous >= opening["low"] > bar["close"]:
                record(bar["time"], "break", "bearish", opening["low"])
        if i >= 20 and bar["volume"]:
            prior = [item["volume"] for item in bars[i - 20 : i]]
            if None not in prior and sum(prior) > 0:
                ratio = 20 * bar["volume"] / sum(prior)
                if ratio >= 2:
                    record(bar["time"], "volume", "neutral", round(ratio, 2))
    return sorted(events, key=lambda event: -event["time"])


def snapshot(frame, symbol, now):
    if frame.empty or frame.index.tz is None or now.tz is None:
        raise ValueError("Expected timestamped market data")
    now = now.tz_convert(IST)
    local = frame.tz_convert(IST).between_time("09:15", "15:30", inclusive="left")
    local = local.loc[(local.index.second == 0) & (local.index + MINUTE <= now)]
    prices = liquidity._valid(local)
    if prices.empty:
        raise ValueError("No completed minutes")
    day = prices.index[-1].normalize()
    start = day + pd.Timedelta(hours=9, minutes=15)
    bars = prices.loc[start:].copy()
    if symbol not in INDICES and "Volume" in local:
        volumes = local.Volume[~local.index.duplicated(keep="last")].reindex(bars.index)
        bars["Volume"] = volumes.where(volumes.ge(0) & volumes.lt(float("inf")))
    through = int((bars.index[-1] + MINUTE).timestamp())
    expected = through // 300 * 300
    age = now.timestamp() - through
    status = "review"
    if polling_window(now) and now.time() < time(15, 30):
        status = (
            "recent" if day == now.normalize() and 0 <= age <= MAX_AGE else "delayed"
        )
    full = len(bars) == int((through - start.timestamp()) / 60)
    opening = None
    initial = bars.loc[bars.index < start + 15 * MINUTE]
    if len(initial) == 15:
        opening = {
            "high": float(initial.High.max()),
            "low": float(initial.Low.min()),
            "through": int(start.timestamp()) + 900,
        }

    five = liquidity.five_minutes(bars)
    chart = None
    if not five.empty:
        chart = order_blocks.analyze(five, now)
        chart.update(symbol=symbol, currencySymbol="₹")
        if not full:
            chart["vwap"] = None
    aligned = chart is not None and chart["asOf"] + 300 == expected
    minute_bars = []
    for stamp, row in bars.tail(78).iterrows():
        volume = row.get("Volume")
        minute_bars.append(
            {
                "time": int(stamp.timestamp()),
                "open": float(row.Open),
                "high": float(row.High),
                "low": float(row.Low),
                "close": float(row.Close),
                "volume": int(volume) if pd.notna(volume) else None,
            }
        )
    return {
        "symbol": symbol,
        "through": through,
        "status": status,
        "checkedAt": int(now.timestamp()),
        "poll": polling_window(now),
        "price": float(bars.Close.iloc[-1]),
        "open": float(bars.Open.iloc[0]) if bars.index[0] == start else None,
        "high": float(bars.High.max()),
        "low": float(bars.Low.min()),
        "opening": opening,
        "complete": full,
        "chartCurrent": aligned,
        "minutes": minute_bars,
        "chart": chart,
        "events": _events(chart, opening, int(start.timestamp())),
    }

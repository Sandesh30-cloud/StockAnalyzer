"""Session strength based on the rule at https://order-block.com/disclosures.

We define each prior day's move as the high-low range divided by that day's
open. The current price must still be on the dominant side of the open.
Rankings describe relative movement, not trader identity or trade probability.
"""

import numpy as np
import pandas as pd

US_SECTORS = {
    "AAPL": "Technology",
    "MSFT": "Technology",
    "NVDA": "Technology",
    "GOOGL": "Communication",
    "AMZN": "Consumer discretionary",
    "META": "Communication",
    "TSLA": "Consumer discretionary",
    "JPM": "Financials",
    "V": "Financials",
    "AMD": "Technology",
    "NFLX": "Communication",
    "AVGO": "Technology",
}


def five_minutes(frame: pd.DataFrame) -> pd.DataFrame:
    """Do not turn a gap or a partial minute group into a complete candle."""
    bars = _valid(frame)
    bars = bars.loc[bars.index.second == 0].copy()
    if "Volume" in frame:
        sizes = frame.Volume.loc[~frame.index.duplicated(keep="last")].reindex(
            bars.index
        )
        bars["Volume"] = sizes.where(sizes >= 0)
    groups = bars.resample("5min")
    candles = groups.agg(
        {"Open": "first", "High": "max", "Low": "min", "Close": "last"}
    )
    if "Volume" in bars:
        candles["Volume"] = groups.Volume.sum(min_count=5)
    return candles.loc[groups.size() == 5]


def _valid(frame: pd.DataFrame) -> pd.DataFrame:
    columns = ["Open", "High", "Low", "Close"]
    bars = frame.loc[~frame.index.duplicated(keep="last"), columns].sort_index()
    return bars.loc[
        np.isfinite(bars).all(axis=1)
        & (bars.Low > 0)
        & (bars.Low <= bars.Open)
        & (bars.Low <= bars.Close)
        & (bars.High >= bars.Open)
        & (bars.High >= bars.Close)
    ]


def strength(
    intraday: pd.DataFrame,
    daily: pd.DataFrame,
    now: pd.Timestamp,
    session_end: int | None = None,
    interval: int = 1,
) -> dict:
    """Use closed intraday bars and strictly earlier local trading dates."""
    if intraday.index.tz is None or now.tz is None:
        raise ValueError("Missing time zone")
    frame = _valid(intraday)
    step = pd.Timedelta(minutes=interval)
    # Loading daily history or serving a cached frame can cross a bar boundary.
    cutoff = min(now, intraday.attrs.get("observedAt", now))
    frame = frame.loc[
        (frame.index.minute % interval == 0)
        & (frame.index.second == 0)
        & (frame.index + step <= cutoff)
    ]
    if session_end:
        # Exclude synthetic post-close rows some vendors append to the series.
        frame = frame.loc[frame.index < pd.Timestamp(session_end, unit="s", tz="UTC")]
    if frame.empty:
        raise ValueError("No completed interval")
    last = frame.index[-1]
    day = last.normalize()
    current = frame.loc[day:]
    history = _valid(daily)
    previous = history.loc[
        (history.index.date < day.date())
        & (history.index.date >= (day - pd.DateOffset(days=50)).date())
    ]
    if len(previous) < 10:
        raise ValueError("At least ten historical sessions are needed")
    normal = float(((previous.High - previous.Low) / previous.Open).mean())
    if normal <= 0:
        raise ValueError("Daily range unavailable")

    opening, price = float(current.Open.iloc[0]), float(current.Close.iloc[-1])
    up = float(current.High.max()) / opening - 1
    down = 1 - float(current.Low.min()) / opening
    direction, move = "choppy", 0.0
    if up > 2 * down + 1e-12 and price > opening:
        direction, move = "bullish", up
    elif down > 2 * up + 1e-12 and price < opening:
        direction, move = "bearish", -down

    through = int((last + step).timestamp())
    age = now.timestamp() - through
    ended = (
        session_end
        and session_end <= now.timestamp()
        and 0 <= session_end - through <= step.total_seconds()
    )
    status = (
        "closed"
        if ended or (age > 3600 and now.weekday() >= 5)
        else ("active" if age < 2 * step.total_seconds() else "stale")
    )
    return {
        "through": through,
        "timeZone": str(last.tz),
        "interval": interval,
        "status": status,
        "price": price,
        "changeBasis": "previousClose",
        "changePct": round(100 * (price / float(previous.Close.iloc[-1]) - 1), 3),
        "previousClose": float(previous.Close.iloc[-1]),
        "gapPct": round(100 * (opening / float(previous.Close.iloc[-1]) - 1), 3),
        "direction": direction,
        "strength": round(abs(move) / normal, 4),
        "excursionPct": round(move * 100, 4),
        "rangePct": round(100 * normal, 4),
        "sessions": len(previous),
    }

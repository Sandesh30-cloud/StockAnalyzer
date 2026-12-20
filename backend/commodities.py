"""UTC broker quotes for spot gold and US crude from https://biquote.io/docs/."""

import json
from threading import Condition
from urllib.request import urlopen

import numpy as np
import pandas as pd
from cachetools import TTLCache, cached


def _bars(symbol: str, interval: str) -> pd.DataFrame:
    if symbol not in {"XAUUSD", "USOIL"}:
        raise ValueError("Unsupported commodity")
    url = f"https://biquote.io/api/{symbol}/ohlc?interval={interval}&limit=1000"
    try:
        with urlopen(url, timeout=8) as response:
            data = json.load(response)
        if data["symbol"] != symbol or data["interval"] != interval:
            raise ValueError("Unexpected instrument or interval")
        bars = pd.DataFrame(data["bars"])
        if interval == "1d":
            bars = bars.loc[bars["isOpen"].eq(False)]
        times = pd.to_datetime(bars["openTime"], utc=True)
        frame = bars[["open", "high", "low", "close"]].astype(float)
        frame.columns = ["Open", "High", "Low", "Close"]
        frame.index = pd.DatetimeIndex(times, name="Date")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ValueError(f"Cannot load {symbol} prices from Biquote") from exc

    if frame.empty or frame.index.hasnans or not np.isfinite(frame.values).all():
        raise ValueError(f"Invalid {symbol} price series")
    # Broker tick counts do not represent traded volume.
    frame["Volume"] = 0
    if "tickVolume" in bars:
        frame["Ticks"] = pd.to_numeric(bars["tickVolume"], errors="coerce").to_numpy()
    return frame[~frame.index.duplicated()].sort_index()


@cached(TTLCache(maxsize=4, ttl=3600), condition=Condition())
def _daily(symbol: str, today: pd.Timestamp) -> pd.DataFrame:
    frame = _bars(symbol, "1d")
    closed = frame.loc[frame.index < today]
    if closed.empty:
        raise ValueError(f"No completed {symbol} sessions")
    return closed


def daily(symbol: str) -> pd.DataFrame:
    """Return all completed daily bars available from the provider."""
    return _daily(symbol, pd.Timestamp.now(tz="UTC").normalize()).copy()


@cached(TTLCache(maxsize=2, ttl=15), condition=Condition())
def _intraday(symbol: str) -> pd.DataFrame:
    observed_at = pd.Timestamp.now(tz="UTC")
    frame = _bars(symbol, "5m")
    frame.attrs["observedAt"] = observed_at
    return frame


def minutes(symbol: str, *, full_history: bool = False) -> pd.DataFrame:
    """Keep earlier sessions for the model and show only the latest UTC day on charts."""
    frame = _intraday(symbol)
    if full_history:
        return frame.copy()
    start = frame.index[-1].normalize()
    previous = frame.loc[frame.index < start, "Close"]
    latest = frame.loc[frame.index >= start].copy()
    if not previous.empty:
        latest.attrs["previousClose"] = float(previous.iloc[-1])
    return latest

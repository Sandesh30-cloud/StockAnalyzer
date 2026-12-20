"""Completed-bar comparisons and price levels. Never substitute tick counts for shares."""

import numpy as np
import pandas as pd


def _bars(frame: pd.DataFrame, now: pd.Timestamp) -> pd.DataFrame:
    bars = frame[~frame.index.duplicated(keep="last")].sort_index()
    if bars.index.tz is None:
        raise ValueError("Exchange timezone missing")
    bars = bars.loc[
        (bars.index <= now) & (bars.index.minute % 5 == 0) & (bars.index.second == 0)
    ]
    bars = bars.replace([np.inf, -np.inf], np.nan).dropna(
        subset=["Open", "Close", "High", "Low"]
    )
    if bars.empty:
        raise ValueError("No recent price bars")
    return bars


def _status(last: pd.Timestamp, now: pd.Timestamp, end: int | None) -> str:
    age = (now - last).total_seconds()
    if (
        end
        and last.timestamp() <= end <= now.timestamp()
        and end - last.timestamp() <= 600
    ) or (now.weekday() >= 5 and age > 3600):
        return "closed"
    return "active" if age < 600 else "stale"


def intraday_model(bars: pd.DataFrame, field: str, active: bool) -> dict | None:
    """Estimate the next five-minute close change from completed bars only."""
    if field not in bars or len(bars) < 105:
        return None
    close = bars.Close
    # Exclude gaps and overnight jumps from features and targets.
    contiguous = bars.index.to_series().diff().eq(pd.Timedelta(minutes=5))
    size = bars[field]
    relative = size / size.shift().rolling(20).mean().replace(0, np.nan)
    low = bars.Low.shift().rolling(20).min()
    high = bars.High.shift().rolling(20).max()
    level = (close - low) / (high - low).replace(0, np.nan)
    x = pd.concat(
        [
            close.pct_change(),
            close.pct_change(3),
            level,
            relative,
            (relative - 1) * np.sign(close.diff()),
        ],
        axis=1,
    )
    usable = contiguous.rolling(20).sum().eq(20) & close.gt(0)
    x = x.where(usable, np.nan).replace([np.inf, -np.inf], np.nan)
    y = close.pct_change().where(contiguous).shift(-1)
    training = x.notna().all(axis=1) & np.isfinite(y)
    features, targets = x.loc[training].to_numpy(), y.loc[training].to_numpy()
    if len(targets) < 84:
        return None

    def predict(n, row):
        past, observed = features[:n], targets[:n]
        mean, scale = past.mean(axis=0), past.std(axis=0)
        scale[scale < 1e-10] = 1
        z = np.clip((past - mean) / scale, -3, 3)
        weights = np.linalg.solve(
            z.T @ z + n * np.eye(5), z.T @ (observed - observed.mean())
        )
        return float(np.clip((row - mean) / scale, -3, 3) @ weights)

    first = max(60, len(targets) - 60)
    predicted = np.array([predict(i, features[i]) for i in range(first, len(targets))])
    actual = targets[first:]
    last = x.iloc[-1].to_numpy()
    estimate = (
        predict(len(targets), last) if active and np.isfinite(last).all() else None
    )
    return {
        "changePct": round(100 * estimate, 4) if estimate is not None else None,
        "samples": len(actual),
        "maePct": round(100 * float(np.mean(np.abs(predicted - actual))), 4),
        "zeroMaePct": round(100 * float(np.mean(np.abs(actual))), 4),
        "through": int(bars.index[-1].timestamp()) + 300,
    }


def pulse(frame, daily, now, session_end=None, ticks=False) -> dict:
    observed = min(now, frame.attrs.get("observedAt", now))
    bars = _bars(frame, observed)
    # The live bar may be displayed while forming. If it ended since retrieval,
    # wait for a new observation before using it as a completed training target.
    ends = bars.index + pd.Timedelta(minutes=5)
    bars = bars.loc[(ends <= observed) | (ends > now)]
    if bars.empty:
        raise ValueError("No completed bar in the last snapshot")
    last = bars.index[-1]
    day = last.normalize()
    session = bars.loc[day:]
    forming = last + pd.Timedelta(minutes=5) > now
    field = "Ticks" if ticks else "Volume"
    weights = session.get(field, pd.Series(np.nan, index=session.index))
    valid = weights.notna().all() and weights.ge(0).all() and weights.sum() > 0
    kind = ("ticks" if ticks else "exchange") if valid else "unavailable"
    typical = session[["High", "Low", "Close"]].mean(axis=1)
    vwap = float(np.average(typical, weights=weights)) if valid else None
    finished = weights.iloc[:-1] if forming else weights
    previous = finished.iloc[-21:-1]
    ratio = None
    if valid and len(previous) == 20 and previous.mean() > 0:
        ratio = round(float(finished.iloc[-1] / previous.mean()), 3)

    status = _status(last, now, session_end)
    complete = bars.iloc[:-1] if forming else bars
    # A prediction is only current while its target bar is in progress.
    current = (
        status == "active"
        and forming
        and len(complete) > 0
        and last - complete.index[-1] == pd.Timedelta(minutes=5)
    )
    # Use strictly earlier dates even if the daily feed includes today's live candle.
    levels = {"support": None, "resistance": None, "pivot": None}
    if not daily.empty:
        prior = daily.loc[daily.index.date < day.date(), ["High", "Low", "Close"]].tail(
            20
        )
        if len(prior) and np.isfinite(prior.iloc[-1]).all():
            levels["pivot"] = float(prior.iloc[-1].mean())
        if len(prior) == 20 and np.isfinite(prior).all().all():
            levels["support"] = float(prior["Low"].min())
            levels["resistance"] = float(prior["High"].max())
    return {
        "asOf": int(last.timestamp()),
        "timeZone": str(last.tz),
        "status": status,
        "model": intraday_model(complete, field, current) if valid else None,
        "forming": forming,
        "price": float(session["Close"].iloc[-1]),
        "vwap": vwap,
        **levels,
        "volumeKind": kind,
        "sessionVolume": int(weights.sum()) if valid else None,
        "lastVolume": int(finished.iloc[-1]) if valid and len(finished) else None,
        "relativeVolume": ratio,
        "bars": [
            {
                "time": int(index.timestamp()),
                "volume": int(row[field]) if valid else None,
                "open": float(row["Open"]),
                "close": float(row["Close"]),
            }
            for index, row in session.tail(24).iterrows()
        ],
    }


def growth(frame, now, session_end=None) -> dict:
    observed = min(now, frame.attrs.get("observedAt", now))
    bars = _bars(frame, observed)
    day = bars.index[-1].normalize()
    bars = bars.loc[bars.index + pd.Timedelta(minutes=5) <= observed]
    current = bars.loc[day:]
    if current.empty:
        raise ValueError("First interval still forming")
    last = current.index[-1]
    clock = current.index.strftime("%H:%M")
    if current.Volume.isna().any() or current.Volume.lt(0).any():
        raise ValueError("Invalid volume")
    total = int(current.Volume.sum())
    # Match actual clock slots. An early close must not inflate a later session's ratio.
    history = []
    earlier = bars.loc[bars.index < day]
    for _, group in earlier.groupby(earlier.index.normalize()):
        sizes = group.Volume.set_axis(group.index.strftime("%H:%M"))
        if not sizes.index.is_unique:
            continue
        matched = sizes.reindex(clock)
        if matched.notna().all() and matched.ge(0).all() and matched.sum() > 0:
            history.append(int(matched.sum()))
    history = history[-4:]
    if len(history) < 2:
        raise ValueError("Too few sessions with comparable volume")
    average = float(np.mean(history))
    price = float(current.Close.iloc[-1])
    prior = float(earlier.Close.iloc[-1])
    return {
        "asOf": int(last.timestamp()),
        "timeZone": str(last.tz),
        "status": _status(last, now, session_end),
        "price": price,
        "changePct": round((price / prior - 1) * 100, 3) if prior else None,
        "volume": total,
        "average": average,
        "ratio": round(total / average, 3),
        "growthPct": round((total / average - 1) * 100, 2),
        "history": history + [total],
    }

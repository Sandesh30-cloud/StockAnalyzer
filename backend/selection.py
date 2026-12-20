"""Exchange-local session path and approximate volume profile."""

import numpy as np
import pandas as pd

if __package__:
    from .liquidity import _valid
else:
    from liquidity import _valid

BINS = 18


def _recent(bars, last, step, weights):
    """Compare the trailing five minutes with four prior disjoint windows."""
    result = {"move5mPct": None, "volume5m": None, "volumeRatio5m": None}
    count = pd.Timedelta(minutes=5) // step
    expected = pd.date_range(end=last, periods=5 * count, freq=step)

    # The starting close is one bar earlier than the first activity sample.
    if bars.index[-count - 1 :].equals(expected[-count - 1 :]):
        move = 100 * (
            float(bars.Close.iloc[-1]) / float(bars.Close.iloc[-count - 1]) - 1
        )
        if np.isfinite(move):
            result["move5mPct"] = round(move, 4)

    # An all-zero feed, common with FX, provides no usable activity signal.
    if weights is None or not (np.isfinite(weights) & (weights > 0)).any():
        return result
    if not bars.index[-count:].equals(expected[-count:]):
        return result
    current = weights[-count:]
    total = float(current.sum())
    if not np.isfinite(total) or (current < 0).any():
        return result
    result["volume5m"] = total
    if not bars.index[-5 * count :].equals(expected):
        return result
    prior = weights[-5 * count : -count]
    baseline = float(prior.sum()) / 4
    if np.isfinite(baseline) and baseline > 0 and (prior >= 0).all():
        ratio = total / baseline
        if np.isfinite(ratio):
            result["volumeRatio5m"] = round(ratio, 3)
    return result


def profile(frame: pd.DataFrame, through: int, ticks: bool = False) -> dict:
    """Build a session path and attribute each candle's activity to its HLC3.

    The point of control is the midpoint of the busiest bin. The profile is
    unavailable when any weight is missing, invalid, or the total is zero.
    """
    if frame.index.tz is None:
        raise ValueError("Exchange timezone missing")
    minutes = 5 if ticks else 1
    step = pd.Timedelta(minutes=minutes)
    # A candle closing at midnight belongs to the preceding trading date.
    last = pd.Timestamp(through, unit="s", tz=frame.index.tz) - step
    index = frame.index
    session = frame.loc[
        (index >= last.normalize())
        & (index <= last)
        & (index.second == 0)
        & (index.minute % minutes == 0)
    ]
    bars = _valid(session)
    if bars.empty:
        raise ValueError("No completed session bars")

    opening = float(bars.Open.iloc[0])
    low, high = float(bars.Low.min()), float(bars.High.max())
    path = [[int(bars.index[0].timestamp()), 0.0]]
    # Include the final partial five-minute group at its actual closing time.
    ends = bars.index + step
    sampled = (ends.minute % 5 == 0) | (ends == ends[-1])
    changes = 100 * (bars.Close[sampled].to_numpy(dtype=float) / opening - 1)
    if not np.isfinite(changes).all():
        raise ValueError("Invalid session price change")
    for time, change in zip(ends[sampled], changes, strict=True):
        path.append([int(time.timestamp()), round(float(change), 4)])

    result = {
        "path": path,
        "fromOpenPct": path[-1][1],
        "profileLow": low,
        "profileHigh": high,
        "profile": None,
        "poc": None,
    }
    field = "Ticks" if ticks else "Volume"
    weights = None
    if field in session:
        sizes = (
            session[field]
            .loc[~session.index.duplicated(keep="last")]
            .reindex(bars.index)
        )
        weights = pd.to_numeric(sizes, errors="coerce").to_numpy(dtype=float)
    result.update(_recent(bars, last, step, weights))
    if weights is None:
        return result
    if not np.isfinite(weights).all() or (weights < 0).any() or not (weights > 0).any():
        return result

    if high == low:
        # All trading took place at one price. Do not create a fictitious spread.
        bins = np.zeros(BINS)
        bins[BINS // 2] = weights.sum()
    else:
        typical = (bars.High + bars.Low + bars.Close) / 3
        bins, _ = np.histogram(typical, bins=BINS, range=(low, high), weights=weights)
    if np.isfinite(bins).all() and bins.max() > 0:
        result["profile"] = bins.tolist()
        result["poc"] = low + (int(bins.argmax()) + 0.5) / BINS * (high - low)
    return result

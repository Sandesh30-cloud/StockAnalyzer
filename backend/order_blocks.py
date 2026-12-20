"""Intraday structure inferred from completed, exchange-local five-minute candles.

Levels span the previous 6–20 contiguous candles. A wick beyond one extreme
that closes back inside marks a potential sweep. A close through an extreme
with a body at least 0.8 times the prior average true range confirms the last
opposing candle among the previous six as a candidate zone. Its full range
remains active until a close through its far edge. Only post-confirmation
touches count as retests. Neither pattern identifies actual orders or traders.

Times refer to candle starts. The score describes the latest setup on a
0–100 scale. It is a deterministic ranking, not an estimated probability.
"""

from itertools import pairwise

import numpy as np
import pandas as pd

if __package__:
    from . import volume
else:
    import volume

INTERVAL = pd.Timedelta(minutes=5)
LOOKBACK = 20
VISIBLE = 78
MOMENTUM = 12


def _structure(bars: list[dict], ranges: list[float]) -> tuple:
    support = resistance = sweep = None
    blocks = []
    origins = set()
    for i in range(6, len(bars)):
        bar = bars[i]
        prior = bars[max(0, i - LOOKBACK) : i]
        support = min(b["low"] for b in prior)
        resistance = max(b["high"] for b in prior)
        for zone in blocks:
            if zone["invalidatedAt"] is not None:
                continue
            through = (
                bar["close"] < zone["low"]
                if zone["direction"] == "bullish"
                else bar["close"] > zone["high"]
            )
            if through:
                zone["invalidatedAt"] = bar["time"]
            elif bar["low"] <= zone["high"] and bar["high"] >= zone["low"]:
                zone["retested"] = True
                zone.setdefault("retestedAt", bar["time"])

        # An opening gap beyond a level is ambiguous. Ignore it for both events.
        if not support <= bar["open"] <= resistance:
            continue
        high, low = bar["high"] > resistance, bar["low"] < support
        if (
            i >= len(bars) - MOMENTUM
            and high != low
            and support < bar["close"] < resistance
        ):
            sweep = {
                "side": "high" if high else "low",
                "level": resistance if high else support,
                "time": bar["time"],
            }

        atr = sum(ranges[i - len(prior) : i]) / len(prior)
        if (
            support <= bar["close"] <= resistance
            or abs(bar["close"] - bar["open"]) < 0.8 * atr
        ):
            continue
        bullish = bar["close"] > resistance
        for j in range(i - 1, max(i - 6, len(bars) - VISIBLE) - 1, -1):
            origin = bars[j]
            counter = origin["open"] - origin["close"]
            if (bullish and counter > 0) or (not bullish and counter < 0):
                # Successive breakouts can share the same opposing candle.
                # Preserve the earliest confirmation and any subsequent touches.
                if j not in origins:
                    origins.add(j)
                    blocks.append(
                        {
                            "direction": "bullish" if bullish else "bearish",
                            "low": origin["low"],
                            "high": origin["high"],
                            "time": origin["time"],
                            "confirmedAt": bar["time"],
                            "retested": False,
                            "invalidatedAt": None,
                        }
                    )
                break
    active = next((b for b in reversed(blocks) if b["invalidatedAt"] is None), None)
    block = (
        {k: v for k, v in active.items() if k != "invalidatedAt"} if active else None
    )
    return support, resistance, sweep, block, blocks


def _targets(bars: list[dict], block: dict | None) -> list[dict]:
    """Nearest confirmed, untouched swings beyond the close and active zone."""
    if not block or len(bars) < 5:
        return []
    # Negate lows so a bearish downward move uses the same comparisons.
    edge, sign = ("high", 1) if block["direction"] == "bullish" else ("low", -1)
    values = [sign * bar[edge] for bar in bars]
    beyond = max(sign * block[edge], sign * bars[-1]["close"], *values[-2:])
    targets = []
    # Two bars on each side must confirm the pivot. Any later wick reaching
    # it consumes it. Scanning backward visits qualifying levels nearest first.
    for i in range(len(bars) - 3, 1, -1):
        if values[i] > max(beyond, values[i - 1], values[i - 2]):
            targets.append({"level": bars[i][edge], "time": bars[i]["time"]})
            if len(targets) == 2:
                break
        beyond = max(beyond, values[i])
    return targets


def _setup(bars, ranges, first_open, activity, block):
    """Score displacement, path efficiency, session alignment, activity and zone."""
    window = bars[-MOMENTUM:]
    if len(window) < 3:
        return "choppy", 0, ["Waiting for three consecutive five-minute candles."]
    start = window[0]["open"]
    closes = [start] + [b["close"] for b in window]
    move = closes[-1] - start
    path = sum(abs(b - a) for a, b in pairwise(closes))
    efficiency = abs(move) / path if path else 0.0
    typical = ranges[-LOOKBACK:]
    atr = sum(typical) / len(typical)
    if atr <= 0 or abs(move) < atr:
        return "choppy", 0, ["Net movement is smaller than one average candle range."]
    if efficiency < 0.25:
        return "choppy", 0, ["Less than 25% of the recent price path was directional."]
    direction = "bullish" if move > 0 else "bearish"
    aligned = (closes[-1] - first_open) * (1 if move > 0 else -1)
    confirmed = block is not None and block["direction"] == direction
    score = (
        30 * min(abs(move) / (4 * atr), 1)
        + 25 * efficiency
        + 20 * min(max(aligned, 0) / (6 * atr), 1)
        + 15 * min((activity or 0) / 2, 1)
        + 10 * confirmed
    )
    reasons = [
        f"{move / atr:+.1f} average ranges over {len(window)} bars.",
        f"{efficiency:.0%} directional efficiency.",
    ]
    if confirmed:
        reasons.append(f"Active {direction} zone supports the move.")
    return direction, round(score), reasons


def analyze(frame, now, session_end=None, ticks=False) -> dict:
    """Analyze one symbol. Reset structural history after a gap or session change."""
    now = pd.Timestamp(now)
    if now.tzinfo is None:
        raise ValueError("Current time must include a timezone")
    observed = min(now, frame.attrs.get("observedAt", now))
    complete = volume._bars(frame, observed - INTERVAL)
    last = complete.index[-1]
    day = last.normalize()
    session = complete.loc[day:]
    previous = complete.loc[complete.index < day]
    first_open = float(session.Open.iloc[0])
    base = float(previous.Close.iloc[-1]) if len(previous) else first_open
    # Session VWAP uses all completed candles, including those off the chart.
    # A missing weight makes the session average unavailable.
    field = "Ticks" if ticks else "Volume"
    sizes = (
        pd.to_numeric(session[field], errors="coerce").to_numpy(dtype=float, copy=True)
        if field in session
        else np.full(len(session), np.nan)
    )
    sizes[~np.isfinite(sizes) | (sizes < 0)] = np.nan
    vwap = None
    if np.isfinite(sizes).all() and sizes.sum() > 0:
        typical = (session.High + session.Low + session.Close) / 3
        vwap = float(np.average(typical, weights=sizes))

    # Keep enough history to establish levels at the left edge of the chart.
    session = session.tail(VISIBLE + LOOKBACK)
    gaps = np.flatnonzero(session.index[1:] - session.index[:-1] != INTERVAL)
    if len(gaps):
        session = session.iloc[gaps[-1] + 1 :]
    prices = session[["Open", "High", "Low", "Close"]].to_numpy(dtype=float)
    if first_open <= 0 or base <= 0 or (prices <= 0).any():
        raise ValueError("Expected positive market prices")

    sizes = sizes[-len(session) :]
    kind = "unavailable"
    ratio = None
    if (sizes[-VISIBLE:] > 0).any():
        kind = "ticks" if ticks else "exchange"
        recent = sizes[-LOOKBACK - 1 :]
        if len(recent) == LOOKBACK + 1 and np.isfinite(recent).all():
            normal = recent[:-1].mean()
            if normal > 0:
                ratio = round(float(recent[-1] / normal), 3)

    bars, ranges = [], []
    for stamp, (op, hi, lo, cl), size in zip(
        session.index, prices.tolist(), sizes, strict=True
    ):
        if lo > min(op, cl) or hi < max(op, cl):
            raise ValueError("Inconsistent candle range")
        prior = bars[-1]["close"] if bars else op
        ranges.append(max(hi, prior) - min(lo, prior))
        bars.append(
            {
                "time": int(stamp.timestamp()),
                "open": op,
                "high": hi,
                "low": lo,
                "close": cl,
                "volume": int(size)
                if kind != "unavailable" and np.isfinite(size)
                else None,
            }
        )

    support, resistance, sweep, block, blocks = _structure(bars, ranges)
    direction, score, reasons = _setup(bars, ranges, first_open, ratio, block)
    price = bars[-1]["close"]
    return {
        "asOf": bars[-1]["time"],
        "timeZone": str(last.tz),
        "status": volume._status(last, now.tz_convert(last.tz), session_end),
        "price": price,
        "changePct": round((price / base - 1) * 100, 3),
        "changeBasis": "previousClose" if len(previous) else "sessionOpen",
        "direction": direction,
        "score": score,
        "relativeVolume": ratio,
        "volumeKind": kind,
        "vwap": vwap,
        "targets": _targets(bars[-VISIBLE:], block),
        "support": support,
        "resistance": resistance,
        "sweep": sweep,
        "block": block,
        "blocks": blocks,
        "bars": bars[-VISIBLE:],
        "reasons": reasons,
    }

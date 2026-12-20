"""Fixed rule comparison on direct, completed commodity OHLC bars."""

import numpy as np
import pandas as pd

if __package__:
    from .forecast import five_session_signals
else:
    from forecast import five_session_signals


def _pct(x: float) -> float:
    return round(float(x) * 100, 4)


def simulate(
    prices: pd.Series, positions: np.ndarray, cost_bps: float, carry_bps: float
) -> tuple[dict, np.ndarray]:
    """Each position applies from open i to open i+1. Keep units fixed until exit."""
    p = prices.to_numpy(dtype=float)
    side = np.asarray(positions)
    if len(p) < 2 or side.shape != (len(p) - 1,) or not np.isin(side, [-1, 0, 1]).all():
        raise ValueError("Provide one long, short or cash position per price interval.")
    if (
        not np.isfinite(p).all()
        or (p <= 0).any()
        or not prices.index.is_monotonic_increasing
        or prices.index.has_duplicates
    ):
        raise ValueError("Expected positive prices in chronological order.")
    if not 0 <= cost_bps <= 200 or not 0 <= carry_bps <= 5000:
        raise ValueError(
            "Costs must be 0–200 bps per side and financing 0–5000 bps annually."
        )

    # A reversal liquidates the old units before sizing a new trade at that open.
    entries = np.flatnonzero((side != 0) & (side != np.r_[0, side[:-1]]))
    exits = 1 + np.flatnonzero((side != 0) & (side != np.r_[side[1:], 0]))
    days = (prices.index - prices.index[0]).total_seconds().to_numpy() / 86400
    fee = cost_bps / 10000
    carry = carry_bps / 10000 / 365
    wealth = np.ones(len(p))
    equity = 1.0
    gross_equity = 1.0
    min_before_fees = 1.0
    outcomes = []
    exposed = 0
    for i, j in zip(entries, exits, strict=True):
        relative = p[i : j + 1] / p[i]
        # Trading fees use actual entry and exit notionals. Financing uses
        # initial notional and elapsed calendar time, including weekends.
        gross = 1 + side[i] * (relative - 1)
        gross_equity *= 0 if np.any(gross <= 0) else gross[-1]
        before_fees = gross - carry * (days[i : j + 1] - days[i])
        # Every fee scenario pays its entry fee immediately and must survive
        # every open. Cheaper scenarios may outlast the base simulation.
        min_before_fees = min(min_before_fees, before_fees.min())
        if equity <= 0:
            continue
        marks = before_fees - fee
        marks[-1] -= fee * relative[-1]
        depleted = np.flatnonzero(marks <= 0)
        if depleted.size:
            marks[depleted[0] :] = 0
        exposed += int(depleted[0]) if depleted.size else j - i
        wealth[i : j + 1] = equity * marks
        equity *= marks[-1]
        wealth[j + 1 :] = equity
        outcomes.append(marks[-1] - 1)

    ratios = p[exits] / p[entries]
    gross_exits = 1 + side[entries] * (ratios - 1)
    duration = days[exits] - days[entries]

    def terminal(bps: float) -> float:
        if min_before_fees <= bps / 10000:
            return 0.0
        factors = gross_exits - carry * duration - (bps / 10000) * (1 + ratios)
        return float(np.prod(np.maximum(factors, 0)))

    # Sensitivity holds decisions fixed. Re-optimizing them at every cost
    # would conflate changes in execution price with changes in signals.
    break_even = None
    if outcomes:
        if terminal(0) <= 1:
            break_even = 0.0
        elif terminal(10_000) <= 1:
            low, high = 0.0, 10_000.0
            for _ in range(25):
                mid = (low + high) / 2
                if terminal(mid) > 1:
                    low = mid
                else:
                    high = mid
            break_even = round(low, 3)
    peaks = np.maximum.accumulate(np.r_[1.0, wealth])[1:]
    return {
        "grossReturnPct": _pct(gross_equity - 1),
        "netReturnPct": _pct(equity - 1),
        "doubleCostReturnPct": _pct(terminal(2 * cost_bps) - 1),
        "drawdownPct": _pct((wealth / peaks - 1).min()),
        "trades": len(outcomes),
        "winRatePct": _pct(np.mean(np.asarray(outcomes) > 0)) if outcomes else None,
        "exposurePct": _pct(exposed / len(side)),
        "breakEvenBps": break_even,
    }, np.round((wealth - 1) * 100, 4)


def _rules(bars: pd.DataFrame) -> dict[str, tuple[str, str, pd.Series]]:
    # All series are indexed by decision close. Execution is explicitly lagged below.
    close = bars["Close"]
    ma20 = close.rolling(20).mean()
    ma50 = close.rolling(50).mean()
    trend = np.sign(ma20 - ma50)
    upper = bars["High"].rolling(20).max().shift()
    lower = bars["Low"].rolling(20).min().shift()
    breakout = pd.Series(
        np.select([close > upper, close < lower], [1, -1], default=np.nan),
        index=close.index,
    ).ffill()
    z = (close - ma20) / close.rolling(20).std().replace(0, np.nan)
    change = close.diff()
    gain = change.clip(lower=0).rolling(14).mean()
    loss = -change.clip(upper=0).rolling(14).mean()
    rsi = (100 * gain / (gain + loss).replace(0, np.nan)).fillna(50)

    def reversion(signal: pd.Series, threshold: float) -> pd.Series:
        state = 0
        result = []
        for value in signal:
            if value <= -threshold:
                state = 1
            elif value >= threshold:
                state = -1
            elif state * value >= 0:
                state = 0
            result.append(state)
        return pd.Series(result, index=close.index)

    return {
        "hold": (
            "Buy & hold",
            "Buy at the first open and sell at the last.",
            pd.Series(1, index=close.index),
        ),
        "trend": (
            "Trend or cash",
            "Long when the 20-day average exceeds the 50-day average. Otherwise cash.",
            trend.clip(lower=0),
        ),
        "cross": (
            "Moving averages",
            "Long above the 20/50 crossover, short below it.",
            trend,
        ),
        "momentum": (
            "20-day momentum",
            "Long after a positive 20-day return and short after a negative one.",
            np.sign(close.diff(20)),
        ),
        "channel": (
            "Channel breakout",
            "Long on a close above the prior 20 highs. Reverse below the prior 20 lows.",
            breakout,
        ),
        "revert": (
            "Mean reversion",
            "Buy 1.5 standard deviations below the 20-day mean or short above it. Exit at the mean.",
            reversion(z, 1.5),
        ),
        "rsi": (
            "RSI reversal",
            "Buy at RSI(14) of 30 or below, short at 70 or above and exit at 50.",
            reversion(rsi - 50, 20),
        ),
    }


def build_comparison(
    hist: pd.DataFrame, cost_bps: float = 10, carry_bps: float = 0
) -> dict:
    fields = ["Open", "High", "Low", "Close"]
    if not set(fields).issubset(hist):
        raise ValueError("Open, high, low and close are required.")
    bars = hist.sort_index()
    if (
        len(bars) < 414
        or bars.index.has_duplicates
        or not np.isfinite(bars[fields]).all().all()
        or (bars[fields] <= 0).any().any()
    ):
        raise ValueError(
            "At least 414 complete, unique daily bars with valid prices are required."
        )

    # Warm up the indicators and forecast. Reserve the last half of the
    # remaining opens for testing, starting after the validation exit.
    first = 252
    split = first + (len(bars) - first) // 2
    windows = {"validation": (first, split - 1), "test": (split, len(bars) - 1)}
    rules = _rules(bars)
    rows = {
        key: {"id": key, "name": name, "rule": rule}
        for key, (name, rule, _) in rules.items()
    }
    rows["forecast"] = {
        "id": "forecast",
        "name": "5-day forecast",
        "rule": "Every five sessions go long or short if the forecast magnitude exceeds two trading fees. Otherwise hold cash.",
    }
    answer = {"strategies": list(rows.values())}
    dates = bars.index.strftime("%Y-%m-%d")
    for phase, (start, stop) in windows.items():
        prices = bars["Open"].iloc[start : stop + 1]
        answer[phase] = {
            "start": dates[start],
            "end": dates[stop],
            "sessions": stop - start,
        }
        # A decision based on close t cannot take effect before open t+1.
        positions = {
            key: signal.iloc[start - 1 : stop - 1].fillna(0).to_numpy()
            for key, (_, _, signal) in rules.items()
        }
        positions["forecast"] = five_session_signals(bars, start, stop, cost_bps)
        curves = {}
        for key, sides in positions.items():
            rows[key][phase], curves[key] = simulate(prices, sides, cost_bps, carry_bps)
        if phase == "validation":
            answer["selectedId"] = max(
                rows, key=lambda key: rows[key][phase]["netReturnPct"]
            )
        else:
            answer["curve"] = [
                {
                    "date": date,
                    "returns": {k: float(values[i]) for k, values in curves.items()},
                }
                for i, date in enumerate(dates[start : stop + 1])
            ]
    return answer

"""Close-of-session forecasts and an expanding-window, open-to-open simulation."""

import numpy as np
import pandas as pd

LOOKBACK = 120
MIN_TRAIN = 504
MIN_TEST = 24


def _features(bars: pd.DataFrame) -> np.ndarray:
    close = bars["Close"]
    signals = [close.pct_change(days) for days in (5, 20, 60, LOOKBACK)]
    signals.append(close / close.rolling(50).mean() - 1)
    signals.append(close.pct_change().rolling(20).std())
    # Position inside or beyond the prior range. A missing activity feed gives
    # a neutral feature, never a made-up volume or a zero-volume sell signal.
    support = bars.get("Low", close).shift().rolling(20).min()
    resistance = bars.get("High", close).shift().rolling(20).max()
    width = (resistance - support).replace(0, np.nan)
    location = ((close - support) / width - 0.5).clip(-2, 2).fillna(0)
    signals.extend([location, (location.abs() - 0.5).clip(lower=0) * np.sign(location)])
    size = bars.get("Ticks", bars.get("Volume"))
    if size is not None:
        size = size.where(size >= 0)
        normal = size.shift().rolling(20).mean().replace(0, np.nan)
        surprise = (size / normal - 1).clip(-1, 4).fillna(0)
        signals.extend([surprise, surprise * np.sign(close.diff().fillna(0))])
    return np.column_stack(signals)[LOOKBACK:]


def _predict(
    x: np.ndarray, y: np.ndarray, t: int, horizon: int
) -> tuple[float, float, float]:
    # Label i covers open i+1 to open i+horizon+1. At close t, the last
    # observable label is i=t-horizon-1, so the slice ends before t-horizon.
    stop = t - horizon
    train, targets = x[:stop], y[:stop]
    center = train.mean(axis=0)
    scale = train.std(axis=0)
    scale[scale < 1e-10] = 1
    z = (train - center) / scale
    baseline = targets.mean()
    # Penalize coefficients on standardized features, leaving the mean unpenalized.
    # Keep the penalty fixed relative to sample size across all validation dates.
    penalty = 0.35 * stop * np.eye(z.shape[1])
    # Score the original six-feature model on the very same dates.
    previous = z[:, :6]
    weights = np.linalg.solve(
        previous.T @ previous + penalty[:6, :6], previous.T @ (targets - baseline)
    )
    row = (x[t] - center) / scale
    original = baseline + row[:6] @ weights

    # Limit individual shocks using only the training fold. Overlapping targets
    # supply far fewer independent observations than there are daily rows.
    median = np.median(targets)
    mad = np.median(np.abs(targets - median))
    if mad < 1e-10:
        return float(median), float(baseline), float(original)
    clipped = np.clip(targets - median, -4 * mad, 4 * mad)
    robust_x = np.clip(z, -3, 3)
    robust_weights = np.linalg.solve(
        robust_x.T @ robust_x + penalty, robust_x.T @ (clipped - clipped.mean())
    )
    effective_n = stop / horizon
    # Shrink noisy estimates toward zero, equivalent to 30 independent
    # zero-return periods. The same constants apply across all assets.
    estimate = (
        (median + np.clip(row, -3, 3) @ robust_weights)
        * effective_n
        / (effective_n + 30)
    )
    return float(estimate), float(baseline), float(original)


def five_session_signals(
    bars: pd.DataFrame, start: int, stop: int, cost_bps: float
) -> np.ndarray:
    """Recompute at each decision close and execute one open later."""
    x = _features(bars)
    opens = bars["Open"].to_numpy(dtype=float)[LOOKBACK:]
    horizon = 5
    y = opens[horizon + 1 :] / opens[1:-horizon] - 1
    signals = []
    for entry in range(start, stop, horizon):
        t = entry - 1 - LOOKBACK
        if t - horizon < 126:
            raise ValueError("Not enough training data before first entry.")
        forecast, _, _ = _predict(x, y, t, horizon)
        signals.append(
            int(np.sign(forecast)) if abs(forecast) > 2 * cost_bps / 10_000 else 0
        )
    return np.repeat(signals, horizon)[: stop - start]


def _wealth(prices: np.ndarray, positions: np.ndarray, fee: float) -> np.ndarray:
    # One position per open-to-open interval. Charge only changes in exposure,
    # including the opening purchase and closing liquidation when applicable.
    turnover = np.abs(np.diff(positions.astype(int), prepend=0, append=0))
    growth = np.where(positions, prices[1:] / prices[:-1], 1.0)
    return np.cumprod(np.r_[1.0, growth] * (1 - fee * turnover))


def _pct(fraction: float) -> float:
    return round(float(fraction) * 100, 3)


def _drawdown(wealth: np.ndarray) -> float:
    values = np.r_[1.0, wealth]
    return _pct((values / np.maximum.accumulate(values) - 1).min())


def build_forecast(
    hist: pd.DataFrame, horizon: int, cost_bps: float, *, short_history: bool = False
) -> dict:
    """Accept completed, split- and dividend-adjusted daily Open/Close bars."""
    if horizon not in (5, 20) or not 0 <= cost_bps <= 200:
        raise ValueError("Choose 5 or 20 sessions and a cost between 0 and 200 bps.")
    if hist.empty or not {"Open", "Close"}.issubset(hist):
        raise ValueError("Daily opening and closing prices are unavailable.")
    bars = hist.loc[~hist.index.duplicated(keep="last")].sort_index()
    # Do not silently bridge gaps by removing rows with invalid prices.
    prices = bars[["Open", "Close"]]
    if not np.isfinite(prices).all().all() or (prices <= 0).any().any():
        raise ValueError("Price history contains invalid opening or closing prices.")

    # The commodity feed offers about 500 daily candles. Keep the same
    # predictors and embargo, disclose the smaller training and test samples.
    min_train, min_test = (126, 10) if short_history else (MIN_TRAIN, MIN_TEST)
    first = min_train + horizon
    origins = range(first, len(bars) - LOOKBACK - horizon - 1, horizon)
    if len(origins) < min_test:
        needed = LOOKBACK + first + horizon * min_test + 2
        raise ValueError(
            f"At least {needed} completed trading sessions are needed for this horizon."
        )

    x = _features(bars)
    opens = bars["Open"].to_numpy(dtype=float)[LOOKBACK:]
    y = opens[horizon + 1 :] / opens[1:-horizon] - 1
    estimates, baseline, original = np.array(
        [_predict(x, y, t, horizon) for t in origins]
    ).T
    realized = y[list(origins)]
    residuals = realized - estimates
    forecast, _, _ = _predict(x, y, len(x) - 1, horizon)
    low, high = forecast + np.quantile(residuals, [0.1, 0.9])

    fee = cost_bps / 10_000
    net = (1 + forecast) * (1 - fee) ** 2 - 1
    invested = (1 + estimates) * (1 - fee) ** 2 > 1
    positions = np.repeat(invested, horizon)
    start = origins[0] + 1
    end = start + len(positions) + 1
    prices = opens[start:end]
    dates = bars.index[LOOKBACK + start : LOOKBACK + end].strftime("%Y-%m-%d")
    strategy = _wealth(prices, positions, fee)
    benchmark = _wealth(prices, np.ones_like(positions), fee)
    return {
        "asOf": bars.index[-1].date().isoformat(),
        "horizon": horizon,
        "costBps": cost_bps,
        "forecast": {
            "expectedReturnPct": _pct(forecast),
            "netReturnPct": _pct(net),
            "lowPct": _pct(low),
            "highPct": _pct(high),
            "stance": "Invested" if net > 0 else "Cash",
        },
        "validation": {
            "start": dates[0],
            "end": dates[-1],
            "periods": len(origins),
            "initialTrainingRows": min_train,
            "strategyReturnPct": _pct(strategy[-1] - 1),
            "buyHoldReturnPct": _pct(benchmark[-1] - 1),
            "excessReturnPct": _pct(strategy[-1] - benchmark[-1]),
            "strategyDrawdownPct": _drawdown(strategy),
            "buyHoldDrawdownPct": _drawdown(benchmark),
            "exposurePct": _pct(invested.mean()),
            "trades": int((invested & ~np.r_[False, invested[:-1]]).sum()),
            "directionalAccuracyPct": _pct(np.mean((estimates > 0) == (realized > 0))),
            "upFrequencyPct": _pct(np.mean(realized > 0)),
            "maePct": _pct(np.mean(abs(residuals))),
            "originalMaePct": _pct(np.mean(abs(realized - original))),
            "originalDirectionPct": _pct(np.mean((original > 0) == (realized > 0))),
            "zeroMaePct": _pct(np.mean(abs(realized))),
            "baselineMaePct": _pct(np.mean(abs(realized - baseline))),
        },
        "curve": [
            {"date": date, "strategy": _pct(s - 1), "buyHold": _pct(b - 1)}
            for date, s, b in zip(dates, strategy, benchmark, strict=True)
        ],
    }

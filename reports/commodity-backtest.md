# Gold and US crude backtests

**Channel breakout ranked first in validation for both markets.** In the later test it gained **3.02% on XAUUSD** and lost **7.99% on USOIL** after trading costs. With higher costs and financing, the same rule returned **+0.44%** and **−10.55%**, respectively.

Gold's RSI reversal (+5.67%) and oil's mean reversion (+26.73%) had the highest test returns. Both lost money in validation. Choosing them after seeing the test would overstate the evidence.

Only **channel breakout for gold** and **moving averages for oil** earned positive returns in both validation and test under both cost settings. Each traded just three times in the base test. This comparison across periods is retrospective.

## Chronological comparison

The run used 499 completed daily bars per instrument through December 17, 2026 from [Biquote](https://biquote.io/docs/), covering spot gold and OTC US crude. The first 252 bars supply history. Validation ran March 1–July 22, 2026 (122 open-to-open intervals). The highest net validation return determined the **bold** selection before testing on July 23–December 17, 2026 (123 intervals). Each window starts flat, uses signals known before entry and closes all positions at its last open.

- **Validation and test** show cumulative net returns with 10 basis points (0.10%) per side for spread, commission and slippage combined, and zero financing.
- **2× fees** holds the test trades fixed, charging 20 basis points per side and zero financing (`doubleCostReturnPct`).
- **Stress** reruns the strategy comparison at 20 basis points per side plus 5% annual financing on entry notional, accrued by calendar day. The five-day model recalculates its entry threshold, so trades can change. For example, gold's forecast went from six trades to two.
- **Max drawdown and trades** use the base test. Drawdowns use opening prices. Trades count entries. Each trade starts with 1× equity in fixed units. Reversing direction incurs both an exit and a new entry.

### XAUUSD

| Strategy | Validation | Test | 2× fees | Stress | Max drawdown | Trades |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & hold | -23.46% | -11.63% | -11.82% | -13.84% | -23.93% | 1 |
| Trend or cash | -16.25% | -3.20% | -3.40% | -4.04% | -8.62% | 1 |
| Moving averages | -9.21% | +3.03% | +2.43% | +0.47% | -11.74% | 3 |
| 20-day momentum | +4.05% | +0.58% | -1.99% | -3.80% | -14.61% | 13 |
| **Channel breakout** | +4.75% | +3.02% | +2.42% | +0.44% | -13.14% | 3 |
| Mean reversion | -6.69% | -7.91% | -8.66% | -9.76% | -14.03% | 4 |
| RSI reversal | -4.25% | +5.67% | +4.62% | +3.46% | -9.65% | 5 |
| 5-day forecast | -19.58% | +2.20% | +0.97% | +7.90% | -8.92% | 6 |

### USOIL

| Strategy | Validation | Test | 2× fees | Stress | Max drawdown | Trades |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Buy & hold | +15.85% | -10.18% | -10.37% | -12.38% | -25.88% | 1 |
| Trend or cash | +27.54% | +0.35% | +0.14% | -1.38% | -17.65% | 1 |
| Moving averages | +39.32% | +10.99% | +10.36% | +8.17% | -20.12% | 3 |
| 20-day momentum | +38.28% | -29.29% | -31.01% | -32.41% | -35.24% | 12 |
| **Channel breakout** | +43.99% | -7.99% | -8.74% | -10.55% | -30.13% | 4 |
| Mean reversion | -16.67% | +26.73% | +24.77% | +22.99% | -13.04% | 8 |
| RSI reversal | -30.54% | +8.06% | +7.00% | +5.65% | -22.74% | 5 |
| 5-day forecast | +16.16% | +24.47% | +23.04% | +5.39% | -14.14% | 6 |

## Forecast accuracy

The separate forecast evaluation refits using only returns available at each forecast date. It compares the original six-feature ridge model, the updated model with price levels, broker tick activity and reduced sensitivity to outliers, and a forecast of zero return. Mean absolute error (MAE) is in percentage points. Lower is better. Direction scores distinguish a rise from a flat or falling market, so zero always predicts no rise.

| Market | Sessions | Windows | Old MAE | New MAE | Zero MAE | Old direction | New direction | Zero direction |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| XAUUSD | 5 | 49 | 2.904 | 2.698 | 2.528 | 44.9% | 36.7% | 59.2% |
| XAUUSD | 20 | 11 | 8.244 | 5.343 | 4.719 | 27.3% | 27.3% | 81.8% |
| USOIL | 5 | 49 | 6.463 | 5.563 | 5.558 | 55.1% | 49.0% | 46.9% |
| USOIL | 20 | 11 | 19.937 | 6.272 | 6.913 | 63.6% | 63.6% | 36.4% |

The updated model reduced error versus the original in all four comparisons. It beat zero on MAE only for 20-session oil. Directional accuracy fell at five sessions and stayed unchanged at 20. The five-session evaluation ran March 1–December 16, 2026 and the 20-session evaluation ran March 18–December 3, 2026. These windows span both strategy periods. The forecast page simulates long or cash, while the strategy comparison permits short positions for the five-day rule.

**Limits.** These are hypothetical results from one short test across eight alternatives. Several rules traded only a handful of times. Actual spreads, financing and fills can differ. Intraday losses, margin calls, taxes and account currency conversion are outside the simulation. Broker tick counts measure quote activity. Exchange trading volume is unavailable for these feeds.

## Reproduce

With the backend dependencies installed, run `python3 -B -m uvicorn main:app --port 8000` from `backend`. In a second terminal, request the same settings.

```sh
for symbol in XAUUSD USOIL
do
  curl -fsS "http://127.0.0.1:8000/strategies/$symbol?cost_bps=10&carry_bps=0"
  curl -fsS "http://127.0.0.1:8000/strategies/$symbol?cost_bps=20&carry_bps=500"
  for horizon in 5 20
  do
    curl -fsS "http://127.0.0.1:8000/forecast/$symbol?horizon=$horizon&cost_bps=10"
  done
done
```

Check `asOf` and the date ranges before comparing results. The feed rolls forward. Exact replication requires the same 499 bars, which are not bundled with the report.

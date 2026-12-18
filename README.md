# StockAnalyzer

StockAnalyzer is a market research dashboard built with FastAPI and Next.js. It tracks stocks, currency pairs, gold and US crude oil. Use Forecast to compare a statistical trading rule against buy-and-hold after costs. Insights uses a separate rule-based score for fundamentals, price trends and news.

## Forex and commodities

Open **FX, gold & oil** on the overview, or search for a symbol with Cmd+K or Ctrl+K.

| Symbols | Quote and forecast source |
| --- | --- |
| XAUUSD | [Biquote spot gold](https://api.biquote.io/commodities/xauusd), USD per troy ounce |
| USOIL | [Biquote OTC crude](https://api.biquote.io/commodities/usoil), USD per barrel |
| EURUSD, GBPUSD, USDJPY, USDINR, AUDUSD | Yahoo Finance currency pairs |

The [Biquote feed](https://biquote.io/docs/) provides five-minute candles for the latest UTC day and a limited daily history. The one-week to one-year charts use completed daily bars. Two- and five-year charts and moving-average backtests use labeled Yahoo Finance futures proxies, GC=F for gold and CL=F for oil. Related headlines reference those futures. The forecast always uses the direct instrument history. Broker prices and session boundaries can differ.

## Forecast and validation

Choose 5 or 20 sessions and enter the trading cost per side in basis points. The default is 10 bps (0.10%). In the API, use `GET /forecast/XAUUSD?horizon=5&cost_bps=10`.

- The model estimates the return from the first open after a completed daily bar to the open one horizon later. Features include momentum over 5, 20, 60 and 120 bars, the distance from a 50-bar moving average, and 20-bar volatility.
- For each forecast, training uses only returns whose exit price was already observable. The model standardizes features on those observations and fits ridge regression with a fixed penalty of 0.35 on the mean squared error scale. The training set expands, while test windows never overlap.
- The initial fit uses 504 observations for stocks and currency pairs, and 126 for the shorter commodity feed. The minimum evaluation sample is 24 windows or 10 for commodities. The estimated range adds the 10th and 90th percentiles of historical forecast errors to the current forecast. Small samples make these estimates particularly uncertain.
- The simulation takes an unleveraged long position when the estimate covers entry and exit costs. Otherwise it holds cash at zero interest. Both strategies incur costs on actual changes in exposure and at liquidation. Drawdown uses daily opening prices. Taxes, leverage, overnight financing, contract roll costs and FX conversion are excluded.
- Check both cumulative return and maximum drawdown against buy-and-hold. Compare direction accuracy to always predicting a rise and mean absolute error to the expanding historical mean. Historical simulations are hypothetical and offer no guarantee of future profits.

## What It Does

- Fetches stock market data for 1 to 5 symbols
- Fetches latest Yahoo Finance news for each stock
- Performs Python-based sentiment scoring on headlines and summaries
- Performs trend analysis using:
  - 1-month price change
  - 3-month price change
  - volume trend
  - SMA20 / SMA50 moving averages
- Generates:
  - Buy / Sell / Hold style views
  - recommendation signals
  - explanation text for the decision
- Supports:
  - multi-stock comparison
  - financial statement viewing
  - holders analysis
  - price charts
  - backtesting of an improved trend-following strategy
  - CLI, API, and React dashboard access

## Approach

The project is split into two parts:

### Backend

The FastAPI backend is responsible for:

- fetching stock and news data from `yfinance`
- normalizing raw Yahoo Finance values
- computing financial ratios like ROE and debt-to-equity
- computing 52-week metrics from historical OHLC data instead of summary fields
- running from-scratch sentiment analysis using a finance keyword lexicon in Python
- computing trend metrics and moving-average signals
- generating recommendation payloads
- generating a local AI-style reasoning summary
- running a backtest with moving averages, momentum filtering, and risk controls

### Frontend

The Next.js frontend is responsible for:

- searching companies or tickers with the search button, Cmd+K or Ctrl+K
- saving up to five symbols in the browser and syncing changes between tabs
- viewing a US market overview, intraday charts and longer price histories
- comparing multiple stocks visually
- rendering financial tables, charts, holders, news, insights, and backtesting
- polling selected API routes every 60 seconds to keep the dashboard fresh
- looking up recent Indian IPOs on IPOStation or analyzing manually supplied figures

The overview opens on the first saved stock or AAPL if the watchlist is empty.
While the quote service connects, the overview and watchlist can show a dated
Yahoo Finance snapshot for the default symbols. If the request fails, the
snapshot stays labeled. Analysis pages use API data only.

## AI / Analysis Logic

This project does not use OpenAI or any external LLM API.

Instead, the "AI" part is implemented from scratch in Python:

1. News sentiment:
   - positive and negative finance terms are matched against article text
   - each article is classified as `Positive`, `Neutral`, or `Negative`
2. Trend analysis:
   - 1M change
   - 3M change
   - volume trend
   - `SMA20`
   - `SMA50`
   - moving-average signal:
     - bullish when `price > SMA20 > SMA50`
     - bearish when `price < SMA20 < SMA50`
3. Decision logic:
   - recommendation scoring uses valuation, ROE, debt, dividend, momentum, moving averages, and news sentiment
4. Explanation:
   - the backend assembles a reasoning summary from the strongest bullish and bearish drivers

## Backtesting

The project includes a Python backtesting engine for a trend-following strategy built on:

- `SMA20`
- `SMA50`
- `RSI14`
- `1:3` risk-reward management

Strategy logic:

- enter long when `price > SMA20 > SMA50` and `RSI14` is between `50` and `70`
- exit when price closes below `SMA20`
- exit when `RSI14 < 45`
- use an `8%` trailing stop and a `24%` take-profit target to maintain a `1:3` risk-reward setup

It returns:

- strategy return
- buy-and-hold return
- max drawdown
- win rate
- trade count
- exposure
- average trade return
- best trade
- worst trade
- recent trades

## Assumptions

- Yahoo Finance data accessed through `yfinance` is available at runtime
- some Yahoo summary fields may be missing or inconsistent, so the backend prefers stronger sources like statements and OHLC history where possible
- news availability depends on what Yahoo Finance exposes for a symbol
- this project is for research/demo purposes and not financial advice
- recommendation and backtesting logic are intentionally simple and explainable, not institutional-grade models

## Tech Stack

- Backend:
  - FastAPI
  - yfinance
  - pandas
  - numpy
- Frontend:
  - Next.js 
  - React 
  - Tailwind CSS
  - Radix UI
  - SWR
  - Recharts

## Project Structure

```text
StockAnalyzer/
├── backend/
│   ├── cli.py
│   ├── main.py
│   └── pyproject.toml
├── frontend/
│   ├── app/
│   ├── components/
│   └── package.json
├── vercel.json
└── README.md
```

## How To Run

### 1. Run the backend

```bash
cd backend
pip install -e .
python3 -m uvicorn main:app --reload --port 8000
```

### 2. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Keep the backend running on
port 8000 so the local `/api` proxy can reach it. To preview the production build,
run `npm run build` followed by `npm start` in the frontend directory.

### 3. Run the CLI

You can also analyze up to 3 stocks directly from the terminal:

```bash
cd backend
python3 cli.py AAPL MSFT GOOGL
```

## Dashboard

- **Workspace** includes Overview, Watchlist, Compare and Price charts.
- **Research** includes Forecast, Financials, Holders, Insights and News.
- **Tools** includes Backtesting and IPO advisor.

## Demo

Demo video:

[StockAnalyzer Demo Video](https://youtu.be/5ghnGrWl-SA?si=wDY5NcEY-S8k7ASw)


## Verification

Run the offline backend tests from the repository root.

```bash
python3 -B -m unittest discover -s backend
```

Build the frontend with TypeScript checks enabled.

```bash
cd frontend
npm run build
```

## Notes

- StockAnalyzer uses live Yahoo Finance data, so results can vary slightly over time
- the dashboard refreshes major analysis views every 60 seconds
- Company logos come from [Stock Ticker Icons](https://github.com/jiminkim408/stock-ticker-icons).

# QUANTARA

QUANTARA is a market research dashboard built with FastAPI and Next.js. It tracks stocks, currency pairs, gold and US crude oil. Use Forecast to compare a statistical trading rule against buy-and-hold after costs. Insights uses a separate rule-based score for fundamentals, price trends and news.

## Intraday and options

Open **Intraday & options** at `/intraday` for NIFTY. Select BANKNIFTY or search the 218-stock NSE F&O list. From Stock selection, open any NSE stock chart and select **Intraday & options** for the same underlying.

- **Underlying** displays the last completed one-minute bar and switchable 1m and 5m charts. The public Yahoo Finance feed may lag. The page checks for updates every 20 seconds during its weekday monitoring window. Prices, events and option reports each have their own timestamps.
- **Alerts** watch the selected symbol while this page is visible. A fresh quote must be at most 90 seconds old and follow the previous minute without a gap or a provider change. The app pauses alerts in session review, on failed updates and on delayed data. It monitors the regular 09:15–15:30 IST underlying window. This fixed window does not cover all special sessions, auctions or derivatives trading hours. Chart labels mark bar starts and event times mark closes.
- **Session events** track completed five-minute closes outside the 09:15–09:30 opening range, order block confirmations, first touches and invalidations, and volume bursts at least twice the preceding 20 bars' average. Indices have no share-volume signal. An optional price alert triggers once on a one-minute close crossing the chosen level. Switching symbols or leaving the page clears it.
- **Options** work without a broker using the [NSE closing report](https://www.nseindia.com/all-reports-derivatives). The chain centers on the report's own underlying spot, which can differ from the latest minute. Closing premiums, volume in contracts and open interest in underlying units are historical. No premium is shown for a contract with no trades that day. Check the [NSE option chain](https://www.nseindia.com/option-chain) separately for current quotes. Choose an expiry and a call or put. For a hypothetical long position, enter per-unit entry and exit premiums, lots and total round-trip charges. Break-even is the exit premium per unit rounded up to a paisa, before tick-size rounding. Fees start at zero. This tool places no orders.

To enable optional broker snapshots on a private instance, set `UPSTOX_ACCESS_TOKEN` in the **backend process environment** and restart the API. Keep the token out of client code and source control. The integration reads [Upstox intraday candles](https://upstox.com/developer/api-documentation/v3/get-intra-day-candle-data/) and [put/call chains](https://upstox.com/developer/api-documentation/get-pc-option-chain/). Broker chain polling is every 15 seconds during the weekday monitoring window. The timestamp is the retrieval time. Individual quotes can be older. OI and volume preserve the provider’s quantities. On failure the app labels any fallback to public prices or the NSE report.

API examples include `GET /intraday/NIFTY`, `GET /intraday/SBIN.NS` and `GET /option-chain/BANKNIFTY`. Pass a listed `expiry=YYYY-MM-DD` query parameter for a specific expiry.

**After a feed interruption**, the dashboard retries temporary errors while the tab is visible and online. Hiding the page or losing the feed resets the alert comparison. A new pair of consecutive closes is required. The option planner keeps entries for the same symbol, expiry, strike and side across data source changes. A change in lot size pauses estimates until you accept the new size.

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

- The model estimates the return from the next open to the open 5 or 20 sessions later. It tracks momentum over 5, 20, 60 and 120 bars, distance from a 50-bar moving average, 20-bar volatility, position in the prior 20-session range and breakouts. It also measures changes in share volume or broker tick counts against the previous 20 sessions when available.
- Each fit uses only returns whose exit price was observable at the forecast close. The ridge model limits outliers using the training sample and shrinks estimates toward zero when independent observations are scarce. The training set expands while test windows never overlap.
- The initial fit uses 504 observations for stocks and currency pairs, and 126 for the shorter commodity feed. The minimum evaluation sample is 24 windows or 10 for commodities. The estimated range adds the 10th and 90th percentiles of historical forecast errors to the current forecast. Small samples make these estimates particularly uncertain.
- The simulation takes an unleveraged long position when the estimate covers entry and exit costs. Otherwise it holds cash at zero interest. Both strategies incur costs on actual changes in exposure and at liquidation. Drawdown uses daily opening prices. Taxes, leverage, overnight financing, contract roll costs and FX conversion are excluded.
- Compare returns and drawdowns against buy-and-hold. The model evaluation compares errors against the original six-feature model, the historical mean and a prediction of no change. Check direction accuracy separately. A lower average error can coincide with fewer correct direction calls.

## Intraday activity and rising volume

**Forecast** shows support and resistance from the previous 20 sessions, the previous session's pivot and a weighted session price. The activity panel polls every 15 seconds during active trading. Data can be delayed. Stocks use reported share volume. Gold and oil use broker quote updates, labeled as ticks.

The five-minute model uses completed bars with uninterrupted lookbacks and measures historical error against a prediction of no change. Gold and oil retain earlier sessions for training across UTC midnight. Session totals and charts still use the latest UTC day. A bar that was forming at retrieval needs a new observation after its close before it can enter training, volume rankings or alerts. To inspect the raw data, use `GET /pulse/AAPL`.

**Rising volume** ranks the US and NSE presets or your watchlist every minute. It compares cumulative volume over completed five-minute intervals with the same clock intervals in up to four preceding sessions. At least two comparable sessions are required. Use `GET /volume-growth?symbols=AAPL,MSFT` for the underlying rows and missing symbols.

## Order blocks and liquidity

Open **Order blocks** at `/order-blocks`. Choose NSE F&O, US stocks, FX, gold & oil or the watchlist. Select a sector to filter rankings, open any dot or row to inspect the five-minute chart, and step between symbols with the arrows. The board shows the top 20 on each side by default. Expand the lists for more results. Select **Shortlist** to see up to three names per side with at most two from the same sector, excluding delayed quotes and opening gaps larger than twice the usual range.

The scanner uses [OrderBlock's public ranking rule](https://order-block.com/disclosures) as a starting point. We use the high-to-low range divided by the open as the daily movement measure. We average over completed sessions in the previous 50 calendar days, requiring at least ten observations. A directional move must extend more than twice as far from the open as the opposite move, with the latest close still on that side. A one-sided excursion equal to the usual daily range scores 1×. Two-sided moves score zero. The market map and equal-weight sector averages show the change from the previous close, which includes the overnight gap.

The [218-stock snapshot](backend/nse_universe.py) identifies NSE shares with listed futures and options as of December 18, 2026. Membership and sector labels are static. The scan uses underlying prices. One-minute Yahoo Finance data feeds the stock and FX rankings. Biquote supplies five-minute gold and crude data. Scans load in batches of up to 12 and refresh about once per minute during trading. Check the timestamps and coverage count. The feeds can lag or limit requests.

Five-minute charts use completed bars. A close outside the previous 6–20 bars with a body of at least 0.8 times their average true range marks the most recent opposite candle within six bars. A later close through its far edge invalidates that zone. A wick through one extreme followed by a close inside the range marks a possible sweep. Structure resets after gaps. The secondary 0–100 momentum score covers the latest 12 bars at most. Broker tick activity is labeled separately. Session strength uses prices alone. The scanner cannot identify traders or observe individual orders.

The liquidity overlay shows up to two untouched swing prices beyond the active zone and current close. Two candles on each side confirm each swing. The scenario assumes a fill at the near edge of the block. It divides the potential gain at the swing price after fees by the loss at the far edge including fees. The default is 10 bps per fill. This is a hypothetical price comparison with no estimate of fill probability or profitability.

API examples include `GET /order-blocks/universe`, `GET /order-blocks?symbols=SBIN.NS,INFY.NS` and `GET /order-blocks/XAUUSD`.

Active quotes leave the shortlist and stock selection rankings when a scan fails or the last close reaches two intervals of age. Closed sessions remain available for review.

## Stock selection

Open **Stock selection** at `/stock-selection` and choose NSE F&O, US stocks, FX, gold & oil or your watchlist. Compare each symbol's movement from its session open. Point to a line or tile to highlight the symbol, or use the arrow keys on the chart and press Enter. Search by name or ticker to open a chart even if it falls outside the top 20.

**NSE quotes** track NIFTY, BANKNIFTY and three stocks. Use the dropdowns to change stocks. Select a price to open Intraday & options. During weekday monitoring from 09:15 to 15:30 IST, the strip checks Yahoo Finance every 20 seconds or [Upstox snapshots](https://upstox.com/developer/api-documentation/get-full-market-quote-v3/) every 10 seconds with the optional backend token described above. Public quotes can lag. Each price shows the observation time, while “Checked” records the server refresh. Broker index times are snapshot times. A positive share count over a time interval is the change in cumulative reported volume between two fresh observations from the same source. A plain volume figure is the session total.

Rankings use completed public candles, even when a newer price appears on a focus card. The first NSE scan runs just after 09:16 IST. The board aims to refresh shortly after each minute closes. Delayed rows leave the rankings. After hours the board shows dated results for review and checks for missing closing prices through 15:45 IST. The polling schedule does not account for holidays or special sessions.

**Leaders** displays up to 20 stocks on each side by session strength. Choose **Top 20** to restrict the chart to these names. The tiles show change from the open. Each bar's volume is assigned to one of 18 bands using the average of its high, low and close. The midpoint of the busiest band estimates the peak activity price. Gold and oil use broker tick counts. If activity data is unavailable, the tile shows the price path instead.

**5m volume** divides activity in the latest five completed minutes by the average of the previous four five-minute windows. It needs 25 uninterrupted minutes and a positive baseline. The filter starts at 1.5×. Stocks with rising and falling five-minute prices are ranked separately. Focus cards show the five-minute move in this view. **Volume alerts** are optional in-page notifications. A stock must newly cross the selected threshold on consecutive one-minute closes in the same session, with the latest close at most 90 seconds old. Alerts pause when this view is hidden, data is delayed or a scan fails. They exclude tick counts and closed sessions.

In other views, focus cards show change from the prior close. Up to three stocks qualify per side after sector and opening gap checks. **Retested** requires an active five-minute zone in the same direction as the session and a later candle touching it. The chart marks the first such touch and reports the time that candle closed. The card omits the reward estimate if the zone opposes the session move. Open a chart to adjust the assumed cost per fill.

**OI build-up** uses [NSE end-of-day futures reports](https://www.nseindia.com/all-reports-derivatives). The scanner totals open interest over stock futures expiries shared by two reports and compares closing prices for the nearest shared expiry. Rising interest with a rising futures price is labeled long build-up, and rising interest with a falling price is labeled short build-up. These labels are estimates. The filter and cards require a report matching the price session date. Prior reports can still be inspected with their dates in the chart. Intraday scanning works independently of report availability.

Use `GET /selection/quotes?symbols=SBIN.NS,INFY.NS` for the two indices and up to three tracked stocks. The broker response can also include other fresh NSE F&O quotes. Use `GET /order-blocks?symbols=FORTIS.NS,TATAELXSI.NS&flow=true` for session paths, profiles and levels. `GET /futures-oi` returns the separate dated futures data.

## Trading journal

Select **Log trade** from a chart or open `/journal`. Enter a closed trade in units including any lot multiplier. Include the combined cost of both fills in the selected currency. The calendar groups realized results by exit date and currency. Use setup tags to compare results. Records stay in the current browser under separate guest and signed-in account keys. Clearing browser storage deletes them. The journal places no orders.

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

For XAUUSD and USOIL, **Backtesting** compares seven rules with buy-and-hold using direct daily prices. It ranks strategies on an earlier validation window and reports the selected strategy's performance on a separate, later window. Costs apply at entry and exit. Financing accrues over calendar days. See the [commodity report](reports/commodity-backtest.md) for test dates, cost assumptions, drawdowns, trade counts and forecast errors. These simulations cannot establish future profitability.

The simulator checks available equity at each daily open for every cost scenario. If equity reaches zero, that scenario stays at zero even when prices recover later. The simulation cannot detect losses between daily opens.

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
QUANTARA/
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

From the repository root, install the backend with Python 3.12 or later and start the API.

```bash
python3 -m pip install -e ./backend
python3 -B main.py
```

For auto-reload, use `python3 -B -m uvicorn main:app --reload --port 8000` from the same directory. Repeat the editable install after pulling changes to the backend module list.

### 2. Run the frontend

```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Keep the backend running on
port 8000 so the local `/api` proxy can reach it. To preview the production build,
run `npm run build` followed by `npm start` in the frontend directory.

Guest access works by default. Follow the [Google sign-in guide](frontend/GOOGLE_AUTH.md) to enable account sessions. Each account has its own watchlist in the current browser.

### 3. Run the CLI

To analyze up to three stocks from the repository root, run the CLI or its installed shortcut.

```bash
python3 -B -m backend.cli AAPL MSFT GOOGL
# or
quantara AAPL MSFT GOOGL
```

## Dashboard

- **Workspace** includes Overview, Intraday & options, Stock selection, Order blocks, Watchlist, Compare and Price charts.
- **Research** includes Forecast, Rising volume, Financials, Holders, Insights and News.
- **Tools** includes Backtesting, Trading journal, IPO advisor and Astrology. The astrology calendar groups historical returns by lunar phase for entertainment. It has no effect on forecasts, scores or trades.

## Demo

Demo video:

[QUANTARA Demo Video](https://youtu.be/5ghnGrWl-SA?si=wDY5NcEY-S8k7ASw)


## Verification

Run the offline backend tests from the repository root.

```bash
python3 -B -m unittest discover -s backend
```

Run the offline sign-in, journal, stock selection, intraday, option pricing and order-block tests on Node 22.18+ or 24+ and build the frontend with TypeScript checks enabled.

```bash
cd frontend
npm test
npm run build
```

## Notes

- QUANTARA uses live Yahoo Finance data, so results can vary slightly over time
- the dashboard refreshes major analysis views every 60 seconds
- Company logos come from [Stock Ticker Icons](https://github.com/jiminkim408/stock-ticker-icons).

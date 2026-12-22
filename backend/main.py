import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from io import StringIO
from threading import Condition
from urllib.parse import quote_plus
from urllib.request import Request, urlopen

import fastapi
import fastapi.middleware.cors
import numpy as np
import pandas as pd
import yfinance as yf
from cachetools import TTLCache, cached
from curl_cffi.requests.exceptions import RequestException
from lxml import html as html_parser
from pydantic import BaseModel, ConfigDict, Field
from yfinance.exceptions import YFException

if __package__:
    from . import (
        commodities,
        futures_oi,
        liquidity,
        nse_intraday,
        nse_options,
        nse_universe,
        order_blocks,
        terminal,
        upstox_data,
        volume,
    )
    from .forecast import build_forecast
    from .strategies import build_comparison
else:
    import commodities
    import futures_oi
    import liquidity
    import nse_intraday
    import nse_options
    import nse_universe
    import order_blocks
    import terminal
    import upstox_data
    import volume
    from forecast import build_forecast
    from strategies import build_comparison

# Vercel forwards the full /api path. The local Next.js proxy strips that prefix.
app = fastapi.FastAPI(title="QUANTARA Market Research API", root_path="/api")
market_workers = ThreadPoolExecutor(max_workers=6)
PROVIDER_ERRORS = (
    YFException,
    RequestException,
    OSError,
    ValueError,
    KeyError,
    TypeError,
    IndexError,
    AttributeError,
)

# Keep the user's trading symbols stable across history, comparison and analysis.
MARKETS = {
    "XAUUSD": (
        "Gold / USD",
        "GC=F",
        "COMEX gold futures (GC=F) · USD per troy ounce · Spot proxy",
    ),
    "USOIL": (
        "WTI crude oil",
        "CL=F",
        "NYMEX WTI futures (CL=F) · USD per barrel · Oil proxy",
    ),
    "EURUSD": ("Euro / US dollar", "EURUSD=X", "USD per euro"),
    "GBPUSD": ("Pound / US dollar", "GBPUSD=X", "USD per British pound"),
    "USDJPY": ("US dollar / Yen", "JPY=X", "JPY per US dollar"),
    "USDINR": ("US dollar / Rupee", "INR=X", "INR per US dollar"),
    "AUDUSD": ("Australian dollar / USD", "AUDUSD=X", "USD per Australian dollar"),
}


def vendor_symbol(symbol: str) -> str:
    return MARKETS[symbol][1] if symbol in MARKETS else symbol


COMMODITIES = {
    "XAUUSD": "Biquote · Spot gold · USD per troy ounce",
    "USOIL": "Biquote · OTC US crude oil · USD per barrel",
}


def instrument_note(symbol: str, period: str = "1d") -> str | None:
    if symbol in COMMODITIES and period not in {"2y", "5y"}:
        return COMMODITIES[symbol]
    return MARKETS[symbol][2] if symbol in MARKETS else None


app.add_middleware(
    fastapi.middleware.cors.CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

POSITIVE_NEWS_TERMS = {
    "beat",
    "growth",
    "surge",
    "gain",
    "record",
    "upgrade",
    "bullish",
    "profit",
    "strong",
    "expand",
    "rebound",
    "outperform",
    "innovation",
    "partnership",
    "approval",
}

NEGATIVE_NEWS_TERMS = {
    "miss",
    "drop",
    "fall",
    "weak",
    "downgrade",
    "bearish",
    "lawsuit",
    "risk",
    "decline",
    "warning",
    "cut",
    "loss",
    "slowdown",
    "investigation",
    "recall",
}


STATEMENT_SCALE_LABEL = "B"
STATEMENT_SCALE_DIVISOR = 1e9


def safe_get(info: dict, key: str, default=None):
    """Safely get value from dict, handling None and NaN"""
    value = info.get(key, default)
    if value is None:
        return default
    if isinstance(value, float) and (np.isnan(value) or np.isinf(value)):
        return default
    return value


def format_number(value, decimals=2):
    """Format number for display"""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        if abs(value) >= 1e12:
            return f"{value / 1e12:.{decimals}f}T"
        elif abs(value) >= 1e9:
            return f"{value / 1e9:.{decimals}f}B"
        elif abs(value) >= 1e6:
            return f"{value / 1e6:.{decimals}f}M"
        elif abs(value) >= 1e3:
            return f"{value / 1e3:.{decimals}f}K"
        return round(value, decimals)
    return value


def choose_statement_scale(df: pd.DataFrame) -> dict[str, float | str]:
    """Use billions for preformatted statement values."""
    return {"label": STATEMENT_SCALE_LABEL, "divisor": float(STATEMENT_SCALE_DIVISOR)}


def format_number_with_scale(value, scale_divisor=1.0, decimals=2):
    """Format a numeric value using a preselected common scale."""
    if value is None:
        return None

    if isinstance(value, (int, float)):
        return round(value / scale_divisor, decimals)

    return value


def get_currency_symbol(currency: str | None) -> str:
    """Map common Yahoo currency codes to display symbols."""
    mapping = {
        "USD": "$",
        "INR": "₹",
        "EUR": "EUR",
        "GBP": "GBP",
        "JPY": "JPY",
        "CAD": "CAD",
        "AUD": "AUD",
    }
    return mapping.get((currency or "").upper(), currency or "")


def get_latest_statement_value(df: pd.DataFrame | None, row_names: list[str]):
    """Return the latest non-null value for the first matching financial statement row."""
    if df is None or df.empty:
        return None

    for row_name in row_names:
        if row_name in df.index:
            series = df.loc[row_name].dropna()
            if not series.empty:
                return float(series.iloc[0])

    return None


def get_debt_to_equity(info: dict, balance_sheet: pd.DataFrame | None = None):
    """Return debt-to-equity as a ratio, not a percentage-scaled vendor value."""
    total_equity = get_latest_statement_value(
        balance_sheet,
        [
            "Stockholders Equity",
            "Total Equity Gross Minority Interest",
            "Common Stock Equity",
        ],
    )
    if total_equity is None:
        total_equity = safe_get(info, "totalStockholderEquity")

    total_debt = get_latest_statement_value(balance_sheet, ["Total Debt"])
    if total_debt is None:
        total_debt = safe_get(info, "totalDebt")

    if total_debt is not None and total_equity and total_equity != 0:
        return round(total_debt / total_equity, 2)

    raw_debt_to_equity = safe_get(info, "debtToEquity")
    if raw_debt_to_equity is None:
        return None

    return round(raw_debt_to_equity / 100, 2)


def get_dividend_yield(info: dict):
    """Return dividend yield as a decimal fraction for consistent frontend formatting."""
    trailing_yield = safe_get(info, "trailingAnnualDividendYield")
    if trailing_yield is not None:
        normalized = trailing_yield / 100 if trailing_yield > 1 else trailing_yield
        return round(normalized, 4)

    dividend_rate = safe_get(info, "trailingAnnualDividendRate")
    if dividend_rate is None:
        dividend_rate = safe_get(info, "dividendRate")

    price = safe_get(info, "currentPrice")
    if price is None:
        price = safe_get(info, "regularMarketPrice")

    if dividend_rate is not None and price not in (None, 0):
        return round(dividend_rate / price, 4)

    dividend_yield = safe_get(info, "dividendYield")
    if dividend_yield is None:
        return None

    normalized = dividend_yield / 100
    return round(normalized, 4)


def get_roe(info: dict, balance_sheet: pd.DataFrame | None = None):
    """Return ROE as a percentage, normalizing vendor values when needed."""
    net_income = safe_get(info, "netIncomeToCommon")
    total_equity = get_latest_statement_value(
        balance_sheet,
        [
            "Stockholders Equity",
            "Total Equity Gross Minority Interest",
            "Common Stock Equity",
        ],
    )
    if total_equity is None:
        total_equity = safe_get(info, "totalStockholderEquity")

    # Negative earnings divided by negative equity would look like a positive return.
    if total_equity is not None and total_equity <= 0:
        return None
    if net_income is not None and total_equity is not None:
        return round((net_income / total_equity) * 100, 2)

    raw_roe = safe_get(info, "returnOnEquity")
    if raw_roe is None:
        return None

    return round(raw_roe * 100, 2)


def get_one_year_history(ticker: yf.Ticker) -> pd.DataFrame:
    """Fetch one year of unadjusted OHLCV history."""
    return ticker.history(period="1y", auto_adjust=False)


def compute_52_week_range(hist: pd.DataFrame):
    """Compute 52-week range metrics from 1-year OHLC history only."""
    if hist.empty:
        return None

    required_columns = {"High", "Low", "Close"}
    if not required_columns.issubset(hist.columns):
        return None

    high_series = hist["High"].dropna()
    low_series = hist["Low"].dropna()
    close_series = hist["Close"].dropna()

    if high_series.empty or low_series.empty or close_series.empty:
        return None

    high_52w = float(high_series.max())
    low_52w = float(low_series.min())
    current = float(close_series.iloc[-1])

    if (
        not all(np.isfinite([high_52w, low_52w, current]))
        or high_52w <= low_52w
        or high_52w == 0
    ):
        return None
    if high_52w < current:
        return None
    if low_52w > current:
        return None

    range_position = (current - low_52w) / (high_52w - low_52w)
    drawdown = (current - high_52w) / high_52w

    return {
        "high_52w": round(high_52w, 6),
        "low_52w": round(low_52w, 6),
        "range_position_percent": round(range_position * 100, 2),
        "drawdown_percent": round(drawdown * 100, 2),
    }


def tokenize_text(text: str) -> list[str]:
    normalized = "".join(ch.lower() if ch.isalnum() else " " for ch in text or "")
    return [token for token in normalized.split() if token]


def classify_sentiment_score(score: int) -> str:
    if score > 1:
        return "Positive"
    if score < -1:
        return "Negative"
    return "Neutral"


class IpoAdvisorRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, allow_inf_nan=False)
    companyName: str = Field(default="IPO Candidate", min_length=1, max_length=120)
    issuePrice: float | None = Field(default=None, gt=0)
    expectedListingPrice: float | None = Field(default=None, gt=0)
    gmp: float | None = None
    eps: float | None = None
    peerPe: float | None = None
    industryPe: float | None = None
    roe: float | None = None
    roce: float | None = None
    revenueGrowth: float | None = None
    totalIncomeGrowth: float | None = None
    profitGrowth: float | None = None
    debtToEquity: float | None = None
    issueSizeCr: float | None = Field(default=None, ge=0)
    postIssueMarketCapCr: float | None = Field(default=None, ge=0)
    freshIssuePct: float | None = Field(default=None, ge=0, le=100)
    ofsPct: float | None = Field(default=None, ge=0, le=100)
    qibSubscription: float | None = Field(default=None, ge=0)
    hniSubscription: float | None = Field(default=None, ge=0)
    retailSubscription: float | None = Field(default=None, ge=0)


def analyze_news_articles(articles: list[dict]) -> list[dict]:
    analyzed = []
    for article in articles:
        text = f"{article.get('title', '')} {article.get('description', '')}".strip()
        tokens = tokenize_text(text)
        positive_matches = sum(1 for token in tokens if token in POSITIVE_NEWS_TERMS)
        negative_matches = sum(1 for token in tokens if token in NEGATIVE_NEWS_TERMS)
        sentiment_score = positive_matches - negative_matches
        analyzed.append(
            {
                **article,
                "sentiment": classify_sentiment_score(sentiment_score),
                "sentimentScore": sentiment_score,
            }
        )
    return analyzed


def aggregate_news_sentiment(articles: list[dict]) -> dict:
    counts = {"positive": 0, "neutral": 0, "negative": 0}
    sentiment_score = 0

    for article in articles:
        sentiment = article.get("sentiment")
        if sentiment == "Positive":
            counts["positive"] += 1
            sentiment_score += 1
        elif sentiment == "Negative":
            counts["negative"] += 1
            sentiment_score -= 1
        else:
            counts["neutral"] += 1

    overall = "Neutral"
    if sentiment_score > 0:
        overall = "Positive"
    elif sentiment_score < 0:
        overall = "Negative"

    return {
        "overallSentiment": overall,
        "sentimentScore": sentiment_score,
        "counts": counts,
    }


def compute_trend_metrics(hist: pd.DataFrame) -> dict:
    price_change_1m = None
    price_change_3m = None
    volume_trend = None
    sma_20 = None
    sma_50 = None
    moving_average_signal = "Neutral"

    if "Close" in hist:
        close = hist["Close"].replace([np.inf, -np.inf], np.nan).dropna()
        if len(close) >= 20:
            sma_20 = float(close.tail(20).mean())
        if len(close) >= 50:
            sma_50 = float(close.tail(50).mean())
            if close.iloc[-1] > sma_20 > sma_50:
                moving_average_signal = "Bullish"
            elif close.iloc[-1] < sma_20 < sma_50:
                moving_average_signal = "Bearish"

        if len(close) >= 22 and close.iloc[-22] > 0:
            price_change_1m = float((close.iloc[-1] / close.iloc[-22] - 1) * 100)
        if len(close) >= 66 and close.iloc[-66] > 0:
            price_change_3m = float((close.iloc[-1] / close.iloc[-66] - 1) * 100)

    if "Volume" in hist and len(hist) >= 22:
        recent_vol = hist["Volume"].iloc[-5:].mean()
        older_vol = hist["Volume"].iloc[-22:-5].mean()
        if older_vol > 0 and np.isfinite(older_vol) and np.isfinite(recent_vol):
            volume_trend = float((recent_vol / older_vol - 1) * 100)

    return {
        "priceChange1m": round(price_change_1m, 2)
        if price_change_1m is not None
        else None,
        "priceChange3m": round(price_change_3m, 2)
        if price_change_3m is not None
        else None,
        "volumeTrend": round(volume_trend, 2) if volume_trend is not None else None,
        "sma20": round(sma_20, 6) if sma_20 is not None else None,
        "sma50": round(sma_50, 6) if sma_50 is not None else None,
        "movingAverageSignal": moving_average_signal,
    }


def get_trend_label(metrics: dict) -> str:
    moving_average_signal = metrics.get("movingAverageSignal")
    if moving_average_signal == "Bullish":
        return "Uptrend"
    if moving_average_signal == "Bearish":
        return "Downtrend"

    price_change_1m = metrics.get("priceChange1m")
    price_change_3m = metrics.get("priceChange3m")

    if (
        isinstance(price_change_1m, (int, float))
        and isinstance(price_change_3m, (int, float))
        and price_change_1m > 0
        and price_change_3m > 0
    ):
        return "Uptrend"

    if (
        isinstance(price_change_1m, (int, float))
        and isinstance(price_change_3m, (int, float))
        and price_change_1m < 0
        and price_change_3m < 0
    ):
        return "Downtrend"

    return "Sideways"


def build_recommendation_payload(
    symbol: str, info: dict, balance_sheet: pd.DataFrame | None, hist: pd.DataFrame
) -> dict:
    pe = safe_get(info, "trailingPE")
    forward_pe = safe_get(info, "forwardPE")
    roe = get_roe(info, balance_sheet)
    debt_to_equity = get_debt_to_equity(info, balance_sheet)
    dividend_yield = get_dividend_yield(info)
    beta = safe_get(info, "beta")
    trend_metrics = compute_trend_metrics(hist)

    long_term_signals = []
    short_term_signals = []
    long_term_score = 0
    short_term_score = 0

    if roe is not None:
        if roe > 15:
            long_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Strong ROE of {roe:.1f}% indicates efficient use of equity",
                }
            )
            long_term_score += 2
        elif roe > 10:
            long_term_signals.append(
                {"type": "neutral", "message": f"Moderate ROE of {roe:.1f}%"}
            )
            long_term_score += 1
        else:
            long_term_signals.append(
                {
                    "type": "negative",
                    "message": f"Low ROE of {roe:.1f}% may indicate inefficiency",
                }
            )
            long_term_score -= 1

    if debt_to_equity is not None and debt_to_equity >= 0:
        if debt_to_equity < 0.5:
            long_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Low debt-to-equity ratio of {debt_to_equity:.2f} indicates financial stability",
                }
            )
            long_term_score += 2
        elif debt_to_equity < 1:
            long_term_signals.append(
                {
                    "type": "neutral",
                    "message": f"Moderate debt-to-equity ratio of {debt_to_equity:.2f}",
                }
            )
            long_term_score += 1
        else:
            long_term_signals.append(
                {
                    "type": "negative",
                    "message": f"High debt-to-equity ratio of {debt_to_equity:.2f} may pose risks",
                }
            )
            long_term_score -= 1

    if pe is not None and forward_pe is not None and min(pe, forward_pe) > 0:
        if forward_pe < pe:
            long_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Forward P/E ({forward_pe:.1f}) lower than trailing P/E ({pe:.1f}) suggests expected earnings growth",
                }
            )
            long_term_score += 1
        elif forward_pe > pe * 1.2:
            long_term_signals.append(
                {
                    "type": "negative",
                    "message": f"Forward P/E ({forward_pe:.1f}) higher than trailing P/E ({pe:.1f}) suggests expected earnings decline",
                }
            )
            long_term_score -= 1

    if dividend_yield is not None and dividend_yield > 0.02:
        long_term_signals.append(
            {
                "type": "positive",
                "message": f"Dividend yield of {dividend_yield * 100:.2f}% provides income",
            }
        )
        long_term_score += 1

    price_change_1m = trend_metrics["priceChange1m"]
    volume_trend = trend_metrics["volumeTrend"]
    sma_20 = trend_metrics["sma20"]
    sma_50 = trend_metrics["sma50"]
    moving_average_signal = trend_metrics["movingAverageSignal"]

    if price_change_1m is not None:
        if price_change_1m > 5:
            short_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Strong 1-month momentum: +{price_change_1m:.1f}%",
                }
            )
            short_term_score += 2
        elif price_change_1m < -5:
            short_term_signals.append(
                {
                    "type": "negative",
                    "message": f"Weak 1-month momentum: {price_change_1m:.1f}%",
                }
            )
            short_term_score -= 1
        else:
            short_term_signals.append(
                {
                    "type": "neutral",
                    "message": f"Flat 1-month price movement: {price_change_1m:.1f}%",
                }
            )

    if volume_trend is not None:
        if volume_trend > 20:
            short_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Volume spike: +{volume_trend:.1f}% above average (increased interest)",
                }
            )
            short_term_score += 1
        elif volume_trend < -20:
            short_term_signals.append(
                {
                    "type": "negative",
                    "message": f"Declining volume: {volume_trend:.1f}% (reduced interest)",
                }
            )
            short_term_score -= 1

    if sma_20 is not None and sma_50 is not None:
        if moving_average_signal == "Bullish":
            short_term_signals.append(
                {
                    "type": "positive",
                    "message": f"Bullish moving-average setup: price is above SMA20 ({sma_20:.2f}) and SMA50 ({sma_50:.2f})",
                }
            )
            short_term_score += 2
        elif moving_average_signal == "Bearish":
            short_term_signals.append(
                {
                    "type": "negative",
                    "message": f"Bearish moving-average setup: price is below SMA20 ({sma_20:.2f}) and SMA50 ({sma_50:.2f})",
                }
            )
            short_term_score -= 2
        else:
            short_term_signals.append(
                {
                    "type": "neutral",
                    "message": f"Mixed moving-average setup around SMA20 ({sma_20:.2f}) and SMA50 ({sma_50:.2f})",
                }
            )

    if beta is not None:
        if beta > 1.5:
            short_term_signals.append(
                {
                    "type": "warning",
                    "message": f"High beta of {beta:.2f} indicates high volatility",
                }
            )
        elif beta < 0.8:
            short_term_signals.append(
                {
                    "type": "neutral",
                    "message": f"Low beta of {beta:.2f} indicates lower volatility than market",
                }
            )

    def get_recommendation_text(score):
        if score >= 4:
            return "Strong Buy"
        elif score >= 2:
            return "Buy"
        elif score >= 0:
            return "Hold"
        elif score >= -2:
            return "Sell"
        else:
            return "Strong Sell"

    return {
        "symbol": symbol,
        "name": safe_get(info, "longName", symbol),
        "longTerm": {
            "recommendation": get_recommendation_text(long_term_score),
            "score": long_term_score,
            "signals": long_term_signals,
        },
        "shortTerm": {
            "recommendation": get_recommendation_text(short_term_score),
            "score": short_term_score,
            "signals": short_term_signals,
        },
        "metrics": {
            "pe": pe,
            "forwardPE": forward_pe,
            "roe": roe,
            "debtToEquity": debt_to_equity,
            "dividendYield": dividend_yield,
            "beta": beta,
            **trend_metrics,
        },
    }


def build_ai_analysis(payload: dict, news_analysis: dict, stock_info: dict) -> dict:
    metrics = payload["metrics"]
    score = 50
    bullish = []
    bearish = []

    roe = metrics.get("roe")
    if isinstance(roe, (int, float)):
        if roe >= 20:
            score += 14
            bullish.append(f"Strong ROE of {roe:.1f}%")
        elif roe >= 12:
            score += 8
            bullish.append(f"Healthy ROE of {roe:.1f}%")
        elif roe < 6:
            score -= 10
            bearish.append(f"Low ROE of {roe:.1f}%")

    debt_to_equity = metrics.get("debtToEquity")
    if isinstance(debt_to_equity, (int, float)) and debt_to_equity >= 0:
        if debt_to_equity <= 0.5:
            score += 10
            bullish.append(f"Low debt-to-equity at {debt_to_equity:.2f}")
        elif debt_to_equity >= 2:
            score -= 12
            bearish.append(f"High debt-to-equity at {debt_to_equity:.2f}")

    pe = metrics.get("pe")
    forward_pe = metrics.get("forwardPE")
    if (
        isinstance(pe, (int, float))
        and isinstance(forward_pe, (int, float))
        and min(pe, forward_pe) > 0
    ):
        if forward_pe < pe:
            score += 6
            bullish.append("Forward P/E is below trailing P/E")
        elif forward_pe > pe * 1.2:
            score -= 6
            bearish.append("Forward P/E is materially above trailing P/E")

    price_change_3m = metrics.get("priceChange3m")
    if isinstance(price_change_3m, (int, float)):
        if price_change_3m >= 10:
            score += 12
            bullish.append(f"Strong 3-month momentum at +{price_change_3m:.1f}%")
        elif price_change_3m > 0:
            score += 5
            bullish.append(f"Positive 3-month momentum at +{price_change_3m:.1f}%")
        elif price_change_3m <= -10:
            score -= 12
            bearish.append(f"Weak 3-month momentum at {price_change_3m:.1f}%")
        elif price_change_3m < 0:
            score -= 5
            bearish.append(f"Negative 3-month momentum at {price_change_3m:.1f}%")

    moving_average_signal = metrics.get("movingAverageSignal")
    sma_20 = metrics.get("sma20")
    sma_50 = metrics.get("sma50")
    if moving_average_signal == "Bullish":
        score += 10
        bullish.append(
            f"Moving averages are bullish with SMA20 at {sma_20:.2f} above SMA50 at {sma_50:.2f}"
        )
    elif moving_average_signal == "Bearish":
        score -= 10
        bearish.append(
            f"Moving averages are bearish with SMA20 at {sma_20:.2f} below SMA50 at {sma_50:.2f}"
        )

    price_change_1m = metrics.get("priceChange1m")
    if isinstance(price_change_1m, (int, float)):
        if price_change_1m >= 4:
            score += 4
        elif price_change_1m <= -4:
            score -= 4

    overall_sentiment = news_analysis.get("overallSentiment", "Neutral")
    if overall_sentiment == "Positive":
        score += 10
        bullish.append(
            f"Recent news flow is positive across {len(news_analysis.get('articles', []))} articles"
        )
    elif overall_sentiment == "Negative":
        score -= 10
        bearish.append(
            f"Recent news flow is negative across {len(news_analysis.get('articles', []))} articles"
        )

    dividend_yield = metrics.get("dividendYield")
    if isinstance(dividend_yield, (int, float)) and dividend_yield >= 0.02:
        score += 4
        bullish.append(
            f"Dividend yield of {dividend_yield * 100:.2f}% supports shareholder returns"
        )

    beta = metrics.get("beta")
    if isinstance(beta, (int, float)) and beta >= 1.7:
        score -= 4
        bearish.append(f"High beta of {beta:.2f} increases volatility risk")

    score = max(0, min(100, score))
    view = "BUY" if score >= 65 else "SELL" if score <= 35 else "HOLD"
    confidence = max(45, min(92, round(45 + abs(score - 50) * 1.2)))

    summary_lines = [
        "Outlook",
        f"{payload.get('name', stock_info.get('name', payload.get('symbol')))} currently scores {score}/100 in the local Python AI engine, which results in a {view} view with {confidence}% confidence.",
        "",
        "Drivers",
        *(
            f"- {item}"
            for item in (
                bullish[:3]
                or ["No strong bullish drivers were detected from the available data."]
            )
        ),
        "",
        "Risks",
        *(
            f"- {item}"
            for item in (
                bearish[:3]
                or ["No major risk signal stood out in the current dataset."]
            )
        ),
        "",
        f"AI View: {view}",
    ]

    return {
        "stock": payload["symbol"],
        "score": score,
        "confidence": confidence,
        "view": view,
        "summary": "\n".join(summary_lines),
        "bullishFactors": bullish,
        "bearishFactors": bearish,
        "meta": {
            "price": stock_info.get("price"),
            "dailyChange": stock_info.get("change"),
            "newsSentiment": overall_sentiment,
            "articleCount": len(news_analysis.get("articles", [])),
            "trend": get_trend_label(metrics),
        },
    }


def build_ipo_advisor_payload(request: IpoAdvisorRequest) -> dict:
    if request.issuePrice is None or request.issuePrice <= 0:
        raise ValueError("Issue price is required for IPO analysis")

    issue_price = request.issuePrice
    ipo_pe = None
    if request.eps is not None and request.eps > 0:
        ipo_pe = round(issue_price / request.eps, 2)

    benchmark_pe = request.peerPe if request.peerPe is not None else request.industryPe
    valuation_gap_pct = None
    if ipo_pe is not None and benchmark_pe is not None and benchmark_pe > 0:
        valuation_gap_pct = round(((ipo_pe - benchmark_pe) / benchmark_pe) * 100, 2)

    implied_listing_price = None
    if request.expectedListingPrice is not None and request.expectedListingPrice > 0:
        implied_listing_price = request.expectedListingPrice
    elif request.gmp is not None:
        implied_listing_price = issue_price + request.gmp

    expected_listing_gain_pct = None
    if implied_listing_price is not None and issue_price > 0:
        expected_listing_gain_pct = round(
            ((implied_listing_price - issue_price) / issue_price) * 100, 2
        )

    issue_size_to_market_cap_pct = None
    if (
        request.issueSizeCr is not None
        and request.postIssueMarketCapCr is not None
        and request.postIssueMarketCapCr > 0
    ):
        issue_size_to_market_cap_pct = round(
            (request.issueSizeCr / request.postIssueMarketCapCr) * 100,
            2,
        )

    weighted_subscription = None
    subscription_inputs = [
        request.qibSubscription,
        request.hniSubscription,
        request.retailSubscription,
    ]
    if all(value is not None for value in subscription_inputs):
        weighted_subscription = round(
            (request.qibSubscription or 0) * 0.5
            + (request.hniSubscription or 0) * 0.3
            + (request.retailSubscription or 0) * 0.2,
            2,
        )

    score = 50
    signals = []

    def add_signal(signal_type: str, impact: int, message: str):
        nonlocal score
        signals.append({"type": signal_type, "impact": impact, "message": message})
        score += impact

    if expected_listing_gain_pct is not None:
        if expected_listing_gain_pct >= 20:
            add_signal(
                "positive",
                18,
                f"Implied listing gain of {expected_listing_gain_pct:.1f}% is strong for a listing-gain strategy",
            )
        elif expected_listing_gain_pct >= 10:
            add_signal(
                "positive",
                10,
                f"Implied listing gain of {expected_listing_gain_pct:.1f}% is healthy",
            )
        elif expected_listing_gain_pct > 0:
            add_signal(
                "neutral",
                4,
                f"Implied listing gain of {expected_listing_gain_pct:.1f}% is positive but not exceptional",
            )
        else:
            add_signal(
                "negative",
                -18,
                f"Implied listing gain of {expected_listing_gain_pct:.1f}% is weak or negative",
            )
    else:
        add_signal(
            "warning",
            0,
            "No GMP or expected listing price provided, so listing-gain visibility is limited",
        )

    if valuation_gap_pct is not None:
        if valuation_gap_pct <= -10:
            add_signal(
                "positive",
                12,
                f"IPO valuation is at a {abs(valuation_gap_pct):.1f}% discount to the peer benchmark P/E",
            )
        elif valuation_gap_pct <= 10:
            add_signal(
                "positive",
                6,
                f"IPO valuation is broadly in line with peers at {valuation_gap_pct:.1f}% versus benchmark P/E",
            )
        elif valuation_gap_pct <= 25:
            add_signal(
                "warning",
                -4,
                f"IPO comes at a {valuation_gap_pct:.1f}% premium to peer benchmark P/E",
            )
        else:
            add_signal(
                "negative",
                -12,
                f"IPO valuation is stretched at a {valuation_gap_pct:.1f}% premium to peer benchmark P/E",
            )
    elif ipo_pe is not None:
        add_signal(
            "warning",
            0,
            "IPO P/E is available, but peer or industry P/E benchmark is missing",
        )
    else:
        add_signal(
            "warning",
            0,
            "EPS is missing, so P/E-based valuation analysis is unavailable",
        )

    if request.roe is not None:
        if request.roe >= 18:
            add_signal(
                "positive",
                8,
                f"ROE of {request.roe:.1f}% supports strong capital efficiency",
            )
        elif request.roe >= 12:
            add_signal("positive", 4, f"ROE of {request.roe:.1f}% is respectable")
        elif request.roe < 8:
            add_signal(
                "negative",
                -7,
                f"ROE of {request.roe:.1f}% is weak for an IPO asking public capital",
            )
        else:
            add_signal("neutral", 0, f"ROE of {request.roe:.1f}% is average")

    if request.roce is not None:
        if request.roce >= 18:
            add_signal(
                "positive",
                8,
                f"ROCE of {request.roce:.1f}% indicates efficient use of total capital",
            )
        elif request.roce >= 12:
            add_signal("positive", 4, f"ROCE of {request.roce:.1f}% is satisfactory")
        elif request.roce < 10:
            add_signal(
                "negative",
                -6,
                f"ROCE of {request.roce:.1f}% is below comfort for quick listing-gain conviction",
            )
        else:
            add_signal("neutral", 0, f"ROCE of {request.roce:.1f}% is moderate")

    if weighted_subscription is not None:
        if weighted_subscription >= 25:
            add_signal(
                "positive",
                16,
                f"Weighted subscription of {weighted_subscription:.1f}x suggests very strong listing demand",
            )
        elif weighted_subscription >= 10:
            add_signal(
                "positive",
                10,
                f"Weighted subscription of {weighted_subscription:.1f}x suggests healthy demand",
            )
        elif weighted_subscription >= 3:
            add_signal(
                "neutral",
                2,
                f"Weighted subscription of {weighted_subscription:.1f}x is decent but not euphoric",
            )
        else:
            add_signal(
                "negative",
                -10,
                f"Weighted subscription of only {weighted_subscription:.1f}x suggests weak demand support",
            )

    if request.qibSubscription is not None:
        if request.qibSubscription >= 15:
            add_signal(
                "positive",
                8,
                f"QIB demand at {request.qibSubscription:.1f}x adds institutional support",
            )
        elif request.qibSubscription < 3:
            add_signal(
                "negative",
                -8,
                f"QIB demand at {request.qibSubscription:.1f}x is too soft for a high-conviction listing trade",
            )

    if request.hniSubscription is not None:
        if request.hniSubscription >= 10:
            add_signal(
                "positive",
                5,
                f"HNI demand at {request.hniSubscription:.1f}x supports listing momentum",
            )
        elif request.hniSubscription < 2:
            add_signal(
                "negative",
                -4,
                f"HNI demand at {request.hniSubscription:.1f}x is subdued",
            )

    if request.retailSubscription is not None:
        if request.retailSubscription >= 5:
            add_signal(
                "positive",
                4,
                f"Retail demand at {request.retailSubscription:.1f}x shows broad participation",
            )
        elif request.retailSubscription < 1.5:
            add_signal(
                "negative",
                -3,
                f"Retail demand at {request.retailSubscription:.1f}x is underwhelming",
            )

    if issue_size_to_market_cap_pct is not None:
        if issue_size_to_market_cap_pct <= 15:
            add_signal(
                "positive",
                4,
                f"Issue size is contained at {issue_size_to_market_cap_pct:.1f}% of post-issue market cap",
            )
        elif issue_size_to_market_cap_pct <= 30:
            add_signal(
                "warning",
                -3,
                f"Issue size is meaningful at {issue_size_to_market_cap_pct:.1f}% of post-issue market cap",
            )
        else:
            add_signal(
                "negative",
                -8,
                f"Issue size is heavy at {issue_size_to_market_cap_pct:.1f}% of post-issue market cap",
            )

    if request.issueSizeCr is not None:
        if request.issueSizeCr >= 5000:
            add_signal(
                "warning",
                -4,
                f"Large issue size of Rs {request.issueSizeCr:.0f} Cr may increase supply pressure on listing",
            )
        elif request.issueSizeCr <= 1000:
            add_signal(
                "positive",
                2,
                f"Compact issue size of Rs {request.issueSizeCr:.0f} Cr can support scarcity value on debut",
            )

    if request.freshIssuePct is not None:
        if request.freshIssuePct >= 70:
            add_signal(
                "positive",
                5,
                f"Fresh issue portion of {request.freshIssuePct:.1f}% suggests more capital is going into the business",
            )
        elif request.freshIssuePct < 40:
            add_signal(
                "warning",
                -2,
                f"Fresh issue portion of only {request.freshIssuePct:.1f}% limits balance-sheet improvement",
            )

    if request.ofsPct is not None:
        if request.ofsPct >= 60:
            add_signal(
                "warning",
                -5,
                f"OFS portion of {request.ofsPct:.1f}% indicates strong promoter/shareholder exit component",
            )
        elif request.ofsPct <= 20:
            add_signal(
                "positive",
                2,
                f"Low OFS portion of {request.ofsPct:.1f}% reduces perceived exit overhang",
            )

    if request.profitGrowth is not None:
        if request.profitGrowth >= 20:
            add_signal(
                "positive",
                6,
                f"Profit growth of {request.profitGrowth:.1f}% strengthens listing narrative",
            )
        elif request.profitGrowth < 0:
            add_signal(
                "negative",
                -8,
                f"Negative profit growth of {request.profitGrowth:.1f}% hurts near-term enthusiasm",
            )

    growth, label = request.revenueGrowth, "Revenue"
    if growth is None:
        growth, label = request.totalIncomeGrowth, "Total income"
    if growth is not None:
        if growth >= 15:
            add_signal(
                "positive",
                4,
                f"{label} growth of {growth:.1f}% supports the growth outlook",
            )
        elif growth < 5:
            add_signal(
                "warning",
                -3,
                f"{label} growth of {growth:.1f}% is below the model's 5% threshold",
            )

    if request.debtToEquity is not None and request.debtToEquity >= 0:
        if request.debtToEquity <= 0.5:
            add_signal(
                "positive",
                5,
                f"Debt-to-equity of {request.debtToEquity:.2f} is comfortable",
            )
        elif request.debtToEquity >= 1.2:
            add_signal(
                "negative",
                -7,
                f"Debt-to-equity of {request.debtToEquity:.2f} is elevated",
            )

    score = max(0, min(100, score))
    confidence = max(
        50, min(94, 50 + len([s for s in signals if s["impact"] != 0]) * 3)
    )

    if not any(signal["impact"] for signal in signals):
        verdict = "Insufficient data"
        confidence = 0
    elif score >= 80:
        verdict = "Apply Aggressively"
    elif score >= 65:
        verdict = "Apply for Listing Gain"
    elif score >= 50:
        verdict = "Apply Selectively"
    else:
        verdict = "Avoid for Listing Gain"

    positives = [signal["message"] for signal in signals if signal["impact"] > 0][:4]
    risks = [signal["message"] for signal in signals if signal["impact"] < 0][:4]
    watchouts = [signal["message"] for signal in signals if signal["impact"] == 0][:3]

    summary = (
        f"{request.companyName} scores {score}/100 for a listing-gain-only IPO approach. "
        f"The model view is {verdict}. "
        f"{'Expected listing gain is estimated at ' + str(expected_listing_gain_pct) + '%. ' if expected_listing_gain_pct is not None else ''}"
        f"{'Valuation is ' + ('rich' if valuation_gap_pct is not None and valuation_gap_pct > 10 else 'reasonable') + ' against peers. ' if valuation_gap_pct is not None else ''}"
        "This model focuses on listing performance."
    )

    return {
        "companyName": request.companyName,
        "strategy": "Listing gain only",
        "verdict": verdict,
        "score": score,
        "confidence": confidence,
        "summary": summary,
        "signals": signals,
        "positives": positives,
        "risks": risks,
        "watchouts": watchouts,
        "metrics": {
            "issuePrice": issue_price,
            "expectedListingPrice": round(implied_listing_price, 2)
            if implied_listing_price is not None
            else None,
            "gmp": request.gmp,
            "expectedListingGainPct": expected_listing_gain_pct,
            "eps": request.eps,
            "ipoPe": ipo_pe,
            "peerPe": request.peerPe,
            "industryPe": request.industryPe,
            "valuationGapPct": valuation_gap_pct,
            "roe": request.roe,
            "roce": request.roce,
            "revenueGrowth": request.revenueGrowth,
            "totalIncomeGrowth": request.totalIncomeGrowth,
            "profitGrowth": request.profitGrowth,
            "debtToEquity": request.debtToEquity,
            "issueSizeCr": request.issueSizeCr,
            "postIssueMarketCapCr": request.postIssueMarketCapCr,
            "issueSizeToMarketCapPct": issue_size_to_market_cap_pct,
            "freshIssuePct": request.freshIssuePct,
            "ofsPct": request.ofsPct,
            "qibSubscription": request.qibSubscription,
            "hniSubscription": request.hniSubscription,
            "retailSubscription": request.retailSubscription,
            "weightedSubscription": weighted_subscription,
        },
    }


def fetch_text_url(url: str) -> str:
    request = Request(
        url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0 Safari/537.36"
            )
        },
    )
    with urlopen(request, timeout=5) as response:
        return response.read().decode("utf-8", errors="ignore")


def strip_html(html: str) -> str:
    if not html.strip():
        return ""
    document = html_parser.fromstring(html)
    nodes = document.xpath(
        "//text()[not(ancestor::script or ancestor::style or ancestor::noscript)]"
    )
    return "\n".join(text.strip() for text in nodes if text.strip())


def slugify_company_name(value: str) -> str:
    normalized = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    normalized = re.sub(r"-{2,}", "-", normalized)
    normalized = re.sub(r"-ipo(?:-\d{4})?$", "", normalized)
    return re.sub(r"-(?:limited|ltd)$", "", normalized)


def extract_first_number(value: str) -> float | None:
    match = re.search(r"-?\d[\d,]*(?:\.\d+)?", value or "")
    if not match:
        return None
    return float(match.group(0).replace(",", ""))


def extract_last_number(value: str) -> float | None:
    matches = re.findall(r"-?\d[\d,]*(?:\.\d+)?", value or "")
    if not matches:
        return None
    return float(matches[-1].replace(",", ""))


def extract_percent(value: str) -> float | None:
    match = re.search(r"(-?\d[\d,]*(?:\.\d+)?)\s*%", value or "")
    if not match:
        return None
    return float(match.group(1).replace(",", ""))


def find_value_after_label(text: str, label: str) -> str | None:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    for index, line in enumerate(lines):
        if line.lower() == label.lower():
            for candidate in lines[index + 1 : index + 4]:
                if candidate and candidate.lower() != label.lower():
                    return candidate
    pattern = rf"{re.escape(label)}\s*([^\n]+)"
    match = re.search(pattern, text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return None


def find_subscription_value(text: str, labels: list[str]) -> float | None:
    # Match the subscription multiple, avoiding reservation percentages and dates.
    category = "|".join(re.escape(label) for label in labels)
    match = re.search(
        rf"\b(?:{category})\b[^\d%]{{0,45}}(\d[\d,.]*)\s*[x×]", text, re.IGNORECASE
    )
    return extract_first_number(match[1]) if match else None


def find_gmp_value(text: str) -> float | None:
    current = find_value_after_label(text, "Current GMP")
    if current:
        return extract_first_number(current)
    match = re.search(
        r"(?:^GMP\s*|premium of )₹\s*(-?[\d,]+(?:\.\d+)?)",
        text,
        re.IGNORECASE | re.MULTILINE,
    )
    return extract_first_number(match[1]) if match else None


def parse_financial_table(tables: list[pd.DataFrame]) -> dict[str, float | None]:
    growth = {"revenueGrowth": None, "totalIncomeGrowth": None, "profitGrowth": None}
    for table in tables:
        columns = {str(column).lower().strip(): column for column in table.columns}
        revenue = columns.get("revenue", columns.get("total income"))
        if revenue is None or "pat" not in columns:
            continue
        # Compare full fiscal years, excluding partial reporting periods.
        if "period ended" in columns:
            years = (
                table[columns["period ended"]]
                .astype(str)
                .str.extract(r"^FY\s*(\d{4})$", expand=False)
            )
            table = table.loc[years.dropna().sort_values().index]
        if len(table) >= 2:
            metric = "revenueGrowth" if "revenue" in columns else "totalIncomeGrowth"
            for key, column in ((metric, revenue), ("profitGrowth", columns["pat"])):
                previous, latest = (
                    extract_first_number(str(value)) for value in table[column].tail(2)
                )
                if previous is not None and previous > 0 and latest is not None:
                    growth[key] = round((latest / previous - 1) * 100, 2)
        break
    return growth


def parse_peer_pe(tables: list[pd.DataFrame], issuer: str) -> float | None:
    for table in tables:
        columns = [str(column).strip().lower() for column in table.columns]
        if "p/e" in columns and "company" in columns:
            pe_col = table.columns[columns.index("p/e")]
            company_col = table.columns[columns.index("company")]
            peer_values = []
            for _, row in table.iterrows():
                company_name = str(row[company_col]).strip().lower()
                if (
                    company_name in {"", "nan"}
                    or "ipo" in company_name
                    or slugify_company_name(company_name) == issuer
                ):
                    continue
                pe_value = extract_first_number(str(row[pe_col]))
                if pe_value is not None and pe_value > 0:
                    peer_values.append(pe_value)
            if peer_values:
                return round(float(np.median(peer_values)), 2)
    return None


def load_ipo_page(company_name: str) -> tuple[str, str]:
    current_year = datetime.now(UTC).year
    slug = slugify_company_name(company_name)
    if not slug:
        raise ValueError("Company name unavailable")
    candidates = [
        f"https://ipostation.in/ipo/{slug}-ipo-{current_year}",
        f"https://ipostation.in/ipo/{slug}-ipo-{current_year - 1}",
        f"https://ipostation.in/ipo/{slug}-ipo-{current_year + 1}",
    ]

    for url in candidates:
        try:
            html = fetch_text_url(url)
        except OSError:
            html = ""
        if "Page not found" not in html and "Price Band" in html:
            return url, html

    query = quote_plus(f'site:ipostation.in/ipo "{company_name}" IPO')
    search_html = fetch_text_url(f"https://html.duckduckgo.com/html/?q={query}")
    matches = re.findall(r'href="(https://ipostation\.in/ipo/[^"]+)"', search_html)
    for url in matches:
        if re.fullmatch(
            rf"https://ipostation\.in/ipo/{re.escape(slug)}(?:-limited|-ltd)?-ipo(?:-\d{{4}})?/?",
            url,
        ):
            return url, fetch_text_url(url)

    raise ValueError(f"Could not find a matching IPO page online for {company_name}")


def fetch_ipo_data_by_company_name(company_name: str) -> dict:
    source_url, html = load_ipo_page(company_name)
    text = strip_html(html)

    price_band_text = find_value_after_label(text, "Price Band")
    issue_size_text = find_value_after_label(text, "Issue Size")
    fresh_issue_text = find_value_after_label(text, "Fresh Issue")
    ofs_text = find_value_after_label(text, "OFS")
    post_issue_market_cap_text = find_value_after_label(text, "Market Cap")
    roe_text = find_value_after_label(text, "RoE")
    roce_text = find_value_after_label(text, "RoCE")
    debt_equity_text = find_value_after_label(text, "Debt / Equity")
    eps_post_text = find_value_after_label(text, "EPS (post-issue)")
    eps_pre_text = find_value_after_label(text, "EPS (pre-issue)")

    issue_price = extract_last_number((price_band_text or "").replace("-", " "))
    fresh_issue = extract_first_number(fresh_issue_text or "")
    ofs = extract_first_number(ofs_text or "")
    issue_size = extract_first_number(issue_size_text or "")
    post_issue_market_cap = extract_first_number(post_issue_market_cap_text or "")
    roe = extract_percent(roe_text or "") or extract_first_number(roe_text or "")
    roce = extract_percent(roce_text or "") or extract_first_number(roce_text or "")
    debt_to_equity = extract_first_number(debt_equity_text or "")
    eps = extract_first_number(eps_post_text or "") or extract_first_number(
        eps_pre_text or ""
    )
    qib = find_subscription_value(text, ["qib"])
    hni = find_subscription_value(text, ["nii", "hni", "snii", "bnii"])
    retail = find_subscription_value(text, ["retail", "rii"])
    gmp = find_gmp_value(text)
    try:
        tables = pd.read_html(StringIO(html), flavor="lxml")
    except ValueError:
        tables = []
    revenue_profit_growth = parse_financial_table(tables)
    peer_pe = parse_peer_pe(tables, slugify_company_name(company_name))

    fresh_issue_pct = None
    ofs_pct = None
    total_issue_components = None
    if fresh_issue is not None and ofs is not None:
        total_issue_components = fresh_issue + ofs
        if total_issue_components > 0:
            fresh_issue_pct = round((fresh_issue / total_issue_components) * 100, 2)
            ofs_pct = round((ofs / total_issue_components) * 100, 2)

    if not issue_price or issue_price < 0:
        raise ValueError("Issue price unavailable")

    return {
        "companyName": company_name,
        "issuePrice": issue_price,
        "gmp": gmp,
        "eps": eps,
        "peerPe": peer_pe,
        "industryPe": None,
        "roe": roe,
        "roce": roce,
        **revenue_profit_growth,
        "debtToEquity": debt_to_equity,
        "issueSizeCr": issue_size,
        "postIssueMarketCapCr": post_issue_market_cap,
        "freshIssuePct": fresh_issue_pct,
        "ofsPct": ofs_pct,
        "qibSubscription": qib,
        "hniSubscription": hni,
        "retailSubscription": retail,
        "sourceUrl": source_url,
        "sourceDomain": "ipostation.in",
        "fetchedAt": datetime.now(UTC).isoformat(),
    }


def normalize_news(items: list[dict]) -> list[dict]:
    """Yahoo's ticker and search feeds use different schemas."""
    articles = {}
    for item in items:
        content = item.get("content") or item
        url = (content.get("canonicalUrl") or {}).get("url") or content.get("link")
        title = content.get("title")
        if not title or not url or not url.startswith(("https://", "http://")):
            continue
        published = content.get("pubDate") or content.get("displayTime")
        if not published and content.get("providerPublishTime"):
            published = datetime.fromtimestamp(
                content["providerPublishTime"], UTC
            ).isoformat()
        images = (content.get("thumbnail") or {}).get("resolutions") or []
        thumbnail = next(
            (
                i["url"]
                for i in reversed(images)
                if i.get("url", "").startswith("https://")
            ),
            None,
        )
        articles[url] = {
            "title": title,
            "description": content.get("summary") or content.get("description") or "",
            "url": url,
            "publishedAt": published,
            "provider": (content.get("provider") or {}).get("displayName")
            or content.get("publisher"),
            "thumbnail": thumbnail,
        }
    return list(articles.values())


@cached(TTLCache(maxsize=128, ttl=60), condition=Condition())
def _news_feed(symbol: str) -> list[dict]:
    try:
        articles = normalize_news(yf.Ticker(symbol).news or [])
    except PROVIDER_ERRORS:
        articles = []
    if not articles:
        articles = normalize_news(
            yf.Search(symbol, max_results=1, news_count=10, timeout=8).news or []
        )
    return articles


def extract_yahoo_news_articles(symbol: str, limit: int = 8) -> list[dict]:
    return _news_feed(vendor_symbol(symbol))[: max(1, min(limit, 10))]


def calculate_max_drawdown(equity_curve: pd.Series) -> float:
    if equity_curve.empty:
        return 0.0
    rolling_peak = equity_curve.cummax()
    drawdown = (equity_curve / rolling_peak) - 1
    return float(drawdown.min())


def compute_rsi(close_series: pd.Series, window: int = 14) -> pd.Series:
    delta = close_series.diff()
    gains = delta.clip(lower=0)
    losses = -delta.clip(upper=0)
    avg_gain = gains.rolling(window).mean()
    avg_loss = losses.rolling(window).mean()
    rs = avg_gain / avg_loss.replace(0, np.nan)
    rsi = 100 - (100 / (1 + rs))
    return rsi.mask((avg_loss == 0) & (avg_gain > 0), 100).fillna(50)


def run_moving_average_backtest(hist: pd.DataFrame) -> dict:
    """Backtest a trend-following strategy with SMA and RSI confirmation."""
    if hist.empty or "Close" not in hist.columns:
        return {"error": "No historical data available for backtesting"}

    prices = hist.loc[
        np.isfinite(hist["Close"]) & (hist["Close"] > 0), ["Close"]
    ].copy()
    if len(prices) < 80:
        return {"error": "Not enough historical data for backtesting"}

    risk_pct = 0.08
    reward_pct = risk_pct * 3

    prices["sma20"] = prices["Close"].rolling(20).mean()
    prices["sma50"] = prices["Close"].rolling(50).mean()
    prices["rsi14"] = compute_rsi(prices["Close"])
    prices["trendSignal"] = (
        (prices["Close"] > prices["sma20"])
        & (prices["sma20"] > prices["sma50"])
        & (prices["rsi14"] >= 50)
        & (prices["rsi14"] <= 70)
    )
    prices["dailyReturn"] = prices["Close"].pct_change().fillna(0.0)

    positions = []
    trades = []
    in_position = False
    entry = None
    entry_price = 0.0
    peak_price = 0.0

    for idx, row in prices.iterrows():
        close_price = float(row["Close"])
        bullish_setup = bool(row["trendSignal"]) and pd.notna(row["sma50"])
        bearish_exit = (
            pd.notna(row["sma20"]) and close_price < float(row["sma20"])
        ) or row["rsi14"] < 45

        if not in_position and bullish_setup:
            in_position = True
            entry_price = close_price
            peak_price = close_price
            entry = {
                "entryTimestamp": idx,
                "entryDate": str(idx.date()),
                "entryPrice": round(entry_price, 6),
                "entryRsi": round(float(row["rsi14"]), 2),
                "entrySignal": "Trend + RSI confirmation",
            }
        elif in_position:
            peak_price = max(peak_price, close_price)
            trailing_stop_hit = close_price <= peak_price * (1 - risk_pct)
            take_profit_hit = close_price >= entry_price * (1 + reward_pct)

            if bearish_exit or trailing_stop_hit or take_profit_hit:
                exit_reason = "SMA20 breakdown / RSI weakness"
                if trailing_stop_hit:
                    exit_reason = "1:3 risk-reward trailing stop"
                elif take_profit_hit:
                    exit_reason = "1:3 risk-reward take profit"

                trade_return = ((close_price - entry_price) / entry_price) * 100
                trades.append(
                    {
                        **{
                            key: value
                            for key, value in entry.items()
                            if key != "entryTimestamp"
                        },
                        "exitDate": str(idx.date()),
                        "exitPrice": round(close_price, 6),
                        "returnPercent": round(trade_return, 2),
                        "exitRsi": round(float(row["rsi14"]), 2),
                        "exitReason": exit_reason,
                        "holdingDays": int((idx - entry["entryTimestamp"]).days),
                    }
                )
                in_position = False
                entry = None
                entry_price = 0.0
                peak_price = 0.0

        positions.append(1 if in_position else 0)

    prices["position"] = pd.Series(positions, index=prices.index, dtype=float)
    prices["strategyReturn"] = (
        prices["position"].shift(1).fillna(0.0) * prices["dailyReturn"]
    )
    prices["equityCurve"] = (1 + prices["strategyReturn"]).cumprod()
    prices["buyHoldCurve"] = (1 + prices["dailyReturn"]).cumprod()
    prices["positionChange"] = prices["position"].diff().fillna(prices["position"])

    if in_position and entry is not None:
        final_close = float(prices["Close"].iloc[-1])
        trade_return = ((final_close - entry_price) / entry_price) * 100
        trades.append(
            {
                **{
                    key: value
                    for key, value in entry.items()
                    if key != "entryTimestamp"
                },
                "exitDate": "Open",
                "exitPrice": round(final_close, 6),
                "returnPercent": round(trade_return, 2),
                "exitRsi": round(float(prices["rsi14"].iloc[-1]), 2),
                "exitReason": "Position still open",
                "holdingDays": int((prices.index[-1] - entry["entryTimestamp"]).days),
            }
        )

    completed_trades = [trade for trade in trades if trade["exitDate"] != "Open"]
    wins = [trade for trade in completed_trades if trade["returnPercent"] > 0]
    exposure_days = int(prices["position"].sum())
    avg_trade = (
        float(np.mean([trade["returnPercent"] for trade in completed_trades]))
        if completed_trades
        else 0.0
    )
    best_trade = float(
        max((trade["returnPercent"] for trade in completed_trades), default=0.0)
    )
    worst_trade = float(
        min((trade["returnPercent"] for trade in completed_trades), default=0.0)
    )
    current_signal = (
        "Bullish"
        if bool(prices["trendSignal"].iloc[-1])
        else "Bearish"
        if (
            pd.notna(prices["sma20"].iloc[-1])
            and pd.notna(prices["sma50"].iloc[-1])
            and float(prices["Close"].iloc[-1])
            < float(prices["sma20"].iloc[-1])
            < float(prices["sma50"].iloc[-1])
        )
        else "Neutral"
    )

    return {
        "strategy": "SMA20/SMA50 + RSI momentum filter with stop-loss/take-profit",
        "rules": [
            "Enter long when price > SMA20 > SMA50 and RSI14 is between 50 and 70.",
            "Use a 1:3 risk-reward framework with an 8% trailing stop and a 24% take-profit target.",
            "Exit when price closes below SMA20, RSI14 drops below 45, the trailing stop is hit, or the take-profit target is reached.",
            "Stay in cash when trend and momentum conditions are not aligned.",
        ],
        "periodStart": str(prices.index[0].date()),
        "periodEnd": str(prices.index[-1].date()),
        "signals": {
            "currentSignal": current_signal,
            "buySignals": int((prices["positionChange"] > 0).sum()),
            "sellSignals": int((prices["positionChange"] < 0).sum()),
        },
        "metrics": {
            "totalReturnPercent": round((prices["equityCurve"].iloc[-1] - 1) * 100, 2),
            "buyHoldReturnPercent": round(
                (prices["buyHoldCurve"].iloc[-1] - 1) * 100, 2
            ),
            "maxDrawdownPercent": round(
                calculate_max_drawdown(prices["equityCurve"]) * 100, 2
            ),
            "winRatePercent": round((len(wins) / len(completed_trades)) * 100, 2)
            if completed_trades
            else 0.0,
            "tradeCount": len(trades),
            "exposurePercent": round((exposure_days / len(prices)) * 100, 2),
            "avgTradeReturnPercent": round(avg_trade, 2),
            "bestTradePercent": round(best_trade, 2),
            "worstTradePercent": round(worst_trade, 2),
        },
        "latest": {
            "close": round(float(prices["Close"].iloc[-1]), 6),
            "sma20": round(float(prices["sma20"].iloc[-1]), 6)
            if pd.notna(prices["sma20"].iloc[-1])
            else None,
            "sma50": round(float(prices["sma50"].iloc[-1]), 6)
            if pd.notna(prices["sma50"].iloc[-1])
            else None,
            "rsi14": round(float(prices["rsi14"].iloc[-1]), 2)
            if pd.notna(prices["rsi14"].iloc[-1])
            else None,
        },
        "trades": trades[-8:],
    }


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def parse_symbols(symbols: str, limit: int) -> list[str]:
    values = list(
        dict.fromkeys(s.strip().upper() for s in symbols.split(",") if s.strip())
    )
    if not values or any(not re.fullmatch(r"[\w^][\w.^&=-]{0,31}", s) for s in values):
        raise fastapi.HTTPException(
            status_code=422, detail="Enter valid ticker symbols."
        )
    return values[:limit]


@cached(TTLCache(maxsize=128, ttl=45), condition=Condition())
def quote_info(symbol: str) -> dict:
    if symbol in MARKETS:
        quote, _ = intraday(symbol)
        return {
            "longName": quote["name"],
            "currency": quote["currency"],
            "regularMarketPrice": quote["price"],
            "previousClose": quote["previousClose"],
            "regularMarketChangePercent": quote["change"],
            "open": quote["open"],
            "dayHigh": quote["high"],
            "dayLow": quote["low"],
            "volume": quote["volume"],
            "sector": "Commodity" if symbol in {"XAUUSD", "USOIL"} else "Forex",
        }
    info = yf.Ticker(symbol).info
    if not info or not (
        info.get("regularMarketPrice")
        or info.get("currentPrice")
        or info.get("longName")
    ):
        raise ValueError("Quote unavailable")
    return info


@cached(TTLCache(maxsize=128, ttl=300), condition=Condition())
def balance_for(symbol: str) -> pd.DataFrame:
    if symbol in MARKETS:
        return pd.DataFrame()
    return yf.Ticker(symbol).balance_sheet


@cached(TTLCache(maxsize=128, ttl=55), condition=Condition())
def year_for(symbol: str) -> pd.DataFrame:
    if symbol in COMMODITIES:
        return commodity_history(symbol, "1y")
    return get_one_year_history(yf.Ticker(vendor_symbol(symbol)))


def commodity_history(symbol: str, period: str) -> pd.DataFrame:
    bars = commodities.daily(symbol)
    if period == "5d":
        return bars.tail(5)
    months = {"1mo": 1, "3mo": 3, "6mo": 6, "1y": 12}
    if period not in months:
        raise ValueError("Unsupported commodity period")
    return bars.loc[bars.index[-1] - pd.DateOffset(months=months[period]) :]


def commodity_intraday(symbol: str) -> tuple[pd.DataFrame, dict]:
    bars = commodities.minutes(symbol)
    day = bars.index[-1].normalize()
    meta = {
        "currency": "USD",
        "exchangeTimezoneName": "UTC",
        "fullExchangeName": "Biquote",
        "previousClose": bars.attrs.get("previousClose"),
        "regularMarketDayHigh": float(bars["High"].max()),
        "regularMarketDayLow": float(bars["Low"].min()),
    }
    try:
        history = year_for(symbol)
    except PROVIDER_ERRORS:
        return bars, meta
    previous = history.loc[history.index < day, "Close"]
    if not previous.empty:
        meta["previousClose"] = float(previous.iloc[-1])
    if history.index[0] <= day - pd.Timedelta(weeks=51):
        meta["fiftyTwoWeekHigh"] = float(max(bars["High"].max(), history["High"].max()))
        meta["fiftyTwoWeekLow"] = float(min(bars["Low"].min(), history["Low"].min()))
    return bars, meta


@cached(TTLCache(maxsize=128, ttl=45), condition=Condition())
def intraday(symbol: str) -> tuple[dict, pd.DataFrame]:
    """Use one chart response for the quote, sparkline and one-day chart."""
    if symbol in COMMODITIES:
        hist, meta = commodity_intraday(symbol)
    else:
        ticker = yf.Ticker(vendor_symbol(symbol))
        hist = ticker.history(
            period="1d", interval="1m", auto_adjust=False, timeout=8
        ).dropna(subset=["Close"])
        meta = ticker.history_metadata
    if hist.empty:
        raise ValueError("No intraday prices")
    closes = hist["Close"]
    price = float(safe_get(meta, "regularMarketPrice", closes.iloc[-1]))
    previous = safe_get(meta, "previousClose", safe_get(meta, "chartPreviousClose"))
    as_of = safe_get(meta, "regularMarketTime", hist.index[-1])
    if isinstance(as_of, datetime):
        as_of = as_of.timestamp()
    currency = safe_get(meta, "currency", "")
    sparkline = [round(float(v), 6) for v in closes]
    sparkline[-1] = price
    session = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    return {
        "symbol": symbol,
        "name": MARKETS[symbol][0]
        if symbol in MARKETS
        else meta.get("longName") or meta.get("shortName") or symbol,
        "instrumentNote": instrument_note(symbol),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName") or "",
        "timeZone": meta.get("exchangeTimezoneName"),
        "currency": currency,
        "currencySymbol": get_currency_symbol(currency),
        "price": price,
        "previousClose": previous,
        "change": round((price / previous - 1) * 100, 2) if previous else None,
        "volume": safe_get(meta, "regularMarketVolume"),
        "open": safe_get(hist.iloc[0], "Open"),
        "high": safe_get(meta, "regularMarketDayHigh"),
        "low": safe_get(meta, "regularMarketDayLow"),
        "high52": safe_get(meta, "fiftyTwoWeekHigh"),
        "low52": safe_get(meta, "fiftyTwoWeekLow"),
        "asOf": int(as_of),
        "sessionStart": session.get("start"),
        "sessionEnd": session.get("end"),
        "times": hist.index.strftime("%H:%M").tolist(),
        "sparkline": sparkline,
    }, hist


def market_quote(symbol: str) -> dict:
    try:
        return intraday(symbol)[0]
    except PROVIDER_ERRORS:
        return {"symbol": symbol, "error": "Intraday quote unavailable"}


@app.get("/market")
def market(symbols: str):
    quotes = list(market_workers.map(market_quote, parse_symbols(symbols, 12)))
    if all("error" in quote for quote in quotes):
        raise fastapi.HTTPException(
            status_code=503, detail="Quotes are temporarily unavailable."
        )
    return {"quotes": quotes}


@cached(TTLCache(maxsize=128, ttl=60), condition=Condition())
def _search_stock_sync(query: str) -> dict:
    normalized = re.sub(r"[\s/-]", "", query.upper())
    if normalized in MARKETS or normalized in {"FOREX", "FX"}:
        return {
            "results": [
                {
                    "symbol": symbol,
                    "name": name,
                    "exchange": "Biquote" if symbol in COMMODITIES else vendor,
                    "sector": None,
                    "industry": None,
                    "marketCap": None,
                    "price": None,
                    "change": None,
                    "instrumentNote": instrument_note(symbol),
                }
                for symbol, (name, vendor, _) in MARKETS.items()
                if symbol == normalized or normalized in {"FX", "FOREX"}
            ]
        }
    try:
        matches = yf.Search(query, max_results=8, news_count=0, timeout=8).quotes
    except PROVIDER_ERRORS:
        # The quote service can still respond while autocomplete is offline.
        if not re.fullmatch(r"[\w^][\w.^&=-]{0,31}", query):
            raise
        matches = None
    results = {}
    for match in matches or []:
        symbol = match.get("symbol")
        if not symbol or match.get("quoteType") not in {
            "EQUITY",
            "ETF",
            "INDEX",
            "MUTUALFUND",
        }:
            continue
        results[symbol] = {
            "symbol": symbol,
            "name": match.get("longname") or match.get("shortname") or symbol,
            "sector": match.get("sector"),
            "industry": match.get("industry"),
            "exchange": match.get("exchDisp") or match.get("exchange"),
            "price": None,
            "change": None,
            "marketCap": None,
        }

    # Keep direct ticker lookup for symbols missing from Yahoo autocomplete.
    exact = query.upper()
    if exact in results or (
        not results and re.fullmatch(r"[\w^][\w.^&=-]{0,31}", exact)
    ):
        try:
            info = quote_info(exact)
        except PROVIDER_ERRORS:
            if matches is None:
                raise
            info = {}
        if info:
            currency = safe_get(info, "currency", "USD")
            results = {exact: {}, **results}
            results[exact] = {
                "symbol": exact,
                "name": info.get("longName") or info.get("shortName") or exact,
                "sector": safe_get(info, "sector"),
                "industry": safe_get(info, "industry"),
                "exchange": info.get("fullExchangeName") or info.get("exchange"),
                "marketCap": safe_get(info, "marketCap"),
                "price": safe_get(info, "regularMarketPrice", info.get("currentPrice")),
                "change": safe_get(info, "regularMarketChangePercent"),
                "currency": currency,
                "currencySymbol": get_currency_symbol(currency),
            }
    return {"results": list(results.values())}


@app.get("/search-stock")
def search_stock(query: str):
    query = query.strip()
    if not query or len(query) > 100:
        raise fastapi.HTTPException(
            status_code=422, detail="Enter a ticker or company name."
        )
    try:
        return _search_stock_sync(query)
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503, detail="Search is temporarily unavailable."
        ) from exc


@app.get("/stock-info/{symbol}")
def get_stock_info(symbol: str):
    """Get detailed stock information"""
    try:
        info = quote_info(symbol)
        hist = year_for(symbol)
        range_metrics = compute_52_week_range(hist)

        return {
            "symbol": symbol,
            "name": safe_get(info, "longName", symbol),
            "currency": safe_get(info, "currency", "USD"),
            "currencySymbol": get_currency_symbol(safe_get(info, "currency", "USD")),
            "sector": safe_get(info, "sector", "N/A"),
            "industry": safe_get(info, "industry", "N/A"),
            "description": safe_get(info, "longBusinessSummary", ""),
            "website": safe_get(info, "website", ""),
            "marketCap": safe_get(info, "marketCap"),
            "marketCapFormatted": format_number(safe_get(info, "marketCap")),
            "price": safe_get(info, "regularMarketPrice"),
            "previousClose": safe_get(info, "previousClose"),
            "open": safe_get(info, "open"),
            "dayHigh": safe_get(info, "dayHigh"),
            "dayLow": safe_get(info, "dayLow"),
            "fiftyTwoWeekHigh": range_metrics["high_52w"] if range_metrics else None,
            "fiftyTwoWeekLow": range_metrics["low_52w"] if range_metrics else None,
            "rangePositionPercent": range_metrics["range_position_percent"]
            if range_metrics
            else None,
            "drawdownPercent": range_metrics["drawdown_percent"]
            if range_metrics
            else None,
            "volume": safe_get(info, "volume"),
            "avgVolume": safe_get(info, "averageVolume"),
            "pe": safe_get(info, "trailingPE"),
            "forwardPE": safe_get(info, "forwardPE"),
            "eps": safe_get(info, "trailingEps"),
            "dividend": get_dividend_yield(info),
            "beta": safe_get(info, "beta"),
            "change": safe_get(info, "regularMarketChangePercent"),
        }
    except PROVIDER_ERRORS:
        return {"error": "Market data is temporarily unavailable for this symbol."}


def compare_symbol(symbol: str) -> dict:
    try:
        info = quote_info(symbol)
        hist = year_for(symbol)
        range_metrics = compute_52_week_range(hist)
        balance_sheet = balance_for(symbol)

        revenue = safe_get(info, "totalRevenue")
        net_income = safe_get(info, "netIncomeToCommon")

        roe = get_roe(info, balance_sheet)
        debt_to_equity = get_debt_to_equity(info, balance_sheet)
        dividend_yield = get_dividend_yield(info)

        return {
            "symbol": symbol,
            "instrumentNote": instrument_note(symbol),
            "name": safe_get(info, "longName", symbol),
            "currency": safe_get(info, "currency", "USD"),
            "currencySymbol": get_currency_symbol(safe_get(info, "currency", "USD")),
            "sector": safe_get(info, "sector", "N/A"),
            "price": safe_get(info, "regularMarketPrice"),
            "change": safe_get(info, "regularMarketChangePercent"),
            "marketCap": safe_get(info, "marketCap"),
            "marketCapFormatted": format_number(safe_get(info, "marketCap")),
            "revenue": revenue,
            "financialCurrencySymbol": get_currency_symbol(
                info.get("financialCurrency") or info.get("currency")
            ),
            "revenueFormatted": format_number(revenue),
            "netProfit": net_income,
            "netProfitFormatted": format_number(net_income),
            "roe": roe,
            "pe": safe_get(info, "trailingPE"),
            "forwardPE": safe_get(info, "forwardPE"),
            "debtToEquity": debt_to_equity,
            "eps": safe_get(info, "trailingEps"),
            "dividendYield": dividend_yield,
            "beta": safe_get(info, "beta"),
            "fiftyTwoWeekHigh": range_metrics["high_52w"] if range_metrics else None,
            "fiftyTwoWeekLow": range_metrics["low_52w"] if range_metrics else None,
            "rangePositionPercent": range_metrics["range_position_percent"]
            if range_metrics
            else None,
            "drawdownPercent": range_metrics["drawdown_percent"]
            if range_metrics
            else None,
        }
    except PROVIDER_ERRORS:
        return {"symbol": symbol, "error": "No comparison data available."}


@app.get("/compare")
def compare_stocks(symbols: str):
    return {
        "comparison": list(
            market_workers.map(compare_symbol, parse_symbols(symbols, 5))
        )
    }


@app.get("/financials/{symbol}")
def get_financials(symbol: str, statement: str = "income"):
    """Return raw statement values and consistently scaled display values."""
    if symbol in MARKETS:
        return {
            "error": "Company financial statements are unavailable for this instrument."
        }
    statements = {
        "income": ("income_stmt", "Income statement"),
        "balance": ("balance_sheet", "Balance sheet"),
        "cashflow": ("cashflow", "Cash flow statement"),
    }
    if statement not in statements:
        raise fastapi.HTTPException(
            status_code=422, detail="Choose income, balance or cashflow."
        )
    attr, title = statements[statement]
    try:
        df = (
            balance_for(symbol)
            if statement == "balance"
            else getattr(yf.Ticker(symbol), attr)
        )
        if df is None or df.empty:
            return {"error": "No financial statements available for this symbol."}
        info = quote_info(symbol)
        currency = info.get("financialCurrency") or info.get("currency") or ""
        periods = [str(col.date()) for col in df.columns]
        scale = choose_statement_scale(df)
        data = []
        for item, values in df.iterrows():
            row = {"item": str(item)}
            for period, value in zip(periods, values, strict=True):
                number = (
                    float(value) if pd.notna(value) and np.isfinite(value) else None
                )
                row[period] = number
                row[f"{period}Formatted"] = format_number_with_scale(
                    number, scale["divisor"]
                )
            data.append(row)
        return {
            "symbol": symbol,
            "title": title,
            "currency": currency,
            "currencySymbol": get_currency_symbol(currency),
            "scaleLabel": scale["label"],
            "scaleDivisor": scale["divisor"],
            "periods": periods,
            "data": data,
        }
    except PROVIDER_ERRORS:
        return {"error": "Financial statements are temporarily unavailable."}


def holder_table(ticker: yf.Ticker, name: str) -> pd.DataFrame:
    try:
        table = getattr(ticker, name)
        if table is not None:
            return table
    except PROVIDER_ERRORS:
        return pd.DataFrame()
    return pd.DataFrame()


def holder_records(table: pd.DataFrame) -> list:
    # pandas normalizes NaN, timestamps and numpy scalars for JSON.
    return json.loads(table.head(10).to_json(orient="records", date_format="iso"))


@app.get("/holders/{symbol}")
def get_holders(symbol: str):
    if symbol in MARKETS:
        return {"error": "Company ownership data is unavailable for this instrument."}
    ticker = yf.Ticker(symbol)
    major = holder_table(ticker, "major_holders")
    metrics = major.iloc[:, 0].dropna().to_dict() if not major.empty else {}
    institutional = metrics.get("institutionsPercentHeld")
    insider = metrics.get("insidersPercentHeld")
    if institutional is None or insider is None:
        try:
            info = quote_info(symbol)
        except PROVIDER_ERRORS:
            info = {}
        institutional = metrics.get(
            "institutionsPercentHeld", safe_get(info, "heldPercentInstitutions")
        )
        insider = metrics.get(
            "insidersPercentHeld", safe_get(info, "heldPercentInsiders")
        )
    return {
        "symbol": symbol,
        "institutionalHolding": institutional,
        "insiderHolding": insider,
        "institutionalHolders": holder_records(
            holder_table(ticker, "institutional_holders")
        ),
        "majorHolders": [
            {"value": str(value), "description": str(key)}
            for key, value in metrics.items()
        ],
        "mutualFundHolders": holder_records(holder_table(ticker, "mutualfund_holders")),
    }


@app.get("/news/{symbol}")
def get_news(symbol: str, limit: int = 8):
    """Get latest Yahoo Finance news articles for a symbol."""
    try:
        articles = extract_yahoo_news_articles(symbol, limit)
        return {
            "symbol": symbol,
            "articles": articles,
        }
    except PROVIDER_ERRORS:
        return {"error": "Market data is temporarily unavailable for this symbol."}


@app.get("/news-analysis/{symbol}")
def get_news_analysis(symbol: str, limit: int = 8):
    """Run from-scratch Python sentiment analysis on Yahoo Finance news."""
    try:
        articles = analyze_news_articles(extract_yahoo_news_articles(symbol, limit))
        aggregate = aggregate_news_sentiment(articles)
        return {
            "stock": symbol,
            "overallSentiment": aggregate["overallSentiment"],
            "sentimentScore": aggregate["sentimentScore"],
            "counts": aggregate["counts"],
            "articles": articles,
        }
    except PROVIDER_ERRORS:
        return {
            "stock": symbol,
            "overallSentiment": "Neutral",
            "sentimentScore": 0,
            "counts": {"positive": 0, "neutral": 0, "negative": 0},
            "articles": [],
            "error": "Market data is temporarily unavailable for this symbol.",
        }


@app.get("/price-history/{symbol}")
def get_price_history(symbol: str, period: str = "1y"):
    """Intraday times are in the exchange's local timezone."""
    try:
        if period == "1d":
            _, hist = intraday(symbol)
        elif symbol in COMMODITIES and period not in {"2y", "5y"}:
            hist = commodity_history(symbol, period)
        else:
            hist = yf.Ticker(vendor_symbol(symbol)).history(
                period=period, interval="5m" if period == "5d" else "1d", timeout=10
            )
        if hist.empty or "Close" not in hist:
            return {"error": "No price history for this period."}
        prices = (
            hist[["Open", "High", "Low", "Close", "Volume"]]
            .dropna(subset=["Close"])
            .copy()
        )
        if prices.empty:
            return {"error": "No closing prices for this period."}
        prices.columns = ["open", "high", "low", "close", "volume"]
        prices["date"] = prices.index.strftime(
            "%Y-%m-%dT%H:%M" if period in {"1d", "5d"} else "%Y-%m-%d"
        )
        return {
            "symbol": symbol,
            "period": period,
            "instrumentNote": instrument_note(symbol, period),
            "data": json.loads(prices.to_json(orient="records", double_precision=6)),
        }
    except PROVIDER_ERRORS:
        return {"error": "Price history is temporarily unavailable."}


@app.get("/range-analysis/{symbol}")
def get_range_analysis(symbol: str):
    """Return computed 52-week range metrics from 1-year OHLC history."""
    try:
        hist = year_for(symbol)
        range_metrics = compute_52_week_range(hist)

        if range_metrics is None:
            return {"error": "Unable to compute 52-week range from 1-year history"}

        return {
            "symbol": symbol,
            **range_metrics,
        }
    except PROVIDER_ERRORS:
        return {"error": "Market data is temporarily unavailable for this symbol."}


@app.get("/recommendation/{symbol}")
def get_recommendation(symbol: str):
    """Get Python-based stock recommendations from local analysis logic."""
    try:
        info = quote_info(symbol)
        balance_sheet = balance_for(symbol)
        hist = year_for(symbol)
        return build_recommendation_payload(symbol, info, balance_sheet, hist)
    except PROVIDER_ERRORS:
        return {"error": "Market data is temporarily unavailable for this symbol."}


@app.post("/ipo-advisor")
def ipo_advisor(request: IpoAdvisorRequest):
    """Score an IPO specifically for listing-gain participation."""
    try:
        resolved_request = request
        source_meta = None

        if resolved_request.issuePrice is None:
            ipo_data = fetch_ipo_data_by_company_name(request.companyName)
            resolved_request = IpoAdvisorRequest(**ipo_data)
            source_meta = {
                "url": ipo_data.get("sourceUrl"),
                "domain": ipo_data.get("sourceDomain"),
                "fetchedAt": ipo_data.get("fetchedAt"),
            }

        payload = build_ipo_advisor_payload(resolved_request)
        if source_meta:
            payload["source"] = source_meta
        return payload
    except PROVIDER_ERRORS:
        return {
            "error": "Unable to verify this IPO. Check the company name or enter the figures manually."
        }


@app.get("/ai-analysis/{symbol}")
def get_ai_analysis(symbol: str):
    """Run the local Python AI engine for reasoning and BUY/SELL/HOLD output."""
    try:
        info = quote_info(symbol)
        balance_sheet = balance_for(symbol)
        hist = year_for(symbol)

        recommendation_payload = build_recommendation_payload(
            symbol, info, balance_sheet, hist
        )
        try:
            news_articles = analyze_news_articles(
                extract_yahoo_news_articles(symbol, 8)
            )
        except PROVIDER_ERRORS:
            news_articles = []
        news_aggregate = aggregate_news_sentiment(news_articles)
        news_analysis = {
            **news_aggregate,
            "articles": news_articles,
        }
        stock_info = {
            "symbol": symbol,
            "name": safe_get(info, "longName", symbol),
            "price": safe_get(info, "regularMarketPrice"),
            "change": safe_get(info, "regularMarketChangePercent"),
        }

        return build_ai_analysis(recommendation_payload, news_analysis, stock_info)
    except PROVIDER_ERRORS:
        return {
            "stock": symbol,
            "score": None,
            "confidence": None,
            "view": None,
            "summary": "",
            "bullishFactors": [],
            "bearishFactors": [],
            "error": "Market data is temporarily unavailable for this symbol.",
        }


@cached(TTLCache(maxsize=64, ttl=300), condition=Condition())
def forecast_history(symbol: str) -> pd.DataFrame:
    """Use only closed daily bars. Today's price may still be changing."""
    if symbol in COMMODITIES:
        return commodities.daily(symbol)
    ticker = yf.Ticker(vendor_symbol(symbol))
    # The percentage-return model requires positive prices. WTI traded below
    # zero in 2020, so use a contiguous five-year history for oil.
    period = "5y" if symbol == "CL=F" else "10y"
    history = ticker.history(period=period, interval="1d", auto_adjust=True, timeout=12)
    if history.empty:
        raise ValueError("No historical prices")
    now = datetime.now(history.index.tz or UTC)
    if history.index[-1].date() >= now.date():
        session = (ticker.history_metadata.get("currentTradingPeriod") or {}).get(
            "regular"
        ) or {}
        end = session.get("end")
        if (
            not end
            or now.timestamp() < end
            or datetime.fromtimestamp(end, now.tzinfo).date() != now.date()
        ):
            history = history.iloc[:-1]
    return history


@app.get("/forecast/{symbol}")
def forecast(symbol: str, horizon: int = 5, cost_bps: float = 10):
    """Forecast adjusted open-to-open returns and evaluate the rule on past sessions."""
    if horizon not in (5, 20) or not 0 <= cost_bps <= 200:
        raise fastapi.HTTPException(
            status_code=422,
            detail="Choose 5 or 20 sessions and a cost from 0 to 200 bps.",
        )
    symbol = parse_symbols(symbol, 1)[0]
    try:
        history = forecast_history(symbol)
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503, detail=f"Price history unavailable for {symbol}."
        ) from exc
    try:
        result = build_forecast(
            history, horizon, cost_bps, short_history=symbol in COMMODITIES
        )
        return {"symbol": symbol, "instrumentNote": instrument_note(symbol), **result}
    except ValueError as exc:
        raise fastapi.HTTPException(status_code=422, detail=str(exc)) from exc


@cached(TTLCache(maxsize=96, ttl=15), condition=Condition())
def activity_bars(symbol: str):
    if symbol in COMMODITIES:
        return commodities.minutes(symbol, full_history=True), {}, None
    ticker = yf.Ticker(vendor_symbol(symbol))
    observed_at = pd.Timestamp.now(tz="UTC")
    frame = ticker.history(period="5d", interval="5m", auto_adjust=False, timeout=8)
    if frame.empty:
        raise ValueError("Intraday prices unavailable")
    frame.attrs["observedAt"] = observed_at
    info = ticker.history_metadata
    regular = (info.get("currentTradingPeriod") or {}).get("regular") or {}
    return frame, info, regular.get("end")


@app.get("/pulse/{symbol}")
def market_pulse(symbol: str):
    symbol = parse_symbols(symbol, 1)[0]
    try:
        bars, meta, end = activity_bars(symbol)
        try:
            daily = year_for(symbol)
        except PROVIDER_ERRORS:
            daily = pd.DataFrame()
        commodity = symbol in COMMODITIES
        snapshot = volume.pulse(bars, daily, pd.Timestamp.now(tz="UTC"), end, commodity)
        return {
            "symbol": symbol,
            "source": "Biquote" if commodity else "Yahoo Finance",
            "currencySymbol": "$"
            if commodity
            else get_currency_symbol(meta.get("currency")),
            **snapshot,
        }
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503, detail=f"Intraday activity unavailable for {symbol}."
        ) from exc


def volume_row(symbol: str):
    if symbol in MARKETS or symbol.startswith("^"):
        return None
    try:
        frame, meta, end = activity_bars(symbol)
        if meta.get("instrumentType") not in {"EQUITY", "ETF"}:
            return None
        return {
            "symbol": symbol,
            "name": meta.get("longName") or meta.get("shortName") or symbol,
            "currencySymbol": get_currency_symbol(meta.get("currency")),
            **volume.growth(frame, pd.Timestamp.now(tz="UTC"), end),
        }
    except PROVIDER_ERRORS:
        return None


@app.get("/volume-growth")
def volume_growth(symbols: str):
    requested = parse_symbols(symbols, 12)
    rows = list(market_workers.map(volume_row, requested))
    return {
        "rows": sorted((row for row in rows if row), key=lambda row: -row["growthPct"]),
        "missing": [
            symbol for symbol, row in zip(requested, rows, strict=True) if not row
        ],
    }


def nse_underlying(symbol: str) -> str:
    symbol = symbol.strip().upper()
    if symbol in nse_intraday.INDICES:
        return symbol
    if not symbol.endswith(".NS"):
        symbol += ".NS"
    if symbol not in nse_universe.NSE_SECTORS:
        raise fastapi.HTTPException(
            status_code=422, detail="Choose NIFTY, BANKNIFTY or an NSE F&O stock."
        )
    return symbol


@app.get("/selection/quotes")
def selection_quotes(symbols: str = ""):
    """Fast quotes for the strip. Never inject these prices into completed candle data."""
    selected = (
        list(dict.fromkeys(nse_underlying(s) for s in parse_symbols(symbols, 7)))
        if symbols
        else []
    )
    if len(selected) > 3 or any(s in nse_intraday.INDICES for s in selected):
        raise fastapi.HTTPException(
            status_code=422,
            detail="Choose up to three NSE F&O stocks. Both indices are included.",
        )
    watch = [*nse_intraday.INDICES, *selected]
    now = pd.Timestamp.now(tz=nse_intraday.IST)
    configured = upstox_data.configured()
    quotes = {}
    notice = None
    if configured and nse_intraday.regular_window(now):
        try:
            universe = (*nse_intraday.INDICES, *sorted(nse_universe.NSE_SECTORS))
            snapshot = upstox_data.market_quotes(universe)
            now = pd.Timestamp.now(tz=nse_intraday.IST)
            opened = now.normalize() + pd.Timedelta(hours=9, minutes=15)
            quotes = {
                key: {**value, "source": "upstox", "kind": "quote"}
                for key, value in snapshot.items()
                if opened.timestamp() <= value["asOf"] <= now.timestamp()
                and now.timestamp() - value["asOf"] <= nse_intraday.MAX_AGE
                and nse_intraday.regular_window(now)
            }
            if len(quotes) < len(universe):
                notice = "Some broker quotes are missing or delayed."
        except (LookupError, *PROVIDER_ERRORS):
            notice = "Upstox unavailable. Using public quotes."

    def read_public(symbol):
        try:
            return symbol, nse_intraday.public_quote(symbol)
        except PROVIDER_ERRORS:
            return symbol, None

    missing = [s for s in watch if s not in quotes]
    for symbol, quote in market_workers.map(read_public, missing):
        if quote:
            quotes[symbol] = quote
    if not quotes:
        raise fastapi.HTTPException(
            status_code=503, detail="No timestamped NSE quotes available."
        )
    now = pd.Timestamp.now(tz=nse_intraday.IST)
    return {
        "quotes": quotes,
        "checkedAt": int(now.timestamp()),
        "configured": configured,
        "notice": notice,
    }


@app.get("/intraday/{symbol}")
def intraday_desk(symbol: str):
    symbol = nse_underlying(symbol)
    now = pd.Timestamp.now(tz=nse_intraday.IST)
    configured = upstox_data.configured()
    notice = None
    if configured and nse_intraday.polling_window(now):
        try:
            frame = upstox_data.minutes(symbol)
            view = nse_intraday.snapshot(
                frame, symbol, pd.Timestamp.now(tz=nse_intraday.IST)
            )
            return {**view, "source": "upstox", "configured": True}
        except (LookupError, *PROVIDER_ERRORS):
            notice = "Upstox candles unavailable. Showing Yahoo Finance data."
    try:
        frame = nse_intraday.public_minutes(symbol)
        view = nse_intraday.snapshot(
            frame, symbol, pd.Timestamp.now(tz=nse_intraday.IST)
        )
        return {**view, "source": "yahoo", "configured": configured, "notice": notice}
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503,
            detail="No completed NSE minutes available. Retry after the next close.",
        ) from exc


@app.get("/option-chain/{symbol}")
def option_chain(symbol: str, expiry: str | None = None):
    symbol = nse_underlying(symbol)
    if expiry is not None:
        try:
            if date.fromisoformat(expiry).isoformat() != expiry:
                raise ValueError
        except ValueError as exc:
            raise fastapi.HTTPException(
                status_code=422, detail="Choose a listed expiry."
            ) from exc
    notice = None
    if upstox_data.configured():
        try:
            return {**upstox_data.chain(symbol, expiry), "source": "upstox"}
        except ValueError as exc:
            raise fastapi.HTTPException(
                status_code=422,
                detail="Expiry unavailable. Reset to the nearest expiry.",
            ) from exc
        except (LookupError, *PROVIDER_ERRORS):
            notice = "Upstox unavailable. Showing the NSE closing report."
    try:
        return {**nse_options.chain(symbol, expiry), "source": "nse", "notice": notice}
    except ValueError as exc:
        if notice:
            raise fastapi.HTTPException(
                status_code=503,
                detail="Broker unavailable. This expiry is missing from the NSE report. Retrying.",
            ) from exc
        raise fastapi.HTTPException(
            status_code=422,
            detail="Expiry unavailable in this report. Reset to the nearest expiry.",
        ) from exc
    except LookupError as exc:
        raise fastapi.HTTPException(
            status_code=503, detail="NSE option report unavailable for this symbol."
        ) from exc


@app.get("/futures-oi")
def futures_open_interest():
    """Optional end-of-day data. Load separately so the intraday scan never waits for a report."""
    return {"rows": futures_oi.latest()}


@app.get("/order-blocks/universe")
def order_block_universe():
    return {
        "asOf": nse_universe.AS_OF,
        "nse": sorted(nse_universe.NSE_SECTORS),
        "us": list(liquidity.US_SECTORS),
        "macro": list(MARKETS),
    }


@app.get("/order-blocks")
def order_block_board(symbols: str, flow: bool = False):
    requested = parse_symbols(symbols, 13)
    if len(requested) > 12:
        raise fastapi.HTTPException(
            status_code=422, detail="Scan up to twelve symbols per batch."
        )
    result = terminal.scan(requested, vendor_symbol)
    rows = []
    for cached_row in result["rows"]:
        row = dict(cached_row)
        extras = row.pop("flow", {})
        if flow:
            row.update(extras)
        row["currencySymbol"] = get_currency_symbol(row["currency"])
        rows.append(row)
    return {**result, "rows": rows}


@app.get("/order-blocks/{symbol}")
def order_block_chart(symbol: str):
    symbol = parse_symbols(symbol, 1)[0]
    chart = terminal.chart(symbol, vendor_symbol(symbol))
    if chart:
        return {**chart, "currencySymbol": get_currency_symbol(chart["currency"])}
    if symbol not in COMMODITIES and terminal.limited():
        raise fastapi.HTTPException(
            status_code=429,
            detail="Quote provider limit reached. Retry in two minutes.",
        )
    # A recent listing can still have a usable chart before enough daily
    # sessions are available for a comparison with other stocks.
    try:
        frame, meta, end = activity_bars(symbol)
        ticks = symbol in COMMODITIES
        chart = order_blocks.analyze(frame, pd.Timestamp.now(tz="UTC"), end, ticks)
        return {
            **chart,
            "symbol": symbol,
            "currencySymbol": "$"
            if ticks
            else get_currency_symbol(meta.get("currency")),
        }
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503, detail=f"No completed chart available for {symbol}."
        ) from exc


@app.get("/strategies/{symbol}")
def strategy_comparison(symbol: str, cost_bps: float = 10, carry_bps: float = 0):
    symbol = symbol.strip().upper()
    if symbol not in COMMODITIES:
        raise fastapi.HTTPException(status_code=422, detail="Choose XAUUSD or USOIL.")
    try:
        history = commodities.daily(symbol)
    except PROVIDER_ERRORS as exc:
        raise fastapi.HTTPException(
            status_code=503, detail="Daily commodity prices are unavailable."
        ) from exc
    try:
        comparison = build_comparison(history, cost_bps, carry_bps)
    except ValueError as exc:
        raise fastapi.HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "symbol": symbol,
        "asOf": history.index[-1].date().isoformat(),
        "source": "Biquote · Daily",
        "costBps": cost_bps,
        "carryBps": carry_bps,
        **comparison,
    }


@app.get("/backtest/{symbol}")
def get_backtest(symbol: str, period: str = "2y"):
    """Run a simple moving-average backtest for a stock."""
    try:
        if symbol in COMMODITIES and period not in {"2y", "5y"}:
            hist = commodity_history(symbol, period)
        else:
            ticker = yf.Ticker(vendor_symbol(symbol))
            hist = ticker.history(period=period, auto_adjust=False)
        result = run_moving_average_backtest(hist)
        return {
            "symbol": symbol,
            "instrumentNote": instrument_note(symbol, period),
            **result,
        }
    except PROVIDER_ERRORS:
        return {
            "symbol": symbol,
            "error": "Market data is temporarily unavailable for this symbol.",
        }


@app.get("/screener")
def stock_screener(
    sector: str | None = None,
    min_market_cap: float | None = None,
    max_pe: float | None = None,
    min_roe: float | None = None,
):
    """Screen stocks based on criteria"""
    # Sample popular stocks to screen
    sample_stocks = [
        "AAPL",
        "MSFT",
        "GOOGL",
        "AMZN",
        "META",
        "NVDA",
        "TSLA",
        "JPM",
        "V",
        "JNJ",
        "WMT",
        "PG",
        "UNH",
        "HD",
        "BAC",
        "XOM",
        "CVX",
        "KO",
        "PEP",
        "ABBV",
        "MRK",
        "COST",
        "AVGO",
        "TMO",
        "CSCO",
    ]

    results = []

    for symbol in sample_stocks:
        try:
            info = quote_info(symbol)
            balance_sheet = balance_for(symbol)

            stock_sector = safe_get(info, "sector")
            market_cap = safe_get(info, "marketCap")
            pe = safe_get(info, "trailingPE")

            roe = get_roe(info, balance_sheet)

            # Apply filters
            if sector and (
                not stock_sector or sector.lower() not in stock_sector.lower()
            ):
                continue
            if min_market_cap is not None and (
                market_cap is None or market_cap < min_market_cap
            ):
                continue
            if max_pe is not None and (pe is None or pe > max_pe):
                continue
            if min_roe is not None and (roe is None or roe < min_roe):
                continue

            results.append(
                {
                    "symbol": symbol,
                    "name": safe_get(info, "longName", symbol),
                    "sector": stock_sector,
                    "price": safe_get(info, "regularMarketPrice"),
                    "change": safe_get(info, "regularMarketChangePercent"),
                    "marketCap": market_cap,
                    "marketCapFormatted": format_number(market_cap),
                    "pe": pe,
                    "roe": roe,
                }
            )

            if len(results) >= 10:
                break

        except PROVIDER_ERRORS:
            continue

    return {"results": results}

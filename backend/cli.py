import argparse
import json

from main import (
    PROVIDER_ERRORS,
    aggregate_news_sentiment,
    analyze_news_articles,
    balance_for,
    build_ai_analysis,
    build_recommendation_payload,
    extract_yahoo_news_articles,
    quote_info,
    safe_get,
    year_for,
)


def analyze_symbol(symbol: str) -> dict:
    try:
        info = quote_info(symbol)
        balance_sheet = balance_for(symbol)
        hist = year_for(symbol)
    except PROVIDER_ERRORS:
        return {"symbol": symbol, "error": "Market data unavailable."}

    recommendation = build_recommendation_payload(symbol, info, balance_sheet, hist)
    try:
        articles = analyze_news_articles(extract_yahoo_news_articles(symbol, 5))
    except PROVIDER_ERRORS:
        articles = []
    news_summary = aggregate_news_sentiment(articles)
    ai_analysis = build_ai_analysis(
        recommendation,
        {**news_summary, "articles": articles},
        {
            "symbol": symbol,
            "name": safe_get(info, "longName", symbol),
            "price": safe_get(info, "regularMarketPrice"),
            "change": safe_get(info, "regularMarketChangePercent"),
        },
    )

    return {
        "symbol": symbol,
        "name": safe_get(info, "longName", symbol),
        "price": safe_get(info, "regularMarketPrice"),
        "change": safe_get(info, "regularMarketChangePercent"),
        "recommendation": recommendation,
        "news": {
            **news_summary,
            "headlines": [
                {
                    "title": article["title"],
                    "sentiment": article["sentiment"],
                }
                for article in articles
            ],
        },
        "aiAnalysis": ai_analysis,
    }


def main():
    parser = argparse.ArgumentParser(description="Mini AI Market Research Assistant CLI")
    parser.add_argument("symbols", nargs="+", help="Stock symbols such as AAPL MSFT GOOGL")
    args = parser.parse_args()

    output = [analyze_symbol(symbol.upper()) for symbol in args.symbols[:3]]
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()

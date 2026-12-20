import argparse
import json

if __package__:
    from . import main as api
else:
    import main as api


def analyze_symbol(symbol: str) -> dict:
    try:
        info = api.quote_info(symbol)
        balance_sheet = api.balance_for(symbol)
        hist = api.year_for(symbol)
    except api.PROVIDER_ERRORS:
        return {"symbol": symbol, "error": "Market data unavailable."}

    recommendation = api.build_recommendation_payload(symbol, info, balance_sheet, hist)
    try:
        articles = api.analyze_news_articles(api.extract_yahoo_news_articles(symbol, 5))
    except api.PROVIDER_ERRORS:
        articles = []
    news_summary = api.aggregate_news_sentiment(articles)
    ai_analysis = api.build_ai_analysis(
        recommendation,
        {**news_summary, "articles": articles},
        {
            "symbol": symbol,
            "name": api.safe_get(info, "longName", symbol),
            "price": api.safe_get(info, "regularMarketPrice"),
            "change": api.safe_get(info, "regularMarketChangePercent"),
        },
    )

    return {
        "symbol": symbol,
        "name": api.safe_get(info, "longName", symbol),
        "price": api.safe_get(info, "regularMarketPrice"),
        "change": api.safe_get(info, "regularMarketChangePercent"),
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
    parser = argparse.ArgumentParser(
        description="Mini AI Market Research Assistant CLI"
    )
    parser.add_argument(
        "symbols", nargs="+", help="Stock symbols such as AAPL MSFT GOOGL"
    )
    args = parser.parse_args()

    output = [analyze_symbol(symbol.upper()) for symbol in args.symbols[:3]]
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()

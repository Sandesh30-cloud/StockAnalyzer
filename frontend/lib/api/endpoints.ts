const encode = encodeURIComponent
const symbolsParam = (symbols: string[]) => symbols.map(encode).join(',')

export const endpoints = {
  searchStock: (query: string) => `/api/search-stock?query=${encode(query)}`,
  market: (symbols: string[]) => `/api/market?symbols=${symbolsParam(symbols)}`,
  compare: (symbols: string[]) => `/api/compare?symbols=${symbolsParam(symbols)}`,
  priceHistory: (symbol: string, period = '1y') =>
    `/api/price-history/${encode(symbol)}?period=${encode(period)}`,
  financials: (symbol: string, statement: string) =>
    `/api/financials/${encode(symbol)}?statement=${encode(statement)}`,
  holders: (symbol: string) => `/api/holders/${encode(symbol)}`,
  recommendation: (symbol: string) => `/api/recommendation/${encode(symbol)}`,
  newsAnalysis: (symbol: string) => `/api/news-analysis/${encode(symbol)}`,
  aiAnalysis: (symbol: string) => `/api/ai-analysis/${encode(symbol)}`,
  forecast: (symbol: string, horizon: number, costBps: number) =>
    `/api/forecast/${encode(symbol)}?horizon=${horizon}&cost_bps=${costBps}`,
  strategies: (symbol: string, costBps: number, carryBps: number) =>
    `/api/strategies/${encode(symbol)}?cost_bps=${costBps}&carry_bps=${carryBps}`,
  backtest: (symbol: string, period = '2y') =>
    `/api/backtest/${encode(symbol)}?period=${encode(period)}`,
  ipoAdvisor: () => '/api/ipo-advisor',
} as const

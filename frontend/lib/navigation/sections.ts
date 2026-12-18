import {
  ArrowLeftRight, ChartCandlestick, ChartNoAxesCombined, FileChartColumn,
  History, LayoutGrid, Newspaper, Rocket, Star, TrendingUp, UsersRound,
} from 'lucide-react'

export const NAV_GROUPS = [
  {
    title: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutGrid },
      { href: '/search', label: 'Watchlist', icon: Star },
      { href: '/compare', label: 'Compare', icon: ArrowLeftRight },
      { href: '/charts', label: 'Price charts', icon: ChartCandlestick },
    ],
  },
  {
    title: 'Research',
    items: [
      { href: '/forecast', label: 'Forecast', icon: TrendingUp },
      { href: '/financials', label: 'Financials', icon: FileChartColumn },
      { href: '/holders', label: 'Holders', icon: UsersRound },
      { href: '/insights', label: 'Insights', icon: ChartNoAxesCombined },
      { href: '/news', label: 'News', icon: Newspaper },
    ],
  },
  {
    title: 'Tools',
    items: [
      { href: '/backtesting', label: 'Backtesting', icon: History },
      { href: '/ipo', label: 'IPO advisor', icon: Rocket },
    ],
  },
]

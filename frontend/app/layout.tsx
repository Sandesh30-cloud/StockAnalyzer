import { APP_NAME, STORAGE_NAMESPACE } from '@/lib/brand'
import type { Metadata } from 'next'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Toaster } from 'sonner'
import { AccountProvider } from '@/providers/account-provider'
import { WatchlistProvider } from '@/providers/watchlist-provider'
import './globals.css'

export const metadata: Metadata = {
  applicationName: APP_NAME,
  title: APP_NAME + ' | Market research',
  description: 'Compare stocks, currencies and commodities. Test return forecasts against historical performance and trading costs.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className={`${GeistSans.variable} ${GeistMono.variable} font-sans antialiased`}>
        <script dangerouslySetInnerHTML={{ __html: `try {
          if (localStorage.getItem('${STORAGE_NAMESPACE}.theme') === 'light') document.documentElement.classList.remove('dark')
        } catch {}` }} />
        <AccountProvider>
          <WatchlistProvider>{children}</WatchlistProvider>
        </AccountProvider>
        <Toaster position="bottom-right" richColors />
      </body>
    </html>
  )
}

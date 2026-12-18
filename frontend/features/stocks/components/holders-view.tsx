'use client'

import { Cell, Pie, PieChart, Tooltip } from 'recharts'
import useSWR from 'swr'
import { DataError } from '@/components/ui/data-error'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { StockLogo } from '@/features/market/stock-logo'
import { useWatchlist } from '@/hooks/use-watchlist'
import { swrFetcher } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'

interface Holder {
  Holder: string
  Shares?: number | null
  'Date Reported'?: string | null
  '% Out'?: number | null
  pctHeld?: number | null
}

interface HolderData {
  symbol: string
  institutionalHolding: number | null
  insiderHolding: number | null
  institutionalHolders: Holder[] | null
  mutualFundHolders: Holder[] | null
  majorHolders: Array<{ value: string | number | null; description: string }> | null
}

const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function ownership(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return '—'
  if (value > 0 && value < 0.00005) return '<0.01%'
  return percent.format(value)
}

function Ownership({ data }: { data: HolderData }) {
  const { institutionalHolding: institutions, insiderHolding: insiders, majorHolders } = data
  // A missing or overlapping holding cannot establish the unreported share.
  const remaining = institutions != null && insiders != null &&
    institutions >= 0 && insiders >= 0 && institutions + insiders <= 1
    ? 1 - (institutions + insiders)
    : null

  const distribution = [
    { name: 'Institutions', value: institutions, color: 'var(--chart-1)' },
    { name: 'Insiders', value: insiders, color: 'var(--chart-3)' },
    { name: 'Other investors', value: remaining, color: 'var(--chart-2)' },
  ]
  const metrics = new Map(majorHolders?.map(({ description, value }) => [description, value]))
  const float = metrics.get('institutionsFloatPercentHeld')
  const count = metrics.get('institutionsCount')

  return (
    <section className="panel space-y-5 p-5 sm:p-6">
      <h2 className="font-semibold tracking-tight">Ownership breakdown</h2>
      {remaining !== null && (
        <div className="relative mx-auto w-fit" aria-hidden>
          <PieChart width={190} height={190}>
            <Pie
              data={distribution}
              innerRadius={66}
              outerRadius={90}
              startAngle={90}
              endAngle={-270}
              dataKey="value"
              isAnimationActive={false}
              stroke="var(--card)"
              strokeWidth={1}
            >
              {distribution.map(item => <Cell key={item.name} fill={item.color} />)}
            </Pie>
            <Tooltip
              formatter={(value: number) => ownership(value)}
              contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
              itemStyle={{ color: 'var(--foreground)' }}
            />
          </PieChart>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5">
            <StockLogo symbol={data.symbol} />
            <span className="max-w-24 truncate text-sm font-medium">{data.symbol}</span>
          </div>
        </div>
      )}
      {institutions == null && insiders == null ? (
        <p className="text-sm text-muted-foreground">No ownership percentages available.</p>
      ) : (
        <dl className="space-y-3 text-sm">
          {distribution.map(item => (
            <div className="flex items-center justify-between gap-3" key={item.name}>
              <dt className="flex items-center gap-2 text-muted-foreground">
                <span className="size-2.5 rounded-full" style={{ background: item.color }} />
                {item.name}
              </dt>
              <dd className="font-medium">{ownership(item.value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {(float != null || count != null) && (
        <dl className="space-y-3 border-t pt-5 text-sm">
          {float != null && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Institutional share of float</dt>
              <dd className="font-medium">{ownership(Number(float))}</dd>
            </div>
          )}
          {count != null && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Reporting institutions</dt>
              <dd className="font-medium">{Number(count).toLocaleString('en-US')}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  )
}

function HolderTable({ rows, title }: { rows: Holder[] | null; title: string }) {
  if (!rows?.length) {
    return <p className="px-4 py-12 text-center text-sm text-muted-foreground">No reported holdings for this group.</p>
  }
  return (
    <Table aria-label={title} className="text-[13px] sm:text-sm">
      <TableHeader>
        <TableRow className="bg-muted/50 text-xs">
          <TableHead className="pl-4 text-muted-foreground sm:pl-6">Holder</TableHead>
          <TableHead className="text-right text-muted-foreground max-sm:hidden">Shares</TableHead>
          <TableHead className="text-right text-muted-foreground max-xl:hidden">Reported</TableHead>
          <TableHead className="pr-4 text-right text-muted-foreground sm:pr-6">Held</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow key={row.Holder + index}>
            <TableCell className="py-3 pl-4 font-medium whitespace-normal wrap-anywhere sm:pl-6">
              {row.Holder}
              <span className="mt-0.5 block text-xs font-normal text-muted-foreground xl:hidden">
                {row.Shares != null && <span className="mr-2 sm:hidden">{row.Shares.toLocaleString('en-US')} shares</span>}
                {row['Date Reported']?.slice(0, 10)}
              </span>
            </TableCell>
            <TableCell className="text-right max-sm:hidden">{row.Shares?.toLocaleString('en-US') ?? '—'}</TableCell>
            <TableCell className="text-right text-muted-foreground max-xl:hidden">{row['Date Reported']?.slice(0, 10) || '—'}</TableCell>
            <TableCell className="pr-4 text-right font-medium sm:pr-6">{ownership(row.pctHeld ?? row['% Out'])}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function HoldersView() {
  const { activeSymbol } = useWatchlist()
  const { data, error, isLoading, mutate } = useSWR<HolderData>(endpoints.holders(activeSymbol), swrFetcher)

  if (isLoading) {
    return <Skeleton role="status" aria-label="Loading ownership data" className="h-96 rounded-2xl" />
  }
  if (error || !data || (data.institutionalHolding == null && data.insiderHolding == null &&
    !data.institutionalHolders?.length && !data.mutualFundHolders?.length && !data.majorHolders?.length)) {
    return <div className="panel"><DataError error={error ?? 'Ownership data unavailable for ' + activeSymbol + '.'} retry={() => mutate()} /></div>
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(280px,1fr)_2fr]">
      <Ownership data={data} />
      <section className="panel overflow-hidden">
        <Tabs defaultValue={data.institutionalHolders?.length ? 'institutions' : 'funds'} className="gap-0">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-6">
            <h2 className="font-semibold tracking-tight">Top holders</h2>
            <TabsList aria-label="Holder type" className="h-10 p-1">
              <TabsTrigger value="institutions" className="px-3 text-[13px]">Institutions</TabsTrigger>
              <TabsTrigger value="funds" className="px-3 text-[13px]">Mutual funds</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="institutions">
            <HolderTable title="Top institutional holders" rows={data.institutionalHolders} />
          </TabsContent>
          <TabsContent value="funds">
            <HolderTable title="Top mutual fund holders" rows={data.mutualFundHolders} />
          </TabsContent>
        </Tabs>
      </section>
    </div>
  )
}

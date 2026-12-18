'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Calculator, ExternalLink, LoaderCircle, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { apiFetch } from '@/lib/api/client'
import { endpoints } from '@/lib/api/endpoints'
import { formatPrice, formatValue, percent } from '@/lib/format/currency'
import type { IpoAdvisorResponse } from '@/types/ipo'

interface NumericField {
  name: string
  label: string
  min?: number
  max?: number
}

const pricing: NumericField[] = [
  { name: 'issuePrice', label: 'Issue price (₹)', min: 0.01 },
  { name: 'gmp', label: 'Grey market premium (₹)' },
  { name: 'expectedListingPrice', label: 'Expected listing price (₹)', min: 0.01 },
  { name: 'qibSubscription', label: 'QIB demand (×)', min: 0 },
  { name: 'hniSubscription', label: 'HNI / NII demand (×)', min: 0 },
  { name: 'retailSubscription', label: 'Retail demand (×)', min: 0 },
]

const financials: NumericField[] = [
  { name: 'eps', label: 'EPS (₹)' },
  { name: 'peerPe', label: 'Peer P/E', min: 0 },
  { name: 'debtToEquity', label: 'Debt to equity' },
  { name: 'roe', label: 'ROE (%)' },
  { name: 'roce', label: 'ROCE (%)' },
  { name: 'revenueGrowth', label: 'Revenue growth (%)' },
  { name: 'profitGrowth', label: 'Profit growth (%)' },
  { name: 'issueSizeCr', label: 'Issue size (₹ crore)', min: 0 },
  { name: 'postIssueMarketCapCr', label: 'Post-issue market cap (₹ crore)', min: 0 },
  { name: 'freshIssuePct', label: 'Fresh issue (%)', min: 0, max: 100 },
  { name: 'ofsPct', label: 'Offer for sale (%)', min: 0, max: 100 },
]

function NumericFields({ fields }: { fields: NumericField[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {fields.map(({ name, label, min, max }) => (
        <label key={name} className="flex min-w-0 flex-col justify-end gap-2 text-sm">
          {label}{name === 'issuePrice' && ' *'}
          <Input name={name} type="number" step="any" min={min} max={max} required={name === 'issuePrice'} />
        </label>
      ))}
    </div>
  )
}

function IpoResult({ result }: { result: IpoAdvisorResponse }) {
  const { metrics, source } = result
  const fetchedAt = Date.parse(source?.fetchedAt ?? '')
  const headline = [
    ['Issue price', formatPrice(metrics.issuePrice, '₹')],
    ['Grey market premium', formatPrice(metrics.gmp, '₹')],
    ['Implied listing price', formatPrice(metrics.expectedListingPrice, '₹')],
    ['Implied gain', percent(metrics.expectedListingGainPct)],
  ]
  const details = [
    ['QIB demand', formatValue(metrics.qibSubscription, '×')],
    ['HNI / NII demand', formatValue(metrics.hniSubscription, '×')],
    ['Retail demand', formatValue(metrics.retailSubscription, '×')],
    ['Weighted demand', formatValue(metrics.weightedSubscription, '×')],
    ['IPO P/E', formatValue(metrics.ipoPe)],
    ['Peer P/E', formatValue(metrics.peerPe)],
    ['Valuation gap', percent(metrics.valuationGapPct)],
    ['Debt to equity', formatValue(metrics.debtToEquity)],
    ['ROE', formatValue(metrics.roe, '%')],
    ['ROCE', formatValue(metrics.roce, '%')],
    ['Revenue growth', percent(metrics.revenueGrowth)],
    ['Total income growth', percent(metrics.totalIncomeGrowth)],
    ['Profit growth', percent(metrics.profitGrowth)],
    ['Issue size', formatValue(metrics.issueSizeCr, ' Cr')],
    ['Issue / market cap', formatValue(metrics.issueSizeToMarketCapPct, '%')],
    ['Fresh issue', formatValue(metrics.freshIssuePct, '%')],
    ['Offer for sale', formatValue(metrics.ofsPct, '%')],
  ].filter(([, value]) => value !== '—')
  const factors = [
    { title: 'Positive factors', color: 'text-success', items: result.positives },
    { title: 'Risks', color: 'text-destructive', items: result.risks },
    { title: 'Other considerations', color: 'text-warning', items: result.watchouts },
  ]

  return (
    <section className="panel space-y-5 p-4 sm:p-6" aria-label="IPO analysis">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold tracking-tight">{result.companyName}</h2>
          <p className="mt-1 text-sm text-muted-foreground">Model verdict · {result.verdict}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="rounded-lg bg-accent px-3 py-2 font-semibold text-primary">Score {result.score}/100</span>
          <span className="text-muted-foreground">Model confidence {result.confidence}%</span>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {headline.map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-muted/35 p-3 sm:p-4">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 break-words text-lg font-semibold tracking-tight">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-5 border-t pt-5 md:grid-cols-[repeat(auto-fit,minmax(230px,1fr))]">
        {factors.map(({ title, color, items }) => items.length > 0 && (
          <div key={title}>
            <h3 className={`text-sm font-medium ${color}`}>{title}</h3>
            <ul className="mt-2 list-disc space-y-2 pl-4 text-sm leading-5 text-muted-foreground">
              {items.map(item => <li key={item}>{item}</li>)}
            </ul>
          </div>
        ))}
      </div>
      {details.length > 0 && (
        <dl className="grid grid-cols-2 gap-4 border-t pt-5 text-sm md:grid-cols-4">
          {details.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-words font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t pt-4 text-xs text-muted-foreground">
        {source?.url ? (
          <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary">
            {source.domain || 'IPO source'} <ExternalLink size={13} />
          </a>
        ) : <span>Manual figures</span>}
        {Number.isFinite(fetchedAt) && <time dateTime={source?.fetchedAt}>Fetched {new Date(fetchedAt).toLocaleString()}</time>}
      </div>
    </section>
  )
}

export function IpoAdvisor() {
  const [companyName, setCompanyName] = useState('')
  const [manual, setManual] = useState(false)
  const [result, setResult] = useState<IpoAdvisorResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const current = useRef<AbortController | null>(null)

  useEffect(() => () => current.current?.abort(), [])

  function resetAnalysis() {
    current.current?.abort()
    setResult(null)
    setError(null)
    setPending(false)
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || !companyName.trim()) return

    const figures: Record<string, number> = {}
    if (manual) {
      const form = new FormData(event.currentTarget)
      for (const [key, value] of form) {
        if (value !== '') figures[key] = Number(value)
      }
    }

    resetAnalysis()
    const request = new AbortController()
    current.current = request
    setPending(true)
    try {
      const data = await apiFetch<IpoAdvisorResponse>(endpoints.ipoAdvisor(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName: companyName.trim(), ...figures }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
      })
      if (!request.signal.aborted) setResult(data)
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Unable to analyze this IPO. Please try again.')
      }
    } finally {
      if (!request.signal.aborted) setPending(false)
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={analyze} onChange={resetAnalysis} className="panel space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold tracking-tight sm:text-lg">Listing gain analysis</h2>
          <div className="flex gap-1 rounded-lg bg-muted/70 p-1" role="group" aria-label="Data source">
            {['Online lookup', 'Manual entry'].map(label => {
              const isManual = label === 'Manual entry'
              return (
                <button type="button" key={label} aria-pressed={isManual === manual}
                  onClick={() => {
                    if (isManual === manual) return
                    resetAnalysis()
                    setManual(isManual)
                  }}
                  className="h-8 rounded-md px-3 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm dark:aria-pressed:bg-primary/20">
                  {label}
                </button>
              )
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-56 space-y-2 text-sm font-medium">
            <span>IPO company name</span>
            <div className="relative">
              <Search size={17} className="absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={companyName} required maxLength={120} onChange={event => setCompanyName(event.target.value)}
                placeholder="Enter an Indian company name" className="pl-10" />
            </div>
          </label>
          {!manual && <SubmitButton pending={pending} disabled={!companyName.trim()} />}
        </div>
        {manual ? (
          <>
            <p className="text-sm text-muted-foreground">Issue price is required. Leave unknown values blank. An expected listing price overrides the grey market premium.</p>
            <NumericFields fields={pricing} />
            <details className="border-y py-4">
              <summary className="w-fit cursor-pointer text-sm font-medium">Financials and issue structure</summary>
              <div className="mt-4"><NumericFields fields={financials} /></div>
            </details>
            <SubmitButton pending={pending} disabled={!companyName.trim()} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Look up a current or recent Indian IPO on IPOStation, or enter figures from the issue documents.</p>
        )}
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      </form>
      <div aria-live="polite">{result && <IpoResult result={result} />}</div>
    </div>
  )
}

function SubmitButton({ pending, disabled }: { pending: boolean; disabled: boolean }) {
  return (
    <button type="submit" className="primary-button max-sm:w-full" disabled={pending || disabled}>
      {pending ? <LoaderCircle size={17} className="animate-spin" /> : <Calculator size={17} />}
      {pending ? 'Analyzing…' : 'Analyze IPO'}
    </button>
  )
}

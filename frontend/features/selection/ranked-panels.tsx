'use client'

import { formatQuote } from '@/features/market/quotes'
import { percent } from '@/lib/format/currency'
import { clock, shortSymbol } from '../order-blocks/types'
import { rewardRisk } from '../order-blocks/scenarios'
import { quoteLabel, type FastQuote } from './monitor'
import { columns, pattern, pricePath, sessionInterest, shortlist, type Mode } from './selection'
import type { FlowRow, Interest, SelectionProps, Side } from './types'
import styles from './selection.module.css'

export function Profile({ row }: { row: FlowRow }) {
  const values = row.profile
  if (!values) return <MiniPath row={row} />
  const peak = Math.max(...values)
  const span = row.profileHigh - row.profileLow
  const marker = span ? 100 * (row.profileHigh - row.price) / span : 50
  return (
    <svg aria-hidden viewBox="0 0 100 100" className="block size-full" preserveAspectRatio="none">
      {values.map((volume, index) => (
        <rect key={index} x="0" y={100 - (index + 1) * 100 / values.length} width={Math.max(0, volume / peak * 99)}
          height={100 / values.length * 0.84} fill="var(--ink)" fillOpacity={volume === peak ? 0.96 : 0.58} />
      ))}
      <line x2={100} y1={marker} y2={marker} stroke="var(--foreground)" vectorEffect="non-scaling-stroke" strokeDasharray="2 1" opacity=".8" />
    </svg>
  )
}

function MiniPath({ row }: { row: FlowRow }) {
  const { profileHigh, profileLow, path, block } = row
  const retestedAt = block?.retestedAt
  const open = row.price / (1 + row.fromOpenPct / 100)
  const y = (price: number) => profileHigh > profileLow ? 2 + (profileHigh - price) / (profileHigh - profileLow) * 33 : 18
  const x = (time: number) => (time - path[0][0]) * 115 / Math.max(1, row.through - path[0][0])
  const close = (pct: number) => y(open * (1 + pct / 100))
  const points = pricePath(path.map(([time, pct]) => ({ time, x: x(time), y: close(pct) })))
  const touch = path.find(point => retestedAt && point[0] === retestedAt + 300)
  return (
    <svg viewBox="0 0 116 38" className="block size-full" preserveAspectRatio="none" aria-hidden>
      {block && <rect x={x(block.time)} y={y(block.high)} width={115 - x(block.time)}
        height={Math.max(1, y(block.low) - y(block.high))} opacity=".22" fill={block.direction === 'bullish' ? 'var(--success)' : 'var(--destructive)'} />}
      {row.vwap != null && <line x2={115} y1={y(row.vwap)} y2={y(row.vwap)} strokeDasharray="3 2" stroke="var(--muted-foreground)" opacity=".65" />}
      <path d={points} vectorEffect="non-scaling-stroke" fill="none" stroke="var(--tone)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      {touch && <circle cx={x(touch[0])} cy={close(touch[1])} r="2.4" fill="var(--warning)" stroke="var(--card)" />}
    </svg>
  )
}

const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const ratio = (row: FlowRow) => row.volumeRatio5m == null ? '—' : row.volumeRatio5m.toFixed(2) + '×'

function Pick({ row, rank, side, volume, oi, update }: {
  row: FlowRow; rank: number; side: Side; volume: boolean; oi?: Interest; update?: FastQuote
}) {
  const block = row.block
  const bullish = block?.direction === 'bullish'
  const opposing = block && block.direction !== side
  const target = opposing ? undefined : row.targets[0]?.level
  const multiple = block && target && rewardRisk(bullish ? block.high : block.low, bullish ? block.low : block.high, target, 10)?.multiple
  const quote = (value: number) => formatQuote(row.symbol, value)
  const ticks = row.volumeKind === 'ticks'
  const activity = ticks ? 'ticks' : 'vol'
  const recent = row.volumeRatio5m != null ? `5m ${activity} ${ratio(row)}` :
    row.move5mPct != null ? `5m ${percent(row.move5mPct)}` : null
  const through = clock(row.through, row.timeZone, false)
  // Only the price line can use a faster feed. The move, ratio and chart all
  // stay tied to the completed scan so the comparison windows still match.
  const newer = update && update.asOf > row.through ? update : null
  const stamp = newer?.kind === 'quote' ? new Date(newer.asOf * 1000).toLocaleTimeString('en-GB', {
    timeZone: row.timeZone, timeStyle: 'medium',
  }) : newer ? clock(newer.asOf, row.timeZone, false) : through
  const label = newer ? quoteLabel(newer) : row.interval + 'm close'
  return (
    <>
      <span className="flex w-full items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="text-[11px] font-semibold text-[var(--tone)]">#{rank}</span>
          <strong className="truncate text-[13px]">{shortSymbol(row.symbol)}</strong>
        </span>
        <span className="max-w-[56%] shrink-0 truncate text-[10px] font-medium text-muted-foreground">
          {volume ? `${row.volume5m == null ? '—' : count.format(row.volume5m)} ${ticks ? 'ticks' : 'shares'} · ${through}` :
            oi ? `${pattern(oi) || 'Futures'} · OI ${percent(oi.changePct)}` : row.sector}
        </span>
      </span>
      <span className="mt-1 flex h-10 w-full items-center gap-2">
        <span className="min-w-[38%] max-w-[68%]">
          <span className="flex items-center gap-1.5">
            <span className="text-[21px] leading-6 font-semibold tracking-tight">{percent(volume ? row.move5mPct : row.changePct)}</span>
            <span className="truncate rounded bg-background/50 px-1 py-0.5 text-[10px] leading-3 font-semibold text-[var(--tone)]">
              {volume ? `${ratio(row)} ${activity}` : `${row.strength.toFixed(2)}× range`}
            </span>
          </span>
          <span className={'block truncate text-[11px] tabular-nums ' + (newer ? 'text-primary' : 'text-muted-foreground')}>
            {formatQuote(row.symbol, newer?.price ?? row.price, row.currencySymbol)} · {label} {stamp}
          </span>
        </span>
        <span className="flex h-full min-w-0 flex-1 flex-col">
          {!volume && recent && <span className="truncate text-right text-[10px] leading-3 font-medium text-muted-foreground">{recent}</span>}
          <span className="min-h-0 flex-1"><MiniPath row={row} /></span>
        </span>
      </span>
      <span className="mt-1.5 flex w-full flex-wrap items-center justify-between gap-x-1 text-[10px] font-medium">
        {block ? (
          <span className={block.direction === 'bullish' ? 'text-success' : 'text-destructive'}>
            {bullish ? 'Demand' : 'Supply'} {quote(block.low)}–{quote(block.high)}
          </span>
        ) : <span className="text-muted-foreground">No active block</span>}
        {opposing ? <span className="text-warning">Opposing zone</span> :
          block?.retestedAt && <span>Tap {clock(block.retestedAt + 300, row.timeZone, false)}</span>}
        {multiple != null && <span>{multiple.toFixed(2)}R</span>}
      </span>
    </>
  )
}

interface PanelsProps extends SelectionProps {
  side: Side
  mode: Mode
  interest: Record<string, Interest>
  quotes?: Record<string, FastQuote>
}

export function RankedPanels({ side, mode, rows, interest, quotes, onSelect, onHighlight, highlight }: PanelsProps) {
  const up = side === 'bullish'
  const volume = mode === '5m volume'
  const title = volume ? (up ? 'Up · 5m' : 'Down · 5m') : (up ? 'Bullish' : 'Bearish')
  const visible = rows.slice(0, 20)
  const picks = shortlist(visible, mode, interest)
  const profiles = visible.filter(row => row.profile)
  const label = !profiles.length ? 'Price paths' :
    profiles.some(row => row.volumeKind === 'ticks') ? 'Activity by price' : 'Volume by price'
  function controls(row: FlowRow, kind: string) {
    return {
      'aria-label': `Open ${row.symbol} ${kind}`,
      'data-active': highlight === row.symbol,
      onClick: () => onSelect(row.symbol),
      onMouseEnter: () => onHighlight(row.symbol), onMouseLeave: () => onHighlight(''),
      onFocus: () => onHighlight(row.symbol), onBlur: () => onHighlight(''),
    }
  }
  return (
    <>
      <section aria-label={title + ' profiles'} className={up ? styles.upGrid : styles.downGrid} data-small={visible.length <= 3}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[13px] font-semibold text-[var(--tone)]">{title} · {rows.length}</h2>
          <span className="text-[11px] text-muted-foreground">{visible.length === 20 && 'Top 20 · '}{label}</span>
        </div>
        {!visible.length ? <div className="panel grid place-content-center p-4 text-center text-xs leading-5 text-muted-foreground">
          {volume ? `No 5m ${up ? 'gains' : 'declines'} meet this filter. Ratios need 25 minutes of uninterrupted volume or tick data.` :
            `No ${side} qualifiers.`}
        </div> :
          <div className={styles.matrix}>
            {columns(visible).map((group, i) => (
              <div key={i} className={styles.column} data-dense={group.length >= 7} style={{ flex: group.length >= 7 ? 1 : group.length >= 5 ? 1.13 : group.length === 4 ? 1.24 : 1.42 }}>
                {group.map(row => {
                  const rank = visible.indexOf(row) + 1
                  const oi = group.length <= 3 && sessionInterest(row, interest[row.symbol])
                  const profileTitle = row.poc != null ? 'Peak at ' + formatQuote(row.symbol, row.poc, row.currencySymbol) : 'Price path · No volume'
                  return (
                    <button key={row.symbol} {...controls(row, 'profile')} data-flow-tile={row.symbol} className={styles.tile}
                      title={`${row.symbol} · ${volume ? '5m ' + percent(row.move5mPct) + ' · ' + ratio(row) : row.strength.toFixed(2) + '×'} · ${profileTitle}`}>
                      <span className="flex w-full items-center justify-between gap-1 font-semibold">
                        <span className="truncate">{shortSymbol(row.symbol)}</span>
                        <span className={styles.rank + ' text-[9px] text-[var(--tone)]'}>{rank}</span>
                      </span>
                      <span className="text-[var(--tone)]">{volume ? ratio(row) : percent(row.fromOpenPct)}</span>
                      <span className="mt-px block w-full min-h-0 flex-1"><Profile row={row} /></span>
                      {volume && group.length <= 3 ? <span className="pt-0.5 text-[10px]">{percent(row.move5mPct)} · 5m</span> :
                        oi && <span className="truncate pt-0.5 text-[9px] text-muted-foreground">{pattern(oi) || 'OI unavailable'}</span>}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>}
      </section>
      <section aria-label={title + ' focus'} className={up ? styles.upList : styles.downList}>
        <h2 className="flex items-center justify-between text-[13px] font-semibold">
          <span>{title} focus</span>
          <span className="text-[11px] font-normal text-muted-foreground">{volume ? '5m change' : 'Day change'} · {picks.length} of 3</span>
        </h2>
        {!picks.length ? (
          <div className="panel grid place-content-center p-5 text-center text-xs leading-5 text-muted-foreground">
            {volume ? (visible.length ? 'No volume leaders passed the opening gap check.' : 'Waiting for qualifying 5m moves.') :
              mode === 'Leaders' ? 'No qualifying leaders.' : mode === 'Retested' ? 'No aligned retests in the top 20.' : 'No matching build-up for this session.'}
          </div>
        ) : (
          <div className="grid auto-rows-fr gap-1.5">
            {picks.map(row => (
              <button className={styles.pick} key={row.symbol} {...controls(row, 'focus chart')}>
                <Pick row={row} rank={visible.indexOf(row) + 1} side={side} volume={volume}
                  oi={sessionInterest(row, interest[row.symbol])} update={quotes?.[row.symbol]} />
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

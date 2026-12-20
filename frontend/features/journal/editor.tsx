'use client'

import * as Dialog from '@radix-ui/react-dialog'
import { useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { currencies, currencyFor, netMinor, tradeSchema, type Trade } from './model'
import { amount, color, control, displayDate } from './presentation'

export type Action = { kind: 'new' | 'edit' | 'delete'; row: Trade }

interface Props {
  action: Action
  onClose: () => void
  onSave: (next: Trade | null) => void
}

const numbers = [
  ['entry', 'Entry price'], ['exit', 'Exit price'], ['quantity', 'Quantity'], ['costs', 'Total costs'],
] as const

export function TradeEditor({ action, onClose, onSave }: Props) {
  const deleting = action.kind === 'delete'
  const [row, setRow] = useState(action.row)
  const [manualCurrency, setManualCurrency] = useState(action.kind !== 'new')
  const [error, setError] = useState('')
  const result = tradeSchema.safeParse(row)
  const net = result.success ? netMinor(result.data) : null
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!result.success) {
      const issue = result.error.issues[0]
      const field = numbers.find(([key]) => key === issue.path[0])
      setError((field ? field[1] + ' · ' : '') + issue.message)
      return
    }
    onSave(result.data)
  }
  function field(key: keyof Trade) {
    return {
      name: key, value: row[key],
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const value = event.target.value
        if (key === 'currency') setManualCurrency(true)
        setError('')
        setRow({
          ...row, [key]: value,
          ...(key === 'symbol' && !manualCurrency && value.trim() && { currency: currencyFor(value.trim().toUpperCase()) }),
        })
      },
    }
  }
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/55" />
        <Dialog.Content className="panel fixed left-1/2 top-1/2 z-50 max-h-[92dvh] w-[min(95vw,510px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-4 shadow-xl outline-none sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="text-lg font-semibold">{deleting ? 'Delete trade?' : action.kind === 'new' ? 'Log trade' : 'Edit trade'}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close"><X size={18} /></Dialog.Close>
          </div>
          <Dialog.Description className="mt-1 text-sm text-muted-foreground">
            {deleting ? `This will permanently remove the ${row.symbol} trade closed on ${displayDate(row.closed)}.` :
              'Enter quantity in units, including any lot multiplier. Combine entry and exit fees in total costs.'}
          </Dialog.Description>
          {deleting ? (
            <div className="mt-6 flex justify-end gap-2">
              <Dialog.Close className="h-10 rounded-lg border px-4 text-sm">Cancel</Dialog.Close>
              <button className="primary-button bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => onSave(null)}>Delete trade</button>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5 space-y-4" autoComplete="off">
              <div className="grid grid-cols-2 gap-3 text-xs font-medium text-muted-foreground [&>label]:grid [&>label]:min-w-0 [&>label]:gap-1.5">
                <label className="col-span-2">Symbol
                  <input className={cn(control, 'uppercase')} {...field('symbol')} placeholder="RELIANCE.NS" required maxLength={32} />
                </label>
                <label>Currency
                  <select className={control} {...field('currency')}>{currencies.map(c => <option key={c}>{c}</option>)}</select>
                </label>
                <label>Side
                  <select className={control} {...field('side')}><option>Long</option><option>Short</option></select>
                </label>
                <label>Entry date<input className={control} type="date" {...field('opened')} required /></label>
                <label>Exit date<input className={control} type="date" {...field('closed')} required /></label>
                {numbers.map(([key, label]) => (
                  <label key={key}>{label}
                    <input className={control} {...field(key)} inputMode="decimal" maxLength={21} required placeholder="0" />
                  </label>
                ))}
                <label className="col-span-2">Setup tag
                  <input className={control} {...field('tag')} maxLength={48} placeholder="Order block retest" />
                </label>
                <label className="col-span-2">Notes
                  <textarea className={cn(control, 'h-16 resize-y py-2')} {...field('notes')} maxLength={1000} placeholder="What worked? What would you change?" />
                </label>
              </div>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <div>
                  <div className="text-xs text-muted-foreground">Net P&amp;L</div>
                  <output className={cn('font-semibold', net !== null && color(net))}>{net === null ? '—' : amount(net, row.currency)}</output>
                </div>
                <button className="primary-button" type="submit">{action.kind === 'new' ? 'Save trade' : 'Save changes'}</button>
              </div>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

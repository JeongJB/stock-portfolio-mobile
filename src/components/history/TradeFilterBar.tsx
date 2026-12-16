import { useState } from 'react'
import type { TradeSearchFilter, TradeType } from '../../api/types'
import { isFilterEmpty } from './tradeFilter'

interface Props {
  filter: TradeSearchFilter
  tickers: string[]
  onChange: (filter: TradeSearchFilter) => void
}

const TYPE_OPTIONS: { type: TradeType; label: string }[] = [
  { type: 'BUY', label: '매수' },
  { type: 'SELL', label: '매도' },
  { type: 'DIVIDEND', label: '배당' },
  { type: 'DEPOSIT', label: '입금' },
  { type: 'WITHDRAW', label: '출금' },
]

const inputClass =
  'min-h-[40px] rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100'

// 거래 내역 필터: 종류(복수 선택) · 종목 · 기간(KST) · 종목/메모 검색어.
export function TradeFilterBar({ filter, tickers, onChange }: Props) {
  // 검색어는 입력 중마다 조회하지 않도록 로컬 상태로 두고 제출(엔터·검색 버튼) 시 반영한다.
  const [text, setText] = useState(filter.text ?? '')
  const selected = new Set(filter.types ?? [])

  const toggleType = (type: TradeType) => {
    const next = new Set(selected)
    if (next.has(type)) next.delete(type)
    else next.add(type)
    onChange({ ...filter, types: TYPE_OPTIONS.map((o) => o.type).filter((t) => next.has(t)) })
  }

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="거래 종류">
        {TYPE_OPTIONS.map((o) => {
          const active = selected.has(o.type)
          return (
            <button
              key={o.type}
              type="button"
              aria-pressed={active}
              onClick={() => toggleType(o.type)}
              className={`min-h-[36px] rounded-full border px-3 py-1 text-xs ${
                active
                  ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                  : 'border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {o.label}
            </button>
          )
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          종목
          <select
            className={inputClass}
            value={filter.ticker ?? ''}
            onChange={(e) => onChange({ ...filter, ticker: e.target.value || undefined })}
          >
            <option value="">전체</option>
            {tickers.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <form
          className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400"
          onSubmit={(e) => {
            e.preventDefault()
            onChange({ ...filter, text: text.trim() || undefined })
          }}
        >
          <label htmlFor="trade-search-text">검색 (종목·메모)</label>
          <input
            id="trade-search-text"
            type="search"
            enterKeyHint="search"
            className={inputClass}
            value={text}
            placeholder="예: 월급"
            onChange={(e) => setText(e.target.value)}
            onBlur={() => {
              if ((filter.text ?? '') !== text.trim()) onChange({ ...filter, text: text.trim() || undefined })
            }}
          />
        </form>
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          시작일
          <input
            type="date"
            className={inputClass}
            value={filter.from ?? ''}
            max={filter.to}
            onChange={(e) => onChange({ ...filter, from: e.target.value || undefined })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          종료일
          <input
            type="date"
            className={inputClass}
            value={filter.to ?? ''}
            min={filter.from}
            onChange={(e) => onChange({ ...filter, to: e.target.value || undefined })}
          />
        </label>
      </div>

      {!isFilterEmpty(filter) && (
        <button
          type="button"
          onClick={() => {
            setText('')
            onChange({})
          }}
          className="min-h-[36px] rounded border border-slate-300 px-3 py-1 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          필터 초기화
        </button>
      )}
    </section>
  )
}

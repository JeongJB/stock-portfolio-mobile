import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { updateSector } from '../../api/client'
import type { PositionView } from '../../api/types'
import { useCurrency } from '../../app/currencyContext'
import { formatMoney, formatQty, formatSignedMoney, maskedMoney, maskedSignedMoney, pnlColorClass } from '../../app/format'
import { useToast } from '../../app/toastContext'
import { BottomSheet, DetailRows } from '../BottomSheet'
import { changePctColorClass, computeTotalReturnPct, formatChangePct } from './positionFormat'
import { WeekRangeBar } from './WeekRangeBar'

const SECTOR_MAX_LENGTH = 30

interface Props {
  position: PositionView
  /** 다른 종목들의 분류 (입력 자동완성) */
  sectorSuggestions: string[]
  masked: boolean
  onClose: () => void
  onRebalance: (ticker: string) => void
}

// 종목 상세: 수량·평단·손익·52주 위치, 분류 변경(기존 "분류" 탭), 매수/매도·리밸런싱·거래 내역 바로가기.
export function PositionDetailSheet({ position: p, sectorSuggestions, masked, onClose, onRebalance }: Props) {
  const { currency } = useCurrency()
  const isUsd = currency === 'USD'
  const quoteFailed = p.lastPriceUsd == null
  const totalReturnPct = computeTotalReturnPct(p.lastPriceUsd, p.avgCostUsd)
  const marketValue = isUsd ? p.marketValueUsd : p.marketValueKrw
  const pnl = isUsd ? p.unrealizedPnlUsd : p.unrealizedPnlKrw
  const money = (v: string | null) => (masked ? maskedMoney(currency) : formatMoney(v, currency))
  const signed = (v: string | null) => (masked ? maskedSignedMoney(currency) : formatSignedMoney(v, currency))

  return (
    <BottomSheet
      onClose={onClose}
      title={
        <span className="flex items-baseline gap-2">
          {p.ticker}
          {p.sector && <span className="truncate text-sm font-normal text-slate-500 dark:text-slate-400">{p.sector}</span>}
        </span>
      }
      aside={
        <span className="text-right text-sm tabular-nums">
          <span className="block font-medium text-slate-800 dark:text-slate-100">
            {quoteFailed ? '시세 없음' : formatMoney(isUsd ? p.lastPriceUsd : p.lastPriceKrw, currency)}
          </span>
          <span className={`block text-xs ${changePctColorClass(p.dailyChangePct)}`}>{formatChangePct(p.dailyChangePct)}</span>
        </span>
      }
    >
      <DetailRows
        rows={[
          { label: '수량', value: `${formatQty(p.qty)}주` },
          { label: '평단', value: formatMoney(isUsd ? p.avgCostUsd : p.avgCostKrw, currency) },
          { label: '평가액', value: quoteFailed ? '—' : money(marketValue) },
          {
            label: '평가손익 (배당 포함)',
            value: quoteFailed ? '—' : signed(pnl),
            valueClass: quoteFailed ? '' : pnlColorClass(pnl),
          },
          { label: '수익률 (평단 대비)', value: formatChangePct(totalReturnPct), valueClass: changePctColorClass(totalReturnPct) },
          { label: '비중', value: p.weight == null ? '—' : `${(Number(p.weight) * 100).toFixed(2)}%` },
        ]}
      />
      {!quoteFailed && (
        <div className="mt-3">
          <div className="mb-1 text-xs text-slate-500 dark:text-slate-400">52주 범위 내 위치</div>
          <WeekRangeBar low={p.weekLow52Usd} high={p.weekHigh52Usd} current={p.lastPriceUsd} ratio={p.weekRangeRatio} />
        </div>
      )}

      <SectorEditor key={p.ticker} ticker={p.ticker} current={p.sector ?? ''} suggestions={sectorSuggestions} />

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Link to={`/trades?type=BUY&ticker=${encodeURIComponent(p.ticker)}`} className={actionClass}>
          매수
        </Link>
        <Link to={`/trades?type=SELL&ticker=${encodeURIComponent(p.ticker)}`} className={actionClass}>
          매도
        </Link>
        <button
          type="button"
          className={actionClass}
          disabled={quoteFailed}
          onClick={() => {
            onClose()
            onRebalance(p.ticker)
          }}
        >
          비중 리밸런싱
        </button>
        <Link to={`/history?ticker=${encodeURIComponent(p.ticker)}`} className={actionClass}>
          거래 내역
        </Link>
      </div>
    </BottomSheet>
  )
}

const actionClass =
  'inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800'

function SectorEditor({ ticker, current, suggestions }: { ticker: string; current: string; suggestions: string[] }) {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [value, setValue] = useState(current)
  const mutation = useMutation({
    mutationFn: (s: string | null) => updateSector(ticker, s),
    onSuccess: (data) => {
      showToast(data.sector ? `${data.ticker} 분류를 '${data.sector}'(으)로 바꿨습니다` : `${data.ticker} 분류를 지웠습니다`, 'success')
      void queryClient.invalidateQueries({ queryKey: ['portfolio'] })
      void queryClient.invalidateQueries({ queryKey: ['backup-status'] })
    },
  })
  const dirty = value.trim() !== current
  const listId = `sector-suggestions-${ticker}`
  return (
    <form
      className="mt-4 space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (!dirty || mutation.isPending) return
        mutation.mutate(value.trim() || null)
      }}
    >
      <label htmlFor={`sector-${ticker}`} className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
        <span>분류 (트리맵 묶음)</span>
        <span>
          {value.length}/{SECTOR_MAX_LENGTH}
        </span>
      </label>
      <div className="flex gap-2">
        <input
          id={`sector-${ticker}`}
          list={listId}
          value={value}
          maxLength={SECTOR_MAX_LENGTH}
          placeholder="예: 빅테크, 반도체, 고배당 (비우면 미지정)"
          onChange={(e) => setValue(e.target.value)}
          className="min-h-[44px] min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        <datalist id={listId}>
          {suggestions.filter((s) => s !== current).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button
          type="submit"
          disabled={!dirty || mutation.isPending}
          className="min-h-[44px] rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-300 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:disabled:bg-slate-700 dark:disabled:text-slate-400"
        >
          {mutation.isPending ? '저장 중' : '저장'}
        </button>
      </div>
      {mutation.error && <p className="text-xs text-rose-600 dark:text-rose-400">{mutation.error.message}</p>}
    </form>
  )
}

import type { PositionView } from '../../api/types'
import { useCurrency } from '../../app/currencyContext'
import {
  formatMoney,
  formatQty,
  formatSignedMoney,
  maskedMoney,
  maskedSignedMoney,
  pnlColorClass,
} from '../../app/format'
import { changePctColorClass, computeTotalReturnPct, formatChangePct } from './positionFormat'
import { WeekRangeBar } from './WeekRangeBar'

interface Props {
  positions: PositionView[]
  /** 평가액 / 평가손익만 가린다. 당일/수익률/52주 위치는 영향 없음. */
  masked?: boolean
  /** 종목을 누르면 상세 시트를 연다. */
  onSelect: (ticker: string) => void
}

/**
 * 보유 종목. 휴대폰은 카드 목록(가로 스크롤 없이 핵심 값만), 넓은 화면은 표.
 * 어느 쪽이든 종목을 누르면 상세 시트(분류 변경·매수/매도·리밸런싱)가 열린다.
 */
export function PositionsTable({ positions, masked = false, onSelect }: Props) {
  const { currency } = useCurrency()
  const unit = currency === 'USD' ? 'USD' : 'KRW'

  // 평가액 내림차순. null 행은 맨 뒤.
  const sorted = [...positions].sort((a, b) => {
    const aMv = currency === 'USD' ? a.marketValueUsd : a.marketValueKrw
    const bMv = currency === 'USD' ? b.marketValueUsd : b.marketValueKrw
    if (aMv == null && bMv == null) return 0
    if (aMv == null) return 1
    if (bMv == null) return -1
    return Number(bMv) - Number(aMv)
  })

  if (sorted.length === 0) {
    return (
      <section className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
        보유 종목이 없습니다.
      </section>
    )
  }

  return (
    <>
      <section className="rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 sm:hidden">
        <h2 className="px-4 pt-3 text-sm font-medium text-slate-500 dark:text-slate-400">보유 종목 {sorted.length}</h2>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {sorted.map((p) => (
            <PositionCard key={p.ticker} position={p} currency={currency} masked={masked} onSelect={onSelect} />
          ))}
        </ul>
      </section>

      <section className="hidden overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900 sm:block">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">
            <tr>
              <Th align="left">티커</Th>
              <Th>당일</Th>
              <Th>수익률</Th>
              <Th>평가액 ({unit})</Th>
              <Th>평가손익 ({unit})</Th>
              <Th>52주 위치</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {sorted.map((p) => (
              <Row key={p.ticker} position={p} currency={currency} masked={masked} onSelect={onSelect} />
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}

function rowValues(position: PositionView, currency: 'USD' | 'KRW', masked: boolean) {
  const isUsd = currency === 'USD'
  const marketValue = isUsd ? position.marketValueUsd : position.marketValueKrw
  const pnl = isUsd ? position.unrealizedPnlUsd : position.unrealizedPnlKrw
  const quoteFailed = position.lastPriceUsd == null
  return {
    quoteFailed,
    pnl,
    totalReturnPct: computeTotalReturnPct(position.lastPriceUsd, position.avgCostUsd),
    marketValueText: quoteFailed ? '—' : masked ? maskedMoney(currency) : formatMoney(marketValue, currency),
    pnlText: quoteFailed ? '—' : masked ? maskedSignedMoney(currency) : formatSignedMoney(pnl, currency),
  }
}

function QuoteFailedBadge() {
  return (
    <span
      className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-normal text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
      title="시세 조회 실패"
    >
      시세 없음
    </span>
  )
}

function PositionCard({
  position: p,
  currency,
  masked,
  onSelect,
}: {
  position: PositionView
  currency: 'USD' | 'KRW'
  masked: boolean
  onSelect: (ticker: string) => void
}) {
  const v = rowValues(p, currency, masked)
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(p.ticker)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50 dark:active:bg-slate-800/60"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{p.ticker}</span>
            {v.quoteFailed && <QuoteFailedBadge />}
          </div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">
            {formatQty(p.qty)}주{p.sector ? ` · ${p.sector}` : ''}
          </div>
        </div>
        <div className="text-right tabular-nums">
          <div className="font-medium">{v.marketValueText}</div>
          <div className="text-xs">
            <span className="text-slate-500 dark:text-slate-400">당일 </span>
            <span className={changePctColorClass(p.dailyChangePct)}>{formatChangePct(p.dailyChangePct)}</span>
            <span className="text-slate-400"> · </span>
            <span className={changePctColorClass(v.totalReturnPct)}>{formatChangePct(v.totalReturnPct)}</span>
          </div>
        </div>
        <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" aria-hidden="true">
          <path fillRule="evenodd" d="M8.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L11.94 10 8.22 6.28a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
        </svg>
      </button>
    </li>
  )
}

function Row({
  position,
  currency,
  masked,
  onSelect,
}: {
  position: PositionView
  currency: 'USD' | 'KRW'
  masked: boolean
  onSelect: (ticker: string) => void
}) {
  const v = rowValues(position, currency, masked)
  const rowClass = v.quoteFailed ? 'bg-slate-100 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400' : ''

  return (
    <tr className={rowClass}>
      <Td align="left" className="font-medium">
        <button
          type="button"
          className="rounded underline decoration-dotted underline-offset-4 hover:text-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:text-blue-400"
          onClick={() => onSelect(position.ticker)}
          aria-haspopup="dialog"
          title="종목 상세"
        >
          {position.ticker}
        </button>
        {v.quoteFailed && (
          <span className="ml-2">
            <QuoteFailedBadge />
          </span>
        )}
      </Td>
      <Td className={changePctColorClass(position.dailyChangePct)}>{formatChangePct(position.dailyChangePct)}</Td>
      <Td className={changePctColorClass(v.totalReturnPct)}>{formatChangePct(v.totalReturnPct)}</Td>
      <Td>{v.marketValueText}</Td>
      <Td className={v.quoteFailed ? '' : pnlColorClass(v.pnl)}>{v.pnlText}</Td>
      <Td className="min-w-35">
        <WeekRangeBar
          low={position.weekLow52Usd}
          high={position.weekHigh52Usd}
          current={position.lastPriceUsd}
          ratio={position.weekRangeRatio}
        />
      </Td>
    </tr>
  )
}

function Th({ children, align = 'right' }: { children: React.ReactNode; align?: 'left' | 'right' }) {
  return (
    <th scope="col" className={`whitespace-nowrap px-3 py-2 ${align === 'left' ? 'text-left' : 'text-right'}`}>
      {children}
    </th>
  )
}

function Td({
  children,
  align = 'right',
  className = '',
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <td
      className={`whitespace-nowrap px-3 py-2 tabular-nums ${align === 'left' ? 'text-left' : 'text-right'} ${className}`}
    >
      {children}
    </td>
  )
}

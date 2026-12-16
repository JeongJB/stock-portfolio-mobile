import type { TradeView } from '../../api/types'
import { formatKstDateTime, formatMoney, formatQty } from '../../app/format'
import { TYPE_META, computeAmountUsd } from './tradeFormat'

interface Props {
  trades: TradeView[]
  onDelete: (trade: TradeView) => void
  onEdit: (trade: TradeView) => void
  /** 휴대폰 카드 목록에서 거래를 누르면 상세 시트를 연다 */
  onSelect: (trade: TradeView) => void
  // 거래가 0건일 때 문구 (필터 적용 중이면 다른 안내)
  emptyMessage?: string
  // 진행 중 거래 id (삭제 모달에서 확인 후 mutation 진행 중) — 해당 행의 휴지통 disable.
  pendingDeleteId?: string | null
}

export function TradeHistoryTable({ trades, onDelete, onEdit, onSelect, emptyMessage, pendingDeleteId }: Props) {
  if (trades.length === 0) {
    return (
      <section className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300">
        {emptyMessage ?? '거래 내역이 없습니다.'}
      </section>
    )
  }

  return (
    <>
    <TradeCardList trades={trades} onSelect={onSelect} />
    <section className="hidden overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">
          <tr>
            <Th align="left" className="sticky left-0 z-10 bg-slate-50 dark:bg-slate-800">시각 (KST)</Th>
            <Th align="left">종류</Th>
            <Th align="left">종목</Th>
            <Th>수량</Th>
            <Th>단가 (USD)</Th>
            <Th>금액 (USD)</Th>
            <Th align="left">비고</Th>
            <Th>관리</Th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
          {trades.map((t) => (
            <Row
              key={t.tradeId}
              trade={t}
              onDelete={onDelete}
              onEdit={onEdit}
              isPending={pendingDeleteId === t.tradeId}
            />
          ))}
        </tbody>
      </table>
    </section>
    </>
  )
}

/** "2026-11" → "2026년 11월" (KST 기준 월) */
function kstMonthKey(iso: string): string {
  return formatKstDateTime(iso).slice(0, 7)
}

/** 휴대폰용: 월별로 묶은 카드 목록. 한 줄에 종류·종목·금액, 아래 줄에 날짜와 수량×단가/메모. */
function TradeCardList({ trades, onSelect }: { trades: TradeView[]; onSelect: (t: TradeView) => void }) {
  const groups: { month: string; trades: TradeView[] }[] = []
  for (const t of trades) {
    const month = kstMonthKey(t.executedAt)
    const last = groups[groups.length - 1]
    if (last && last.month === month) last.trades.push(t)
    else groups.push({ month, trades: [t] })
  }
  return (
    <div className="space-y-4 sm:hidden">
      {groups.map((g) => (
        <section key={g.month}>
          <h3 className="mb-1 px-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            {g.month.slice(0, 4)}년 {Number(g.month.slice(5, 7))}월
          </h3>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
            {g.trades.map((t) => (
              <TradeCard key={t.tradeId} trade={t} onSelect={onSelect} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function TradeCard({ trade: t, onSelect }: { trade: TradeView; onSelect: (t: TradeView) => void }) {
  const meta = TYPE_META[t.type]
  const amount = computeAmountUsd(t)
  const isAsset = t.type === 'BUY' || t.type === 'SELL'
  const title = t.type === 'DEPOSIT' || t.type === 'WITHDRAW' ? (t.memo ?? meta.label) : (t.ticker ?? '—')
  const detail = isAsset ? `${formatQty(t.qty)}주 × ${formatMoney(t.price, 'USD')}` : null
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(t)}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left active:bg-slate-50 dark:active:bg-slate-800/60"
      >
        <span className={`w-10 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-medium ${meta.badgeClass}`}>
          {meta.label}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{title}</span>
          <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
            {formatKstDateTime(t.executedAt).slice(5, 16)}
            {detail ? ` · ${detail}` : ''}
          </span>
        </span>
        <span className="text-right tabular-nums">
          <span className="block font-medium">{amount != null ? formatMoney(amount, 'USD') : '—'}</span>
          {t.realizedPnlUsd != null && (
            <span className={`block text-xs ${Number(t.realizedPnlUsd) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              실현 {Number(t.realizedPnlUsd) >= 0 ? '+' : ''}{formatMoney(t.realizedPnlUsd, 'USD')}
            </span>
          )}
        </span>
      </button>
    </li>
  )
}

function Row({
  trade,
  onDelete,
  onEdit,
  isPending,
}: {
  trade: TradeView
  onDelete: (trade: TradeView) => void
  onEdit: (trade: TradeView) => void
  isPending: boolean
}) {
  const meta = TYPE_META[trade.type]
  // 금액 컬럼: BUY/SELL 은 qty * price, DEPOSIT/WITHDRAW/DIVIDEND 는 cashAmount.
  const amountUsd = computeAmountUsd(trade)
  const showTicker = trade.type !== 'DEPOSIT' && trade.type !== 'WITHDRAW'
  const showQty = trade.type === 'BUY' || trade.type === 'SELL'
  const showPrice = trade.type === 'BUY' || trade.type === 'SELL'
  const showMemo = trade.type === 'DEPOSIT' || trade.type === 'WITHDRAW'

  return (
    <tr>
      <Td align="left" className="sticky left-0 z-10 bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200">
        {formatKstDateTime(trade.executedAt)}
      </Td>
      <Td align="left">
        <span
          className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${meta.badgeClass}`}
        >
          {meta.label}
        </span>
      </Td>
      <Td align="left" className="font-medium">
        {showTicker ? (trade.ticker ?? '—') : '—'}
      </Td>
      <Td>{showQty ? formatQty(trade.qty) : '—'}</Td>
      <Td>{showPrice ? formatMoney(trade.price, 'USD') : '—'}</Td>
      <Td>{amountUsd != null ? formatMoney(amountUsd, 'USD') : '—'}</Td>
      <Td align="left" wrap className="max-w-xs break-words text-slate-600 dark:text-slate-300">
        {showMemo ? (trade.memo ?? '—') : '—'}
      </Td>
      <Td className="space-x-1">
        <button
          type="button"
          onClick={() => onEdit(trade)}
          disabled={isPending}
          aria-label="거래 수정"
          title="거래 수정"
          className="inline-flex min-h-[44px] w-11 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          <PencilIcon />
        </button>
        <button
          type="button"
          onClick={() => onDelete(trade)}
          disabled={isPending}
          aria-label="거래 삭제"
          title="거래 삭제"
          className="inline-flex min-h-[44px] w-11 items-center justify-center rounded-md text-slate-500 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
        >
          <TrashIcon />
        </button>
      </Td>
    </tr>
  )
}

// 단순 인라인 SVG — 별도 아이콘 라이브러리 의존 회피.
function PencilIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  )
}

function Th({
  children,
  align = 'right',
  className = '',
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
}) {
  return (
    <th
      scope="col"
      className={`whitespace-nowrap px-3 py-2 ${align === 'left' ? 'text-left' : 'text-right'} ${className}`}
    >
      {children}
    </th>
  )
}

function Td({
  children,
  align = 'right',
  className = '',
  wrap = false,
}: {
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
  // 비고 셀처럼 긴 텍스트는 wrap 허용. 기본은 nowrap 으로 가로 스크롤 시 컬럼 정렬 유지.
  wrap?: boolean
}) {
  return (
    <td
      className={`${wrap ? 'whitespace-pre-wrap' : 'whitespace-nowrap'} px-3 py-2 tabular-nums ${align === 'left' ? 'text-left' : 'text-right'} ${className}`}
    >
      {children}
    </td>
  )
}

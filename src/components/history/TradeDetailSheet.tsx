import type { TradeView } from '../../api/types'
import { formatKstDateTime, formatMoney, formatQty } from '../../app/format'
import { BottomSheet, DetailRows } from '../BottomSheet'
import { TYPE_META, computeAmountUsd } from './tradeFormat'

interface Props {
  trade: TradeView
  onClose: () => void
  onEdit: (trade: TradeView) => void
  onDelete: (trade: TradeView) => void
}

// 휴대폰 거래 내역에서 거래를 누르면 열리는 상세. 수정·삭제는 여기서 기존 모달로 넘긴다.
export function TradeDetailSheet({ trade: t, onClose, onEdit, onDelete }: Props) {
  const meta = TYPE_META[t.type]
  const amount = computeAmountUsd(t)
  const rows: { label: string; value: string; valueClass?: string }[] = [{ label: '시각', value: formatKstDateTime(t.executedAt) }]
  if (t.ticker) rows.push({ label: '종목', value: t.ticker })
  if (t.qty) rows.push({ label: '수량', value: `${formatQty(t.qty)}주` })
  if (t.price) rows.push({ label: '단가', value: formatMoney(t.price, 'USD') })
  if (t.fee && Number(t.fee) !== 0) rows.push({ label: '수수료', value: formatMoney(t.fee, 'USD') })
  if (amount != null) rows.push({ label: t.qty ? '금액 (수량×단가)' : '금액', value: formatMoney(amount, 'USD') })
  if (t.realizedPnlUsd != null) {
    const n = Number(t.realizedPnlUsd)
    rows.push({
      label: '실현 손익',
      value: `${n >= 0 ? '+' : ''}${formatMoney(t.realizedPnlUsd, 'USD')}`,
      valueClass: n >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400',
    })
  }
  if (t.memo) rows.push({ label: '메모', value: t.memo })

  return (
    <BottomSheet
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-sm font-medium ${meta.badgeClass}`}>{meta.label}</span>
          {t.ticker && <span>{t.ticker}</span>}
        </span>
      }
    >
      <DetailRows rows={rows} />
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => onEdit(t)}
          className="min-h-[44px] rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          수정
        </button>
        <button
          type="button"
          onClick={() => onDelete(t)}
          className="min-h-[44px] rounded-lg border border-rose-300 px-3 py-2 text-sm font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400 dark:hover:bg-rose-950/40"
        >
          삭제
        </button>
      </div>
    </BottomSheet>
  )
}

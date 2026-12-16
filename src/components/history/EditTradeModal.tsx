import { useEffect, useState } from 'react'
import type { RecordTradeRequest, TradeView } from '../../api/types'

interface Props {
  trade: TradeView
  isPending: boolean
  errorMessage: string | null
  onCancel: () => void
  onSubmit: (req: RecordTradeRequest) => void
}

const TYPE_LABEL: Record<TradeView['type'], string> = {
  BUY: '매수',
  SELL: '매도',
  DEPOSIT: '입금',
  WITHDRAW: '출금',
  DIVIDEND: '배당',
}

const MEMO_MAX_LENGTH = 200

const inputClass =
  'w-full min-h-[44px] rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none disabled:bg-slate-100 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:disabled:bg-slate-800'

/** "10.000000" → "10", "12.3400" → "12.34" (입력칸 표시용). */
function trimDecimal(v: string | undefined): string {
  if (!v) return ''
  return v.includes('.') ? v.replace(/0+$/, '').replace(/\.$/, '') : v
}

/** ISO → datetime-local 값 (기기 로컬 시간대 = 이 앱은 KST 1인용, 거래 입력 화면과 동일한 해석). */
function toLocalInput(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// 거래 수정. 거래 종류는 바꿀 수 없다 (바꾸려면 삭제 후 새로 입력).
export function EditTradeModal({ trade, isPending, errorMessage, onCancel, onSubmit }: Props) {
  const isAsset = trade.type === 'BUY' || trade.type === 'SELL'
  const hasTicker = trade.type !== 'DEPOSIT' && trade.type !== 'WITHDRAW'
  const hasMemo = trade.type === 'DEPOSIT' || trade.type === 'WITHDRAW'

  const initialLocal = toLocalInput(trade.executedAt)
  const [ticker, setTicker] = useState(trade.ticker ?? '')
  const [qty, setQty] = useState(trimDecimal(trade.qty))
  const [price, setPrice] = useState(trimDecimal(trade.price))
  const [fee, setFee] = useState(trimDecimal(trade.fee))
  const [cashAmount, setCashAmount] = useState(trimDecimal(trade.cashAmount))
  const [memo, setMemo] = useState(trade.memo ?? '')
  const [executedAtLocal, setExecutedAtLocal] = useState(initialLocal)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (!isPending && e.key === 'Escape') {
        e.preventDefault()
        onCancel()
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [isPending, onCancel])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setLocalError(null)
    const req: RecordTradeRequest = { type: trade.type }
    // 시각을 건드리지 않았으면 초 단위까지 원래 값을 유지한다.
    if (executedAtLocal !== initialLocal) {
      const parsed = new Date(executedAtLocal)
      if (!executedAtLocal || Number.isNaN(parsed.getTime())) {
        setLocalError('거래 시각을 입력하세요')
        return
      }
      req.executedAt = parsed.toISOString()
    } else {
      req.executedAt = trade.executedAt
    }
    if (hasTicker) {
      if (!ticker.trim()) {
        setLocalError('종목을 입력하세요')
        return
      }
      req.ticker = ticker.trim().toUpperCase()
    }
    if (isAsset) {
      req.qty = qty.trim()
      req.price = price.trim()
      req.fee = fee.trim() || '0'
    } else {
      req.cashAmount = cashAmount.trim()
    }
    // 메모는 입금/출금에서만 편집한다. 다른 종류는 기존 값을 그대로 보존.
    const memoValue = hasMemo ? memo.trim() : (trade.memo ?? '')
    if (memoValue) req.memo = memoValue
    onSubmit(req)
  }

  const shownError = localError ?? errorMessage

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-trade-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onCancel()
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-3 rounded-lg border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      >
        <h2 id="edit-trade-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          거래 수정 · {TYPE_LABEL[trade.type]}
        </h2>

        <Field label="거래 시각">
          <input
            type="datetime-local"
            className={inputClass}
            value={executedAtLocal}
            onChange={(e) => setExecutedAtLocal(e.target.value)}
            disabled={isPending}
          />
        </Field>

        {hasTicker && (
          <Field label="종목">
            <input
              className={`${inputClass} uppercase`}
              value={ticker}
              autoCapitalize="characters"
              onChange={(e) => setTicker(e.target.value)}
              disabled={isPending}
            />
          </Field>
        )}

        {isAsset ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="수량">
              <input className={inputClass} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} disabled={isPending} />
            </Field>
            <Field label="단가 (USD)">
              <input className={inputClass} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} disabled={isPending} />
            </Field>
            <Field label="수수료 (USD)">
              <input className={inputClass} inputMode="decimal" value={fee} placeholder="0" onChange={(e) => setFee(e.target.value)} disabled={isPending} />
            </Field>
          </div>
        ) : (
          <Field label="금액 (USD)">
            <input
              className={inputClass}
              inputMode="decimal"
              value={cashAmount}
              onChange={(e) => setCashAmount(e.target.value)}
              disabled={isPending}
            />
          </Field>
        )}

        {hasMemo && (
          <Field label={`메모 (${memo.length}/${MEMO_MAX_LENGTH})`}>
            <input
              className={inputClass}
              value={memo}
              maxLength={MEMO_MAX_LENGTH}
              onChange={(e) => setMemo(e.target.value)}
              disabled={isPending}
            />
          </Field>
        )}

        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          수정하면 현금 잔고·보유 수량·평균단가·실현 손익이 다시 계산됩니다. 결과가 음수 잔고나 음수 보유 수량이면 거부됩니다.
          거래 종류를 바꾸려면 삭제 후 새로 입력하세요.
        </p>

        {shownError && (
          <div
            role="alert"
            className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
          >
            {shownError}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isPending}
            className="min-h-[44px] rounded-md border border-slate-300 px-4 py-2 text-sm hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:hover:bg-slate-800"
          >
            취소
          </button>
          <button
            type="submit"
            disabled={isPending}
            className="min-h-[44px] rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:disabled:bg-slate-600"
          >
            {isPending ? '저장 중...' : '저장'}
          </button>
        </div>
      </form>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
      {label}
      {children}
    </label>
  )
}

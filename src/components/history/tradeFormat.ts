import type { TradeType, TradeView } from '../../api/types'

// 거래 종류별 한국어 라벨 + 배지 색상. USD/KRW 토글과 무관 — 거래 시점 환율을 박제하지 않으므로
// 거래 내역은 USD 기준으로만 표시한다.
export const TYPE_META: Record<TradeType, { label: string; badgeClass: string }> = {
  BUY: {
    label: '매수',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  },
  SELL: {
    label: '매도',
    badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300',
  },
  DEPOSIT: {
    label: '입금',
    badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  },
  WITHDRAW: {
    label: '출금',
    badgeClass: 'bg-slate-200 text-slate-700 dark:bg-slate-700/60 dark:text-slate-200',
  },
  DIVIDEND: {
    label: '배당',
    badgeClass: 'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300',
  },
}

// BUY/SELL 의 응답에는 cashAmount 가 없으므로 qty * price 로 계산한다.
// formatMoney 가 받을 수 있도록 string 으로 반환.
export function computeAmountUsd(trade: TradeView): string | null {
  if (trade.cashAmount) return trade.cashAmount
  if (trade.qty && trade.price) {
    const n = Number(trade.qty) * Number(trade.price)
    if (Number.isFinite(n)) return n.toString()
  }
  return null
}


// 포지션 표·카드·상세 시트가 함께 쓰는 표시 헬퍼.

/**
 * 평단 대비 총수익률(%) = (현재가 / 평단 - 1) * 100. USD 기준 계산(통화 무관 비율).
 * 시세 실패·평단 0 이하·NaN 은 null → '—' 로 표시.
 */
export function computeTotalReturnPct(lastPriceUsd: string | null, avgCostUsd: string): string | null {
  if (lastPriceUsd == null) return null
  const last = Number(lastPriceUsd)
  const avg = Number(avgCostUsd)
  if (!Number.isFinite(last) || !Number.isFinite(avg) || avg <= 0) return null
  return String((last / avg - 1) * 100)
}

/**
 * 등락률 표시: "+1.23%" / "-4.56%" / "0.00%" / "—".
 * 이미 % 단위로 들어오므로 (예: "1.23" = 1.23%) Intl.NumberFormat percent 미적용.
 */
export function formatChangePct(value: string | null | undefined): string {
  if (value == null || value === '') return '—'
  const n = Number(value)
  if (Number.isNaN(n)) return '—'
  const sign = n > 0 ? '+' : n < 0 ? '-' : ''
  return `${sign}${Math.abs(n).toFixed(2)}%`
}

/**
 * 등락률 색상: |값| >= 0.005 (≈ ±0.01% 반올림 임계) → 초록/빨강, 그 외 회색.
 * 보합(0)·null·미세값은 정보 손실 없이 회색으로 보합 표시.
 */
export function changePctColorClass(value: string | null | undefined): string {
  if (value == null || value === '') return 'text-slate-500 dark:text-slate-400'
  const n = Number(value)
  if (Number.isNaN(n)) return 'text-slate-500 dark:text-slate-400'
  if (n >= 0.005) return 'text-emerald-600 dark:text-emerald-400'
  if (n <= -0.005) return 'text-rose-600 dark:text-rose-400'
  return 'text-slate-500 dark:text-slate-400'
}

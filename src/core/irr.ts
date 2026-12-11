import { D, RATIO_SCALE, fixed, type Dec } from './decimal'

// 백엔드 domain/IrrCalculator.java 이식. Newton-Raphson → 실패 시 bisection.

const DAYS_PER_YEAR = 365.25
const EPSILON = 1e-10
const MAX_NEWTON_ITERATIONS = 100
const MAX_BISECTION_ITERATIONS = 200
const INITIAL_GUESS = 0.1
const LOWER_BOUND = -0.99
const UPPER_BOUND = 10.0

export interface CashFlow {
  /** epoch millis */
  at: number
  /** 외부 → 포트폴리오 음수, 포트폴리오 → 외부 양수 */
  amountUsd: Dec
}

/** 연환산 XIRR. 계산 불가 시 null. 결과는 비율 문자열(scale 6, 예: "0.125000"). */
export function xirr(flows: CashFlow[]): string | null {
  if (flows.length < 2) return null
  const hasPositive = flows.some((f) => f.amountUsd.isPositive() && !f.amountUsd.isZero())
  const hasNegative = flows.some((f) => f.amountUsd.isNegative() && !f.amountUsd.isZero())
  if (!hasPositive || !hasNegative) return null

  const t0Sec = Math.floor(flows[0].at / 1000)
  const amounts = flows.map((f) => f.amountUsd.toNumber())
  const years = flows.map((f) => (Math.floor(f.at / 1000) - t0Sec) / 86_400 / DAYS_PER_YEAR)

  const newton = newtonRaphson(amounts, years, INITIAL_GUESS)
  if (newton != null && Number.isFinite(newton) && newton > LOWER_BOUND && newton < UPPER_BOUND) {
    return toScaled(newton)
  }
  const bisect = bisection(amounts, years)
  return bisect != null ? toScaled(bisect) : null
}

/** 단순 누적 수익률 = (현재 총자산 - 순 원금) / 순 원금. 순 원금 ≤ 0 이면 null. */
export function simpleReturn(currentTotalUsd: Dec, netPrincipalUsd: Dec): string | null {
  if (netPrincipalUsd.isNegative() || netPrincipalUsd.isZero()) return null
  return fixed(currentTotalUsd.minus(netPrincipalUsd).dividedBy(netPrincipalUsd), RATIO_SCALE)
}

function newtonRaphson(amounts: number[], years: number[], initialGuess: number): number | null {
  let r = initialGuess
  for (let iter = 0; iter < MAX_NEWTON_ITERATIONS; iter++) {
    let f = 0
    let df = 0
    const base = 1 + r
    if (base <= 0) return null
    for (let i = 0; i < amounts.length; i++) {
      const t = years[i]
      const pow = Math.pow(base, t)
      f += amounts[i] / pow
      df += (-t * amounts[i]) / (pow * base)
    }
    if (!Number.isFinite(f) || !Number.isFinite(df)) return null
    if (Math.abs(f) < EPSILON) return r
    if (df === 0) return null
    let next = r - f / df
    if (!Number.isFinite(next)) return null
    if (next <= LOWER_BOUND) next = (r + LOWER_BOUND) / 2
    if (Math.abs(next - r) < EPSILON) {
      r = next
      return Math.abs(npv(amounts, years, r)) < 1e-6 ? r : null
    }
    r = next
  }
  return Math.abs(npv(amounts, years, r)) < 1e-6 ? r : null
}

function bisection(amounts: number[], years: number[]): number | null {
  let low = LOWER_BOUND
  let high = UPPER_BOUND
  let fLow = npv(amounts, years, low)
  const fHigh = npv(amounts, years, high)
  if (!Number.isFinite(fLow) || !Number.isFinite(fHigh)) return null
  if (fLow === 0) return low
  if (fHigh === 0) return high
  if (fLow * fHigh > 0) return null
  for (let iter = 0; iter < MAX_BISECTION_ITERATIONS; iter++) {
    const mid = (low + high) / 2
    const fMid = npv(amounts, years, mid)
    if (!Number.isFinite(fMid)) return null
    if (Math.abs(fMid) < EPSILON || (high - low) / 2 < EPSILON) return mid
    if (fLow * fMid < 0) {
      high = mid
    } else {
      low = mid
      fLow = fMid
    }
  }
  return (low + high) / 2
}

function npv(amounts: number[], years: number[], r: number): number {
  const base = 1 + r
  if (base <= 0) return NaN
  let sum = 0
  for (let i = 0; i < amounts.length; i++) sum += amounts[i] / Math.pow(base, years[i])
  return sum
}

function toScaled(value: number): string {
  // MathContext.DECIMAL64(16자리) 정리 후 scale 6 — double 잡음 제거.
  return fixed(new D(value.toPrecision(16)), RATIO_SCALE)
}

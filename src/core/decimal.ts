import Decimal from 'decimal.js'

// 백엔드의 BigDecimal(HALF_UP) 의미를 그대로 따르기 위한 Decimal 생성자.
// precision 40 이면 가중평균 단가 나눗셈 등 중간 산술에서 정밀도 손실이 없다.
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
export type Dec = Decimal

export const MONEY_SCALE = 4
export const QTY_SCALE = 6
export const WEIGHT_SCALE = 6
export const RATIO_SCALE = 6

export const ZERO = new D(0)

export function dec(value: Decimal.Value): Dec {
  return new D(value)
}

/** Money 생성자와 동일: scale 4, HALF_UP. */
export function money(value: Decimal.Value): Dec {
  return new D(value).toDecimalPlaces(MONEY_SCALE, Decimal.ROUND_HALF_UP)
}

/** Quantity 생성자와 동일: scale 6, HALF_UP. */
export function quantity(value: Decimal.Value): Dec {
  return new D(value).toDecimalPlaces(QTY_SCALE, Decimal.ROUND_HALF_UP)
}

/** BigDecimal.setScale(n).toPlainString() 과 같은 문자열. */
export function fixed(value: Dec, scale: number): string {
  return value.toFixed(scale, Decimal.ROUND_HALF_UP)
}

export function moneyStr(value: Decimal.Value): string {
  return fixed(new D(value), MONEY_SCALE)
}

/** 사용자 입력 문자열을 Decimal 로. 숫자가 아니면 null. */
export function parseDec(raw: string | null | undefined): Dec | null {
  if (raw == null) return null
  const trimmed = String(raw).trim()
  if (trimmed === '') return null
  try {
    const d = new D(trimmed)
    return d.isFinite() ? d : null
  } catch {
    return null
  }
}

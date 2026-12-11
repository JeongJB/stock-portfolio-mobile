import { describe, expect, it } from 'vitest'
import { D } from './decimal'
import { simpleReturn, xirr } from './irr'

const DAY = 86_400_000

describe('xirr', () => {
  it('1년 뒤 10% 증가 → 약 10%', () => {
    const t0 = Date.UTC(2025, 0, 1)
    const r = xirr([
      { at: t0, amountUsd: new D(-1000) },
      { at: t0 + 365.25 * DAY, amountUsd: new D(1100) },
    ])
    expect(Number(r)).toBeCloseTo(0.1, 5)
  })

  it('부호가 한쪽뿐이거나 흐름이 1개면 null', () => {
    expect(xirr([{ at: 0, amountUsd: new D(-1) }])).toBeNull()
    expect(xirr([{ at: 0, amountUsd: new D(1) }, { at: DAY, amountUsd: new D(2) }])).toBeNull()
  })
})

describe('simpleReturn', () => {
  it('원금 대비 단순 수익률', () => {
    expect(simpleReturn(new D(1200), new D(1000))).toBe('0.200000')
    expect(simpleReturn(new D(1200), new D(0))).toBeNull()
  })
})

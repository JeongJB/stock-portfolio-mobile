import { describe, expect, it } from 'vitest'
import { Portfolio, computeStateAfterDelete, realizedPnlBySellTradeId } from './portfolio'
import { DomainError, type Trade } from './types'

let seq = 0
function trade(partial: Partial<Trade> & Pick<Trade, 'type'>): Trade {
  seq += 1
  return {
    id: `t${String(seq).padStart(3, '0')}`,
    executedAt: new Date(Date.UTC(2026, 0, seq)).toISOString(),
    ticker: null,
    qty: null,
    price: null,
    fee: null,
    cashAmount: null,
    memo: null,
    ...partial,
  }
}

function applyAll(trades: Trade[]) {
  const p = Portfolio.empty()
  for (const t of trades) p.apply(t)
  return p.toState()
}

describe('Portfolio.apply', () => {
  it('입금 → 매수 시 현금 차감 + 가중평균 단가', () => {
    const state = applyAll([
      trade({ type: 'DEPOSIT', cashAmount: '1000' }),
      trade({ type: 'BUY', ticker: 'AAPL', qty: '2', price: '100', fee: '1' }),
      trade({ type: 'BUY', ticker: 'AAPL', qty: '1', price: '130', fee: '0' }),
    ])
    expect(state.account.cashUsd).toBe('669.0000')
    expect(state.account.cumulativeDeposit).toBe('1000.0000')
    expect(state.positions).toEqual([
      { ticker: 'AAPL', qty: '3.000000', avgCost: '110.0000', realizedPnl: '0.0000' },
    ])
  })

  it('부분 매도 시 실현 손익 누적, 전량 매도 시 포지션 제거', () => {
    const state = applyAll([
      trade({ type: 'DEPOSIT', cashAmount: '1000' }),
      trade({ type: 'BUY', ticker: 'MSFT', qty: '4', price: '100', fee: '0' }),
      trade({ type: 'SELL', ticker: 'MSFT', qty: '1', price: '150', fee: '2' }),
    ])
    expect(state.account.cashUsd).toBe('748.0000')
    expect(state.positions[0]).toEqual({ ticker: 'MSFT', qty: '3.000000', avgCost: '100.0000', realizedPnl: '48.0000' })

    const p = Portfolio.fromState(state)
    p.apply(trade({ type: 'SELL', ticker: 'MSFT', qty: '3', price: '90', fee: '0' }))
    expect(p.toState().positions).toEqual([])
    expect(p.toState().account.cashUsd).toBe('1018.0000')
  })

  it('현금 부족 / 보유 수량 부족 / 0 이하 금액은 DomainError', () => {
    const p = Portfolio.empty()
    expect(() => p.apply(trade({ type: 'BUY', ticker: 'A', qty: '1', price: '1' }))).toThrow(DomainError)
    expect(() => p.apply(trade({ type: 'WITHDRAW', cashAmount: '1' }))).toThrow('현금 잔고 부족')
    expect(() => p.apply(trade({ type: 'SELL', ticker: 'A', qty: '1', price: '1' }))).toThrow('보유 수량 부족')
    expect(() => p.apply(trade({ type: 'DEPOSIT', cashAmount: '0' }))).toThrow('0보다 커야')
  })

  it('배당은 보유하지 않은 종목도 현금에 반영', () => {
    const state = applyAll([trade({ type: 'DIVIDEND', ticker: 'KO', cashAmount: '3.5' })])
    expect(state.account.cashUsd).toBe('3.5000')
    expect(state.account.cumulativeDeposit).toBe('0.0000')
  })
})

describe('computeStateAfterDelete', () => {
  it('backfill 패턴: 과거 매수 + 최근 입금 상태에서 매수 삭제', () => {
    const buy = trade({ type: 'BUY', ticker: 'AAPL', qty: '1', price: '100', fee: '0', executedAt: '2025-01-01T00:00:00.000Z' })
    const deposit = trade({ type: 'DEPOSIT', cashAmount: '500', executedAt: '2026-01-01T00:00:00.000Z' })
    // 실제 기록 순서: 입금 먼저 → 과거 시각 매수
    const p = Portfolio.empty()
    p.apply(deposit)
    p.apply(buy)
    const after = computeStateAfterDelete(p.toState(), buy, [buy, deposit])
    expect(after.account.cashUsd).toBe('500.0000')
    expect(after.positions).toEqual([])
  })

  it('입금 삭제 시 현금이 부족하면 거부', () => {
    const deposit = trade({ type: 'DEPOSIT', cashAmount: '100' })
    const buy = trade({ type: 'BUY', ticker: 'A', qty: '1', price: '80', fee: '0' })
    const state = applyAll([deposit, buy])
    expect(() => computeStateAfterDelete(state, deposit, [deposit, buy])).toThrow('삭제할 수 없습니다')
  })

  it('중간 매수 삭제 시 ticker-local replay 로 평균단가·실현손익 재계산', () => {
    const d = trade({ type: 'DEPOSIT', cashAmount: '10000' })
    const b1 = trade({ type: 'BUY', ticker: 'T', qty: '10', price: '10', fee: '0' })
    const b2 = trade({ type: 'BUY', ticker: 'T', qty: '10', price: '20', fee: '0' })
    const s1 = trade({ type: 'SELL', ticker: 'T', qty: '5', price: '30', fee: '0' })
    const all = [d, b1, b2, s1]
    const after = computeStateAfterDelete(applyAll(all), b2, all)
    expect(after.positions).toEqual([{ ticker: 'T', qty: '5.000000', avgCost: '10.0000', realizedPnl: '100.0000' }])
    // 현금: 10000 - 100 - 200 + 150 + (b2 환불 200) = 10050
    expect(after.account.cashUsd).toBe('10050.0000')
  })

  it('매수를 지우면 보유 수량이 음수가 되는 경우 거부', () => {
    const d = trade({ type: 'DEPOSIT', cashAmount: '1000' })
    const b = trade({ type: 'BUY', ticker: 'T', qty: '10', price: '10', fee: '0' })
    const s = trade({ type: 'SELL', ticker: 'T', qty: '5', price: '10', fee: '0' })
    const all = [d, b, s]
    expect(() => computeStateAfterDelete(applyAll(all), b, all)).toThrow('음수')
  })
})

describe('realizedPnlBySellTradeId', () => {
  it('매도 시점 평균단가 기준 실현 손익', () => {
    const b1 = trade({ type: 'BUY', ticker: 'T', qty: '2', price: '10', fee: '0' })
    const s1 = trade({ type: 'SELL', ticker: 'T', qty: '1', price: '15', fee: '1' })
    const map = realizedPnlBySellTradeId([s1, b1])
    expect(map.get(s1.id)).toBe('4.0000')
  })
})

import { D, ZERO, money, quantity, fixed, MONEY_SCALE, QTY_SCALE, type Dec } from './decimal'
import { DomainError, type PortfolioState, type Trade } from './types'

// 백엔드 domain/Portfolio.java + PortfolioApplicationService 의 삭제 역산 로직을 그대로 옮긴 것.
// 산식·반올림(Money scale 4 / Quantity scale 6, HALF_UP)·에러 조건을 동일하게 유지한다.

interface WorkingPosition {
  qty: Dec
  avgCost: Dec
  realizedPnl: Dec
}

export class Portfolio {
  readonly positions: Map<string, WorkingPosition>
  cashUsd: Dec
  cumulativeDeposit: Dec
  cumulativeWithdraw: Dec

  private constructor(
    positions: Map<string, WorkingPosition>,
    cashUsd: Dec,
    cumulativeDeposit: Dec,
    cumulativeWithdraw: Dec,
  ) {
    this.positions = positions
    this.cashUsd = cashUsd
    this.cumulativeDeposit = cumulativeDeposit
    this.cumulativeWithdraw = cumulativeWithdraw
  }

  static empty(): Portfolio {
    return new Portfolio(new Map(), ZERO, ZERO, ZERO)
  }

  static fromState(state: PortfolioState): Portfolio {
    const positions = new Map<string, WorkingPosition>()
    for (const p of state.positions) {
      positions.set(p.ticker, {
        qty: quantity(p.qty),
        avgCost: money(p.avgCost),
        realizedPnl: money(p.realizedPnl),
      })
    }
    return new Portfolio(
      positions,
      money(state.account.cashUsd),
      money(state.account.cumulativeDeposit),
      money(state.account.cumulativeWithdraw),
    )
  }

  toState(): PortfolioState {
    return {
      account: {
        cashUsd: fixed(this.cashUsd, MONEY_SCALE),
        cumulativeDeposit: fixed(this.cumulativeDeposit, MONEY_SCALE),
        cumulativeWithdraw: fixed(this.cumulativeWithdraw, MONEY_SCALE),
      },
      positions: [...this.positions.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([ticker, p]) => ({
          ticker,
          qty: fixed(p.qty, QTY_SCALE),
          avgCost: fixed(p.avgCost, MONEY_SCALE),
          realizedPnl: fixed(p.realizedPnl, MONEY_SCALE),
        })),
    }
  }

  principal(): Dec {
    return this.cumulativeDeposit.minus(this.cumulativeWithdraw)
  }

  apply(trade: Trade): void {
    switch (trade.type) {
      case 'DEPOSIT':
        return this.applyDeposit(trade)
      case 'WITHDRAW':
        return this.applyWithdraw(trade)
      case 'BUY':
        return this.applyBuy(trade)
      case 'SELL':
        return this.applySell(trade)
      case 'DIVIDEND':
        return this.applyDividend(trade)
    }
  }

  private applyDeposit(trade: Trade): void {
    const amount = requireCashAmount(trade)
    requirePositive(amount, 'DEPOSIT 금액은 0보다 커야 한다')
    this.cashUsd = money(this.cashUsd.plus(amount))
    this.cumulativeDeposit = money(this.cumulativeDeposit.plus(amount))
  }

  private applyWithdraw(trade: Trade): void {
    const amount = requireCashAmount(trade)
    requirePositive(amount, 'WITHDRAW 금액은 0보다 커야 한다')
    if (this.cashUsd.lessThan(amount)) {
      throw new DomainError(`현금 잔고 부족: ${usd(this.cashUsd)} < ${usd(amount)}`)
    }
    this.cashUsd = money(this.cashUsd.minus(amount))
    this.cumulativeWithdraw = money(this.cumulativeWithdraw.plus(amount))
  }

  private applyBuy(trade: Trade): void {
    const ticker = requireTicker(trade)
    const qty = requireQty(trade)
    const price = requirePrice(trade)
    const fee = trade.fee != null ? money(trade.fee) : ZERO
    requirePositive(qty, 'BUY 수량은 0보다 커야 한다')

    const cost = money(money(price.times(qty)).plus(fee))
    if (this.cashUsd.lessThan(cost)) {
      throw new DomainError(`현금 잔고 부족: ${usd(this.cashUsd)} < ${usd(cost)}`)
    }
    this.cashUsd = money(this.cashUsd.minus(cost))

    const position = this.positions.get(ticker) ?? { qty: ZERO, avgCost: ZERO, realizedPnl: ZERO }
    // 가중평균 단가. 매수 수수료는 단가에 분배하지 않고 현금에서만 차감한다.
    const newQty = quantity(position.qty.plus(qty))
    const existingValue = position.avgCost.times(position.qty)
    const incomingValue = price.times(qty)
    const newAvg = money(existingValue.plus(incomingValue).dividedBy(newQty))
    this.positions.set(ticker, { qty: newQty, avgCost: newAvg, realizedPnl: position.realizedPnl })
  }

  private applyDividend(trade: Trade): void {
    // ticker 는 종목별 누적 배당 집계용. 보유 여부는 검증하지 않는다 (매도 후 늦게 들어오는 배당 허용).
    const ticker = requireTicker(trade)
    if (ticker.trim() === '') {
      throw new DomainError('DIVIDEND 거래에는 ticker 가 필요하다')
    }
    const amount = requireCashAmount(trade)
    requirePositive(amount, 'DIVIDEND 금액은 0보다 커야 한다')
    this.cashUsd = money(this.cashUsd.plus(amount))
  }

  private applySell(trade: Trade): void {
    const ticker = requireTicker(trade)
    const qty = requireQty(trade)
    const price = requirePrice(trade)
    const fee = trade.fee != null ? money(trade.fee) : ZERO
    requirePositive(qty, 'SELL 수량은 0보다 커야 한다')

    const position = this.positions.get(ticker)
    if (!position || position.qty.lessThan(qty)) {
      const owned = position ? position.qty : ZERO
      throw new DomainError(
        `보유 수량 부족: ${ticker} ${fixed(owned, QTY_SCALE)} < ${fixed(qty, QTY_SCALE)}`,
      )
    }

    const proceeds = money(money(price.times(qty)).minus(fee))
    this.cashUsd = money(this.cashUsd.plus(proceeds))

    // 실현 손익 = (매도가 - 평균단가) * 수량 - 수수료
    const realized = money(money(price.minus(position.avgCost).times(qty)).minus(fee))
    const newQty = quantity(position.qty.minus(qty))
    if (newQty.isZero()) {
      // 전량 매도: 포지션 자체를 제거 (백엔드와 동일 — 실현 손익 누적도 함께 사라진다)
      this.positions.delete(ticker)
    } else {
      this.positions.set(ticker, {
        qty: newQty,
        avgCost: position.avgCost,
        realizedPnl: money(position.realizedPnl.plus(realized)),
      })
    }
  }
}

/**
 * 거래 1건 삭제 후 상태. 전체 replay 가 아니라 "현재 상태 - 거래 효과" 로 계산해
 * backfill 패턴(과거 시각 매수 + 최근 시각 입금) 도 정상 처리한다.
 * BUY/SELL 은 해당 ticker 의 BUY/SELL 만 시간순 local replay 로 포지션을 재계산한다.
 * 결과가 음수 잔고/포지션이면 DomainError.
 */
export function computeStateAfterDelete(
  current: PortfolioState,
  target: Trade,
  allTrades: Trade[],
): PortfolioState {
  const p = Portfolio.fromState(current)
  let cash = p.cashUsd
  let dep = p.cumulativeDeposit
  let wd = p.cumulativeWithdraw
  const positions = p.positions

  switch (target.type) {
    case 'DEPOSIT': {
      const amount = requireCashAmount(target)
      if (cash.lessThan(amount)) {
        throw new DomainError(
          `현재 현금 잔고 (${plain(cash)} USD) 가 삭제 대상 입금 (${plain(amount)} USD) 보다 적어 삭제할 수 없습니다`,
        )
      }
      cash = money(cash.minus(amount))
      dep = money(dep.minus(amount))
      break
    }
    case 'WITHDRAW': {
      const amount = requireCashAmount(target)
      cash = money(cash.plus(amount))
      wd = money(wd.minus(amount))
      break
    }
    case 'DIVIDEND': {
      const amount = requireCashAmount(target)
      if (cash.lessThan(amount)) {
        throw new DomainError(
          `현재 현금 잔고 (${plain(cash)} USD) 가 삭제 대상 배당 (${plain(amount)} USD) 보다 적어 삭제할 수 없습니다`,
        )
      }
      cash = money(cash.minus(amount))
      break
    }
    case 'BUY': {
      const ticker = requireTicker(target)
      const qty = requireQty(target)
      const price = requirePrice(target)
      const fee = target.fee != null ? money(target.fee) : ZERO
      cash = money(cash.plus(money(money(price.times(qty)).plus(fee))))

      const rebuilt = recomputePosition(ticker, allTrades, target)
      if (rebuilt && rebuilt.qty.isNegative()) {
        const owned = positions.get(ticker)?.qty ?? ZERO
        throw new DomainError(
          `이 매수를 삭제하면 종목 ${ticker} 의 보유 수량이 음수가 됩니다 (현재 ${fixed(owned, QTY_SCALE)} 주, 매수 수량 ${fixed(qty, QTY_SCALE)} 주)`,
        )
      }
      if (rebuilt) positions.set(ticker, rebuilt)
      else positions.delete(ticker)
      break
    }
    case 'SELL': {
      const ticker = requireTicker(target)
      const qty = requireQty(target)
      const price = requirePrice(target)
      const fee = target.fee != null ? money(target.fee) : ZERO
      const proceeds = money(money(price.times(qty)).minus(fee))
      if (cash.lessThan(proceeds)) {
        throw new DomainError(
          `이 매도를 삭제하면 현금 잔고가 음수가 됩니다 (현재 ${plain(cash)} USD, 매도대금 ${plain(proceeds)} USD)`,
        )
      }
      cash = money(cash.minus(proceeds))
      const rebuilt = recomputePosition(ticker, allTrades, target)
      if (rebuilt && rebuilt.qty.isNegative()) {
        throw new DomainError(`이 매도를 삭제하면 종목 ${ticker} 의 보유 수량이 음수가 됩니다`)
      }
      if (rebuilt) positions.set(ticker, rebuilt)
      else positions.delete(ticker)
      break
    }
  }

  p.cashUsd = cash
  p.cumulativeDeposit = dep
  p.cumulativeWithdraw = wd
  return p.toState()
}

function compareTrades(a: Trade, b: Trade): number {
  const ta = Date.parse(a.executedAt)
  const tb = Date.parse(b.executedAt)
  if (ta !== tb) return ta - tb
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** 특정 ticker 의 BUY/SELL(대상 제외) 을 시간순으로 재적용. 0건이거나 수량 0 이면 null. */
function recomputePosition(ticker: string, allTrades: Trade[], target: Trade): WorkingPosition | null {
  const tickerTrades = allTrades
    .filter(
      (t) =>
        t.id !== target.id && t.ticker === ticker && (t.type === 'BUY' || t.type === 'SELL'),
    )
    .sort(compareTrades)
  if (tickerTrades.length === 0) return null

  let qty = ZERO
  let avgCost = ZERO
  let realized = ZERO
  for (const t of tickerTrades) {
    const tq = quantity(t.qty!)
    const tp = money(t.price!)
    if (t.type === 'BUY') {
      const newQty = quantity(qty.plus(tq))
      avgCost = money(avgCost.times(qty).plus(tp.times(tq)).dividedBy(newQty))
      qty = newQty
    } else {
      const fee = t.fee != null ? money(t.fee) : ZERO
      realized = money(realized.plus(money(money(tp.minus(avgCost).times(tq)).minus(fee))))
      qty = quantity(qty.minus(tq))
      if (qty.isZero()) avgCost = ZERO
    }
  }
  if (qty.isZero()) return null
  return { qty, avgCost, realizedPnl: realized }
}

/**
 * 모든 BUY/SELL 을 시간 오름차순으로 replay 해 SELL 거래 id → 실현 손익(USD, scale 4).
 * (매도가 - 그 시점 평균단가) × 수량 - 수수료.
 */
export function realizedPnlBySellTradeId(allTrades: Trade[]): Map<string, string> {
  const result = new Map<string, string>()
  const qtyBy = new Map<string, Dec>()
  const avgBy = new Map<string, Dec>()
  for (const t of [...allTrades].sort(compareTrades)) {
    if (t.type !== 'BUY' && t.type !== 'SELL') continue
    if (!t.ticker || t.qty == null || t.price == null) continue
    const qty = qtyBy.get(t.ticker) ?? ZERO
    const avg = avgBy.get(t.ticker) ?? ZERO
    const tq = new D(t.qty)
    const tp = new D(t.price)
    if (t.type === 'BUY') {
      const newQty = qty.plus(tq)
      const newAvg = newQty.isZero() ? ZERO : money(avg.times(qty).plus(tp.times(tq)).dividedBy(newQty))
      qtyBy.set(t.ticker, newQty)
      avgBy.set(t.ticker, newAvg)
    } else {
      const fee = t.fee != null ? new D(t.fee) : ZERO
      result.set(t.id, fixed(tp.minus(avg).times(tq).minus(fee), MONEY_SCALE))
      const newQty = qty.minus(tq)
      qtyBy.set(t.ticker, newQty)
      if (newQty.isZero()) avgBy.set(t.ticker, ZERO)
    }
  }
  return result
}

function requireCashAmount(trade: Trade): Dec {
  if (trade.cashAmount == null) throw new DomainError(`${trade.type} 거래에는 금액(cashAmount)이 필요하다`)
  return money(trade.cashAmount)
}

function requireTicker(trade: Trade): string {
  if (trade.ticker == null) throw new DomainError(`${trade.type} 거래에는 ticker 가 필요하다`)
  return trade.ticker
}

function requireQty(trade: Trade): Dec {
  if (trade.qty == null) throw new DomainError(`${trade.type} 거래에는 수량(qty)이 필요하다`)
  return quantity(trade.qty)
}

function requirePrice(trade: Trade): Dec {
  if (trade.price == null) throw new DomainError(`${trade.type} 거래에는 단가(price)가 필요하다`)
  return money(trade.price)
}

function requirePositive(value: Dec, message: string): void {
  if (value.isNegative() || value.isZero()) throw new DomainError(message)
}

function plain(value: Dec): string {
  return fixed(value, MONEY_SCALE)
}

function usd(value: Dec): string {
  return `${plain(value)} USD`
}

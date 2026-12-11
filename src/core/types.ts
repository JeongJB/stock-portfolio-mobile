import type { Exchange, TradeType } from '../api/types'

/** 저장되는 거래 1건. 숫자는 모두 정밀도 보존을 위해 문자열(10진수)로 보관한다. */
export interface Trade {
  id: string
  type: TradeType
  /** ISO-8601 UTC (예: 2026-01-02T03:04:05.000Z) */
  executedAt: string
  ticker: string | null
  qty: string | null
  price: string | null
  fee: string | null
  cashAmount: string | null
  memo: string | null
}

/** 거래에서 파생되는 보유 포지션 캐시. */
export interface PositionState {
  ticker: string
  qty: string
  avgCost: string
  realizedPnl: string
}

/** USD 현금 잔고와 누적 입출금 (원금 계산용). */
export interface AccountState {
  cashUsd: string
  cumulativeDeposit: string
  cumulativeWithdraw: string
}

export interface PortfolioState {
  account: AccountState
  positions: PositionState[]
}

/**
 * 종목 마스터. exchange 가 null 이면 "아직 거래소 미확정" — 다음 시세 조회 때 NAS → NYS → AMS 로 탐색한다.
 * (백엔드는 NAS 로 임시 박제했지만, 앱에서는 이관 데이터처럼 거래소를 모르는 경우를 명시적으로 표현한다.)
 */
export interface TickerMeta {
  ticker: string
  exchange: Exchange | null
  lastVerifiedAt: string | null
  consecutiveQuoteFailures: number
  sector: string | null
}

export interface Quote {
  ticker: string
  exchange: Exchange
  price: string
  asOf: string
  dailyChangePct: string | null
  weekHigh52: string | null
  weekLow52: string | null
}

/** 사용자 입력 오류·도메인 불변식 위반. 화면에는 message 를 그대로 노출한다. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DomainError'
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}

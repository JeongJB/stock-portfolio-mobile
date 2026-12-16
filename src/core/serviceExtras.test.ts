import { describe, expect, it } from 'vitest'
import type { Exchange } from '../api/types'
import type { MarketData } from './market/kis'
import { BACKUP_REMINDER_DAYS, PortfolioService } from './service'
import { memoryRepository } from './testing'
import type { Quote } from './types'

// 거래 수정 · 검색 · 백업 알림 · 스냅샷 자동 기록

// 2026-12-11 (금) 03:00 KST
const NOW = Date.UTC(2026, 11, 10, 18, 0, 0)
const DAY = 24 * 60 * 60 * 1000

class FakeMarket implements MarketData {
  prices: Record<string, string> = {}
  async getQuote(ticker: string, exchange: Exchange): Promise<Quote> {
    const price = this.prices[ticker]
    if (!price || exchange !== 'NAS') throw new Error(`no quote ${ticker}@${exchange}`)
    return { ticker, exchange, price, asOf: new Date(NOW).toISOString(), dailyChangePct: null, weekHigh52: null, weekLow52: null }
  }
  async getUsdKrwRate() {
    return '1400'
  }
}

async function setup() {
  const repo = await memoryRepository()
  const market = new FakeMarket()
  let now = NOW
  const service = new PortfolioService({ repo, market, now: () => now, sleep: async () => undefined })
  return { repo, market, service, advance: (ms: number) => (now += ms) }
}

describe('거래 수정', () => {
  it('입금액 수정: 이미 그 돈으로 매수했어도 최종 잔고가 0 이상이면 허용 (삭제 후 재입력과 다름)', async () => {
    const { service, repo } = await setup()
    const dep = await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000', executedAt: '2026-01-01T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'AAPL', qty: '5', price: '100', executedAt: '2026-01-02T00:00:00Z' })
    // 삭제는 잔고 500 < 1000 이라 거부되지만
    await expect(service.deleteTrade(dep.tradeId)).rejects.toThrow('삭제할 수 없습니다')
    // 900 으로 수정은 가능 (잔고 500 → 400)
    const res = await service.updateTrade(dep.tradeId, { type: 'DEPOSIT', cashAmount: '900' })
    expect(res.tradeId).toBe(dep.tradeId)
    expect(res.executedAt).toBe('2026-01-01T00:00:00.000Z') // 시각 미지정 → 기존 유지
    const state = await repo.loadState()
    expect(state.account).toEqual({ cashUsd: '400.0000', cumulativeDeposit: '900.0000', cumulativeWithdraw: '0.0000' })
    // 400 으로는 잔고가 음수(-100)
    await expect(service.updateTrade(dep.tradeId, { type: 'DEPOSIT', cashAmount: '400' })).rejects.toThrow('음수')
    expect((await repo.loadState()).account.cashUsd).toBe('400.0000') // 실패 시 변경 없음
  })

  it('매수 수량·단가 수정: 포지션을 시간순으로 재계산하고 이후 매도의 실현 손익도 바뀐다', async () => {
    const { service, repo } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '10000', executedAt: '2026-01-01T00:00:00Z' })
    const buy1 = await service.recordTrade({ type: 'BUY', ticker: 'T', qty: '10', price: '100', fee: '1', executedAt: '2026-01-02T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'T', qty: '10', price: '200', executedAt: '2026-01-03T00:00:00Z' })
    const sell = await service.recordTrade({ type: 'SELL', ticker: 'T', qty: '5', price: '300', executedAt: '2026-01-04T00:00:00Z' })

    await service.updateTrade(buy1.tradeId, { type: 'BUY', ticker: 'T', qty: '20', price: '50', fee: '2' })
    const state = await repo.loadState()
    // 현금: 10000 - (20*50+2) - 2000 + 1500 = 8498
    expect(state.account.cashUsd).toBe('8498.0000')
    // 평균단가: (20*50 + 10*200) / 30 = 100, 수량 25, 실현 (300-100)*5 = 1000
    expect(state.positions).toEqual([{ ticker: 'T', qty: '25.000000', avgCost: '100.0000', realizedPnl: '1000.0000' }])
    const trades = await service.recentTrades(10)
    expect(trades.find((t) => t.tradeId === sell.tradeId)?.realizedPnlUsd).toBe('1000.0000')
    expect(trades.find((t) => t.tradeId === buy1.tradeId)).toMatchObject({ qty: '20.000000', price: '50.0000', fee: '2.0000' })
  })

  it('종목 변경과 보유 수량 부족 검증', async () => {
    const { service, repo } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000', executedAt: '2026-01-01T00:00:00Z' })
    const buy = await service.recordTrade({ type: 'BUY', ticker: 'AAA', qty: '2', price: '100', executedAt: '2026-01-02T00:00:00Z' })
    await service.updateTrade(buy.tradeId, { type: 'BUY', ticker: 'bbb', qty: '2', price: '100' })
    expect((await repo.loadState()).positions.map((p) => p.ticker)).toEqual(['BBB'])

    const sell = await service.recordTrade({ type: 'SELL', ticker: 'BBB', qty: '1', price: '100', executedAt: '2026-01-03T00:00:00Z' })
    await expect(service.updateTrade(sell.tradeId, { type: 'SELL', ticker: 'BBB', qty: '3', price: '100' })).rejects.toThrow('음수')
    await expect(service.updateTrade('nope', { type: 'DEPOSIT', cashAmount: '1' })).rejects.toThrow('찾을 수 없습니다')
  })
})

describe('거래 검색', () => {
  it('종류·종목·기간(KST)·메모 필터와 전체 건수', async () => {
    const { service } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '5000', memo: '월급', executedAt: '2026-01-01T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'AAPL', qty: '1', price: '100', executedAt: '2026-02-01T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'KO', qty: '1', price: '50', executedAt: '2026-03-01T00:00:00Z' })
    // 2026-03-31T16:00Z = 2026-04-01 01:00 KST
    await service.recordTrade({ type: 'DIVIDEND', ticker: 'KO', cashAmount: '1', executedAt: '2026-03-31T16:00:00Z' })

    const all = await service.searchTrades({}, 2)
    expect(all.total).toBe(4)
    expect(all.trades).toHaveLength(2)
    expect(all.trades[0].type).toBe('DIVIDEND') // 최신순
    expect(all.tickers).toEqual(['AAPL', 'KO'])

    expect((await service.searchTrades({ types: ['BUY'] }, 100)).total).toBe(2)
    expect((await service.searchTrades({ ticker: 'ko' }, 100)).total).toBe(2)
    expect((await service.searchTrades({ types: ['BUY', 'DIVIDEND'], ticker: 'KO' }, 100)).total).toBe(2)
    const april = await service.searchTrades({ from: '2026-04-01', to: '2026-04-30' }, 100)
    expect(april.trades.map((t) => t.type)).toEqual(['DIVIDEND'])
    expect((await service.searchTrades({ text: '월급' }, 100)).total).toBe(1)
    await expect(service.searchTrades({ from: '2026-05-01', to: '2026-04-01' }, 100)).rejects.toThrow('늦습니다')
  })
})

describe('백업 알림', () => {
  it('백업한 적 없으면 거래가 생길 때 알림, 백업 직후 해제, 14일 + 변경 시 다시 알림, 나중에(3일)', async () => {
    const { service, advance } = await setup()
    expect((await service.backupStatus()).reminderDue).toBe(false) // 빈 앱
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '100' })
    expect((await service.backupStatus()).reminderDue).toBe(true)

    await service.markBackupDone()
    expect((await service.backupStatus()).reminderDue).toBe(false)

    advance(BACKUP_REMINDER_DAYS * DAY)
    expect((await service.backupStatus()).reminderDue).toBe(false) // 기간은 지났지만 변경 없음
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1' })
    expect((await service.backupStatus()).reminderDue).toBe(true)

    await service.snoozeBackupReminder()
    expect((await service.backupStatus()).reminderDue).toBe(false)
    advance(3 * DAY + 1)
    expect((await service.backupStatus()).reminderDue).toBe(true)
  })

  it('복원 직후는 백업된 상태로 본다', async () => {
    const { service, repo } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '100' })
    await service.restoreUserData(await repo.exportUserData())
    const status = await service.backupStatus()
    expect(status.reminderDue).toBe(false)
    expect(status.lastBackupAt).not.toBeNull()
  })
})

describe('스냅샷 자동 기록', () => {
  it('오늘 스냅샷이 없을 때만 1회 기록하고, 수동 스냅샷은 덮어쓰지 않는다', async () => {
    const { service, advance } = await setup()
    expect(await service.autoSnapshotIfDue(false)).toBeNull() // 빈 포트폴리오
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '100' })
    const s = await service.autoSnapshotIfDue(false)
    expect(s?.date).toBe('2026-12-11')
    expect(await service.autoSnapshotIfDue(false)).toBeNull() // 같은 날 두 번째

    advance(DAY)
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '50' })
    await service.takeSnapshot(false) // 수동
    expect(await service.autoSnapshotIfDue(false)).toBeNull()
    expect((await service.listSnapshots()).snapshots.map((x) => x.totalAssetsUsd)).toEqual(['100.0000', '150.0000'])
  })

  it('시세를 못 받은 종목이 있으면 건너뛰고, 설정으로 끌 수 있다', async () => {
    const { service, market } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000' })
    await service.recordTrade({ type: 'BUY', ticker: 'AAPL', qty: '1', price: '100' })
    expect(await service.autoSnapshotIfDue(false)).toBeNull() // 시세 없음

    await service.setAutoSnapshotEnabled(false)
    market.prices.AAPL = '150'
    expect(await service.isAutoSnapshotEnabled()).toBe(false)
    expect(await service.autoSnapshotIfDue(false)).toBeNull()

    await service.setAutoSnapshotEnabled(true)
    expect((await service.autoSnapshotIfDue(false))?.totalAssetsUsd).toBe('1050.0000')
  })
})

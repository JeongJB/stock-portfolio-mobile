import { describe, expect, it } from 'vitest'
import type { Exchange } from '../api/types'
import type { MarketData } from './market/kis'
import { PortfolioService } from './service'
import { memoryRepository } from './testing'
import type { Quote } from './types'

class FakeMarket implements MarketData {
  calls: string[] = []
  prices: Record<string, { exchange: Exchange; price: string }> = {}
  rate = '1400'
  async getQuote(ticker: string, exchange: Exchange): Promise<Quote> {
    this.calls.push(`${ticker}@${exchange}`)
    const p = this.prices[ticker]
    if (!p || p.exchange !== exchange) throw new Error(`no quote ${ticker}@${exchange}`)
    return {
      ticker,
      exchange,
      price: p.price,
      asOf: new Date(NOW).toISOString(),
      dailyChangePct: '1.23',
      weekHigh52: '200',
      weekLow52: '100',
    }
  }
  async getUsdKrwRate() {
    return this.rate
  }
}

// 2026-12-11 (금) 03:00 KST — 주간장 아님
const NOW = Date.UTC(2026, 11, 10, 18, 0, 0)

async function setup() {
  const repo = await memoryRepository()
  const market = new FakeMarket()
  let now = NOW
  const service = new PortfolioService({ repo, market, now: () => now, sleep: async () => undefined })
  return { repo, market, service, advance: (ms: number) => (now += ms) }
}

describe('PortfolioService', () => {
  it('거래 입력 → 평가 뷰: 평가액·비중·손익·배당·KRW 환산', async () => {
    const { service, market } = await setup()
    market.prices.AAPL = { exchange: 'NAS', price: '150' }
    market.prices.KO = { exchange: 'NYS', price: '60' }
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '2000', executedAt: '2025-12-11T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'aapl', qty: '10', price: '100', fee: '0', sector: ' Big Tech ' })
    await service.recordTrade({ type: 'BUY', ticker: 'KO', qty: '5', price: '50' })
    await service.recordTrade({ type: 'DIVIDEND', ticker: 'KO', cashAmount: '10' })

    const view = await service.view(false, false)
    expect(view.cashUsd).toBe('760.0000') // 2000 - 1000 - 250 + 10
    expect(view.totalMarketValueUsd).toBe('1800.0000') // 1500 + 300
    expect(view.totalAssetsUsd).toBe('2560.0000')
    expect(view.totalAssetsKrw).toBe('3584000.0000')
    expect(view.principalUsd).toBe('2000.0000')
    expect(view.simpleReturn).toBe('0.280000')
    expect(view.irr).not.toBeNull()
    expect(view.quoteCount).toBe(2)
    expect(view.positionsCount).toBe(2)

    const aapl = view.positions.find((p) => p.ticker === 'AAPL')!
    expect(aapl.sector).toBe('Big Tech')
    expect(aapl.unrealizedPnlUsd).toBe('500.0000')
    expect(aapl.weight).toBe('0.585938') // 1500 / 2560
    expect(aapl.weekRangeRatio).toBe('0.5000')
    const ko = view.positions.find((p) => p.ticker === 'KO')!
    expect(ko.unrealizedPnlUsd).toBe('60.0000') // 300 - 250 + 배당 10
    expect(view.totalUnrealizedPnlUsd).toBe('560.0000')
    // 당일 변동: 두 종목 모두 +1.23% → 전일가 = 현재가/1.0123
    // AAPL 10 × (150 - 148.1774...) + KO 5 × (60 - 59.2709...) = 18.2258 + 3.6452 = 21.8711
    expect(view.dailyChangeUsd).toBe('21.8710')
    expect(view.dailyChangeRatio).toBe('0.012300')
    expect(view.dailyChangeKrw).toBe('30619.4000')
  })

  it('거래소 자동 탐색(NAS 실패 → NYS) 후 META 박제, 같은 10분 슬롯은 캐시 사용', async () => {
    const { service, market, repo, advance } = await setup()
    market.prices.KO = { exchange: 'NYS', price: '60' }
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000' })
    await service.recordTrade({ type: 'BUY', ticker: 'KO', qty: '1', price: '50' })

    await service.view(false, false)
    expect(market.calls).toEqual(['KO@NAS', 'KO@NYS'])
    expect((await repo.findMeta('KO'))?.exchange).toBe('NYS')

    market.calls = []
    await service.view(false, false)
    expect(market.calls).toEqual([]) // 캐시 hit

    await service.view(false, true)
    expect(market.calls).toEqual(['KO@NYS']) // 강제 새로고침

    market.calls = []
    advance(11 * 60 * 1000)
    await service.view(false, false)
    expect(market.calls).toEqual(['KO@NYS']) // 다음 슬롯
  })

  it('시세 실패 종목은 null 필드로 격리되고 연속 실패 카운터가 쌓인다', async () => {
    const { service, market, repo } = await setup()
    market.prices.AAPL = { exchange: 'NAS', price: '150' }
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000' })
    await service.recordTrade({ type: 'BUY', ticker: 'AAPL', qty: '1', price: '100' })
    await service.view(false, false)
    delete market.prices.AAPL
    const view = await service.view(false, true)
    const aapl = view.positions[0]
    expect(aapl.lastPriceUsd).toBeNull()
    expect(aapl.weight).toBeNull()
    expect(view.quoteCount).toBe(0)
    expect((await repo.findMeta('AAPL'))?.consecutiveQuoteFailures).toBe(1)
  })

  it('입력 검증: 음수·0 금액, 메모 길이, sector 길이', async () => {
    const { service } = await setup()
    await expect(service.recordTrade({ type: 'DEPOSIT', cashAmount: '0' })).rejects.toThrow('0보다 커야')
    await expect(service.recordTrade({ type: 'DEPOSIT', cashAmount: 'abc' })).rejects.toThrow('숫자가 아닙니다')
    await expect(service.recordTrade({ type: 'DEPOSIT', cashAmount: '1', memo: 'x'.repeat(201) })).rejects.toThrow('memo')
    await expect(service.updateSector('AAPL', 'x'.repeat(31))).rejects.toThrow('sector')
  })

  it('거래 삭제 + 최근 거래 목록(최신순) + SELL 실현 손익', async () => {
    const { service } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000', executedAt: '2026-01-01T00:00:00Z' })
    await service.recordTrade({ type: 'BUY', ticker: 'T', qty: '2', price: '100', executedAt: '2026-01-02T00:00:00Z' })
    const sell = await service.recordTrade({ type: 'SELL', ticker: 'T', qty: '1', price: '150', fee: '1', executedAt: '2026-01-03T00:00:00Z' })
    const trades = await service.recentTrades(200)
    expect(trades.map((t) => t.type)).toEqual(['SELL', 'BUY', 'DEPOSIT'])
    expect(trades[0].realizedPnlUsd).toBe('49.0000')

    await service.deleteTrade(sell.tradeId)
    expect((await service.recentTrades(200)).length).toBe(2)
    await expect(service.deleteTrade('nope')).rejects.toThrow('찾을 수 없습니다')
  })

  it('스냅샷: 같은 KST 날짜는 덮어쓰기, 기본 조회 구간 90일', async () => {
    const { service } = await setup()
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '100' })
    const s1 = await service.takeSnapshot(false)
    expect(s1.date).toBe('2026-12-11')
    expect(s1.takenAt).toBe('2026-12-11T03:00:00.000+09:00')
    await service.recordTrade({ type: 'DEPOSIT', cashAmount: '50' })
    await service.takeSnapshot(false)
    const { snapshots } = await service.listSnapshots()
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].totalAssetsUsd).toBe('150.0000')
  })

  it('sector 단독 변경: META 가 없으면 거래소 미확정으로 생성', async () => {
    const { service, repo } = await setup()
    expect(await service.updateSector('msft', ' 반도체 ')).toEqual({ ticker: 'MSFT', sector: '반도체' })
    expect(await repo.findMeta('MSFT')).toMatchObject({ exchange: null, sector: '반도체' })
    expect(await service.updateSector('MSFT', '')).toEqual({ ticker: 'MSFT', sector: null })
  })
})

import { describe, expect, it } from 'vitest'
import { parseBackup, serializeBackup, toBackupFile, isEncryptedBackup } from './backup'
import { PortfolioService } from './service'
import { memoryRepository } from './testing'

// 복원 시 시세 실패 카운터는 0 으로 초기화된다 (기기 이동 후 새로 판단).
function withResetCounters<T extends { tickerMeta: { consecutiveQuoteFailures: number }[] }>(d: T): T {
  return { ...d, tickerMeta: d.tickerMeta.map((m) => ({ ...m, consecutiveQuoteFailures: 0 })) }
}

async function seeded() {
  const repo = await memoryRepository()
  const service = new PortfolioService({
    repo,
    market: { getQuote: async () => { throw new Error('offline') }, getUsdKrwRate: async () => '1400' },
  })
  await service.recordTrade({ type: 'DEPOSIT', cashAmount: '1000', memo: '첫 입금' })
  await service.recordTrade({ type: 'BUY', ticker: 'AAPL', qty: '1.5', price: '100', sector: 'Tech' })
  await service.takeSnapshot(false)
  return repo
}

describe('backup', () => {
  it('평문 백업 → 다른 DB 로 복원 시 데이터 동일', async () => {
    const source = await seeded()
    const exported = await source.exportUserData()
    const text = await serializeBackup(toBackupFile(exported, Date.now()))
    expect(isEncryptedBackup(text)).toBe(false)

    const target = await memoryRepository()
    const { data } = await parseBackup(text)
    await target.replaceUserData(data)
    expect(await target.exportUserData()).toEqual(withResetCounters(exported))
  })

  it('비밀번호 암호화 백업: 올바른 비밀번호만 복원', async () => {
    const exported = await (await seeded()).exportUserData()
    const text = await serializeBackup(toBackupFile(exported, Date.now()), 'pw-1234')
    expect(isEncryptedBackup(text)).toBe(true)
    expect(text).not.toContain('AAPL')
    await expect(parseBackup(text)).rejects.toThrow('비밀번호')
    await expect(parseBackup(text, 'wrong')).rejects.toThrow('복호화')
    expect((await parseBackup(text, 'pw-1234')).data).toEqual(withResetCounters(exported))
  }, 20_000)

  it('AWS 이관 형식(거래소 미상 META, 숫자 정규화) 수용', async () => {
    const text = JSON.stringify({
      format: 'stock-portfolio-backup',
      version: 1,
      exportedAt: '2026-12-11T00:00:00Z',
      source: 'aws-migration',
      data: {
        account: { cashUsd: '10.5', cumulativeDeposit: '100', cumulativeWithdraw: '0' },
        positions: [{ ticker: 'aapl', qty: '1', avgCost: '89.5', realizedPnl: '0' }],
        trades: [
          { id: 'a', type: 'DEPOSIT', executedAt: '2026-01-01T00:00:00.123456Z', cashAmount: '100' },
          { id: 'b', type: 'BUY', executedAt: '2026-01-02T00:00:00Z', ticker: 'AAPL', qty: '1', price: '89.5', fee: '0' },
        ],
        snapshots: [],
        tickerMeta: [{ ticker: 'AAPL', sector: 'Tech' }],
      },
    })
    const { data, source } = await parseBackup(text)
    expect(source).toBe('aws-migration')
    expect(data.state.positions[0]).toEqual({ ticker: 'AAPL', qty: '1.000000', avgCost: '89.5000', realizedPnl: '0.0000' })
    expect(data.trades[0].executedAt).toBe('2026-01-01T00:00:00.123Z')
    expect(data.trades[0].ticker).toBeNull()
    expect(data.tickerMeta[0]).toMatchObject({ exchange: null, sector: 'Tech' })
  })

  it('잘못된 파일은 명확한 오류', async () => {
    await expect(parseBackup('not json')).rejects.toThrow('JSON')
    await expect(parseBackup('{"format":"other"}')).rejects.toThrow('형식')
  })
})

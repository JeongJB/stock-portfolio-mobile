import type {
  BackupStatus,
  Exchange,
  PortfolioView,
  PositionView,
  RecordTradeRequest,
  RecordTradeResponse,
  SnapshotView,
  TradeSearchFilter,
  TradeSearchResponse,
  TradeView,
} from '../api/types'
import { D, ZERO, WEIGHT_SCALE, fixed, money, moneyStr, parseDec, quantity, MONEY_SCALE, QTY_SCALE, type Dec } from './decimal'
import type { Repository, UserData } from './db'
import { xirr, simpleReturn, type CashFlow } from './irr'
import { KisNotConfiguredError, type MarketData } from './market/kis'
import { Portfolio, computeStateAfterDelete, computeStateAfterReplace, realizedPnlBySellTradeId } from './portfolio'
import { addDays, kstDate, kstOffsetIso, kstTenMinuteSlot } from './time'
import { DomainError, NotFoundError, type Quote, type TickerMeta, type Trade } from './types'

// 백엔드 application/PortfolioApplicationService + ExchangeResolver + CachingMarketDataAdapter 이식.

export const MEMO_MAX_LENGTH = 200
export const SECTOR_MAX_LENGTH = 30
const FAILURE_THRESHOLD = 3
const SEARCH_ORDER: Exchange[] = ['NAS', 'NYS', 'AMS']
const QUOTE_CACHE_TTL_MS = 60 * 60 * 1000
const QUOTE_FETCH_CONCURRENCY = 4
const QUOTE_FETCH_MAX_RETRIES = 3
const QUOTE_FETCH_RETRY_DELAY_MS = 1000
const DEFAULT_SNAPSHOT_DAYS = 90
const WEEK_RANGE_RATIO_SCALE = 4
const DAY_MS = 24 * 60 * 60 * 1000
/** 마지막 백업 후 이 기간이 지났고 그 사이 데이터가 바뀌었으면 백업 알림. */
export const BACKUP_REMINDER_DAYS = 14
/** 알림 "나중에" 를 누르면 이 기간 동안 숨긴다. */
export const BACKUP_SNOOZE_DAYS = 3

// kv 키 (암호화 DB 안, 백업 파일에는 포함되지 않음)
export const KV_LAST_BACKUP_AT = 'backup.lastAt'
export const KV_BACKUP_SNOOZED_UNTIL = 'backup.snoozedUntil'
export const KV_DATA_MODIFIED_AT = 'data.modifiedAt'
export const KV_AUTO_SNAPSHOT = 'snapshot.auto'

export interface ServiceDeps {
  repo: Repository
  market: MarketData
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export class PortfolioService {
  private readonly repo: Repository
  private readonly market: MarketData
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  /** 쓰기 작업 직렬화 (읽기-수정-쓰기 경합 방지). */
  private writeChain: Promise<unknown> = Promise.resolve()

  constructor(deps: ServiceDeps) {
    this.repo = deps.repo
    this.market = deps.market
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(fn, fn)
    this.writeChain = run.catch(() => undefined)
    return run
  }

  // ---------------------------------------------------------------- 거래 기록

  recordTrade(req: RecordTradeRequest): Promise<RecordTradeResponse> {
    return this.serialized(async () => {
      const { trade, sector } = this.toTrade(req)
      const portfolio = Portfolio.fromState(await this.repo.loadState())
      portfolio.apply(trade)
      await this.repo.recordTrade(trade, portfolio.toState())
      await this.markModified()
      // BUY 에 sector 가 있으면 META 갱신 (best-effort — 실패해도 거래는 유지)
      if (trade.type === 'BUY' && sector != null && trade.ticker) {
        try {
          await this.saveSector(trade.ticker, sector)
        } catch {
          // 무시
        }
      }
      return { tradeId: trade.id, executedAt: trade.executedAt, type: trade.type }
    })
  }

  private toTrade(req: RecordTradeRequest): { trade: Trade; sector: string | null } {
    if (!req.type) throw new DomainError('거래 종류(type)는 필수입니다')
    const qty = positiveOrNull(req.qty, 'qty')
    const price = positiveOrNull(req.price, 'price')
    const cashAmount = positiveOrNull(req.cashAmount, 'cashAmount')
    const feeDec = parseOptional(req.fee, 'fee')
    if (feeDec && feeDec.isNegative()) throw new DomainError('fee 는 0 이상이어야 합니다')
    const memo = normalizeMemo(req.memo)
    const sector = normalizeSector(req.sector)
    const ticker = req.ticker == null || req.ticker.trim() === '' ? null : req.ticker.trim().toUpperCase()

    let executedAt: string
    if (req.executedAt) {
      const ms = Date.parse(req.executedAt)
      if (Number.isNaN(ms)) throw new DomainError(`executedAt 형식이 올바르지 않습니다: ${req.executedAt}`)
      executedAt = new Date(ms).toISOString()
    } else {
      executedAt = new Date(this.now()).toISOString()
    }

    const base: Trade = {
      id: crypto.randomUUID(),
      type: req.type,
      executedAt,
      ticker: null,
      qty: null,
      price: null,
      fee: null,
      cashAmount: null,
      memo,
    }
    switch (req.type) {
      case 'DEPOSIT':
      case 'WITHDRAW':
        return { trade: { ...base, cashAmount: cashAmount && moneyStr(cashAmount) }, sector }
      case 'BUY':
      case 'SELL':
        return {
          trade: {
            ...base,
            ticker,
            qty: qty && fixed(quantity(qty), QTY_SCALE),
            price: price && moneyStr(price),
            fee: moneyStr(feeDec ?? ZERO),
          },
          sector,
        }
      case 'DIVIDEND':
        return { trade: { ...base, ticker, cashAmount: cashAmount && moneyStr(cashAmount) }, sector }
      default:
        throw new DomainError(`알 수 없는 거래 종류: ${String(req.type)}`)
    }
  }

  // ---------------------------------------------------------------- 거래 삭제

  deleteTrade(tradeId: string): Promise<void> {
    return this.serialized(async () => {
      const all = await this.repo.listAllTrades()
      const target = all.find((t) => t.id === tradeId)
      if (!target) throw new NotFoundError(`거래를 찾을 수 없습니다: ${tradeId}`)
      const current = await this.repo.loadState()
      const rebuilt = computeStateAfterDelete(current, target, all)
      await this.repo.deleteTradeAndReplaceDerived(target.id, rebuilt)
      await this.markModified()
    })
  }

  // ---------------------------------------------------------------- 거래 수정

  /**
   * 거래 1건 수정. 같은 id 를 유지한 채 행을 교체하고 파생 캐시를 같은 트랜잭션에서 갱신한다.
   * executedAt 을 비우면 기존 시각을 유지한다 (신규 입력처럼 "지금" 이 되지 않도록).
   */
  updateTrade(tradeId: string, req: RecordTradeRequest): Promise<RecordTradeResponse> {
    return this.serialized(async () => {
      const all = await this.repo.listAllTrades()
      const target = all.find((t) => t.id === tradeId)
      if (!target) throw new NotFoundError(`거래를 찾을 수 없습니다: ${tradeId}`)
      const { trade: parsed, sector } = this.toTrade({ ...req, executedAt: req.executedAt || target.executedAt })
      const updated: Trade = { ...parsed, id: target.id }
      const current = await this.repo.loadState()
      const rebuilt = computeStateAfterReplace(current, target, updated, all)
      await this.repo.replaceTradeAndDerived(target.id, updated, rebuilt)
      await this.markModified()
      if (updated.type === 'BUY' && sector != null && updated.ticker) {
        try {
          await this.saveSector(updated.ticker, sector)
        } catch {
          // 무시 (recordTrade 와 동일)
        }
      }
      return { tradeId: updated.id, executedAt: updated.executedAt, type: updated.type }
    })
  }

  // ---------------------------------------------------------------- 거래 내역

  async recentTrades(limit: number): Promise<TradeView[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new DomainError(`limit 은 1~1000 범위여야 한다 (입력: ${limit})`)
    }
    const realized = realizedPnlBySellTradeId(await this.repo.listAllTrades())
    const recent = await this.repo.listRecentTrades(limit)
    return recent.map((t) => toTradeView(t, realized.get(t.id)))
  }

  /** 조건 검색. 1인용 규모라 전체를 읽어 메모리에서 거른다. 결과는 시각 역순. */
  async searchTrades(filter: TradeSearchFilter, limit: number): Promise<TradeSearchResponse> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) {
      throw new DomainError(`limit 은 1~10000 범위여야 한다 (입력: ${limit})`)
    }
    if (filter.from && filter.to && filter.from > filter.to) {
      throw new DomainError(`시작일(${filter.from})이 종료일(${filter.to})보다 늦습니다`)
    }
    const all = await this.repo.listAllTrades()
    const realized = realizedPnlBySellTradeId(all)
    const tickers = [...new Set(all.map((t) => t.ticker).filter((t): t is string => !!t))].sort()
    const types = filter.types && filter.types.length > 0 ? new Set(filter.types) : null
    const ticker = filter.ticker?.trim().toUpperCase() || null
    const text = filter.text?.trim().toLowerCase() || null
    const matched = all
      .filter((t) => {
        if (types && !types.has(t.type)) return false
        if (ticker && t.ticker !== ticker) return false
        if (filter.from || filter.to) {
          const d = kstDate(Date.parse(t.executedAt))
          if (filter.from && d < filter.from) return false
          if (filter.to && d > filter.to) return false
        }
        if (text) {
          const hay = `${t.ticker ?? ''} ${t.memo ?? ''}`.toLowerCase()
          if (!hay.includes(text)) return false
        }
        return true
      })
      .reverse()
    return {
      trades: matched.slice(0, limit).map((t) => toTradeView(t, realized.get(t.id))),
      total: matched.length,
      tickers,
    }
  }

  // ---------------------------------------------------------------- sector

  updateSector(ticker: string, sector: string | null): Promise<{ ticker: string; sector: string | null }> {
    return this.serialized(async () => {
      const upper = ticker.trim().toUpperCase()
      if (!upper) throw new DomainError('ticker 는 비어 있을 수 없다')
      const saved = await this.saveSector(upper, normalizeSector(sector))
      await this.markModified()
      return { ticker: upper, sector: saved }
    })
  }

  private async saveSector(ticker: string, sector: string | null): Promise<string | null> {
    const existing = await this.repo.findMeta(ticker)
    const updated: TickerMeta = existing
      ? { ...existing, sector }
      : { ticker, exchange: null, lastVerifiedAt: null, consecutiveQuoteFailures: 0, sector }
    await this.repo.saveMeta(updated)
    return updated.sector
  }

  // ---------------------------------------------------------------- 평가 뷰

  async view(dstActive: boolean, forceRefresh: boolean): Promise<PortfolioView> {
    const nowMs = this.now()
    const state = await this.repo.loadState()
    const portfolio = Portfolio.fromState(state)
    const usdKrwRate = new D(await this.market.getUsdKrwRate())
    const asOf = kstOffsetIso(nowMs)
    const allTrades = await this.repo.listAllTrades()
    await this.repo.purgeExpiredQuotes(nowMs).catch(() => undefined)

    // 0) ticker 별 누적 배당 (보유 여부 무관)
    const dividendsByTicker = new Map<string, Dec>()
    for (const t of allTrades) {
      if (t.type !== 'DIVIDEND' || !t.ticker || t.cashAmount == null) continue
      dividendsByTicker.set(t.ticker, (dividendsByTicker.get(t.ticker) ?? ZERO).plus(t.cashAmount))
    }

    // 1) 시세 조회 (종목별 실패 격리, 제한된 병렬)
    const sorted = [...state.positions].sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0))
    const quoteByTicker = new Map<string, Quote>()
    const sectorByTicker = new Map<string, string>()
    await runWithConcurrency(sorted, QUOTE_FETCH_CONCURRENCY, async (p) => {
      try {
        const meta = await this.resolveWithMeta(p.ticker, dstActive)
        if (meta.sector) sectorByTicker.set(p.ticker, meta.sector)
        const quote = await this.fetchQuoteWithRetry(p.ticker, meta.exchange!, dstActive, forceRefresh)
        quoteByTicker.set(p.ticker, quote)
        await this.onQuoteSuccess(p.ticker, meta.exchange!)
      } catch (e) {
        if (!(e instanceof KisNotConfiguredError)) await this.onQuoteFailure(p.ticker).catch(() => undefined)
        const meta = await this.repo.findMeta(p.ticker).catch(() => null)
        if (meta?.sector) sectorByTicker.set(p.ticker, meta.sector)
      }
    })

    let quoteAsOf: string | null = null
    for (const q of quoteByTicker.values()) {
      if (quoteAsOf == null || Date.parse(q.asOf) < Date.parse(quoteAsOf)) quoteAsOf = q.asOf
    }

    // 2) 평가액 합 / 분모
    const cashUsd = portfolio.cashUsd
    let totalMarketValueUsd = ZERO
    for (const p of sorted) {
      const q = quoteByTicker.get(p.ticker)
      if (q) totalMarketValueUsd = totalMarketValueUsd.plus(new D(q.price).times(p.qty))
    }
    const denominator = totalMarketValueUsd.plus(cashUsd)

    // 3) 포지션 뷰
    const positions: PositionView[] = []
    let totalCostBasisUsd = ZERO
    let totalUnrealizedPnlUsd = ZERO
    for (const p of sorted) {
      const qty = new D(p.qty)
      const avgCost = new D(p.avgCost)
      const costBasis = avgCost.times(qty)
      totalCostBasisUsd = totalCostBasisUsd.plus(costBasis)
      const quote = quoteByTicker.get(p.ticker)
      const view: PositionView = {
        ticker: p.ticker,
        qty: p.qty,
        avgCostUsd: p.avgCost,
        avgCostKrw: toKrw(avgCost, usdKrwRate),
        realizedPnlUsd: p.realizedPnl,
        lastPriceUsd: null,
        lastPriceKrw: null,
        marketValueUsd: null,
        marketValueKrw: null,
        weight: null,
        unrealizedPnlUsd: null,
        unrealizedPnlKrw: null,
        dailyChangePct: null,
        weekHigh52Usd: null,
        weekLow52Usd: null,
        weekRangeRatio: null,
        sector: sectorByTicker.get(p.ticker) ?? null,
      }
      if (quote) {
        const last = new D(quote.price)
        const marketValue = money(last.times(qty))
        const dividend = dividendsByTicker.get(p.ticker) ?? ZERO
        const unrealized = money(marketValue.minus(costBasis).plus(dividend))
        totalUnrealizedPnlUsd = totalUnrealizedPnlUsd.plus(unrealized)
        view.lastPriceUsd = quote.price
        view.lastPriceKrw = toKrw(last, usdKrwRate)
        view.marketValueUsd = fixed(marketValue, MONEY_SCALE)
        view.marketValueKrw = toKrw(marketValue, usdKrwRate)
        view.weight = weight(marketValue, denominator)
        view.unrealizedPnlUsd = fixed(unrealized, MONEY_SCALE)
        view.unrealizedPnlKrw = toKrw(unrealized, usdKrwRate)
        view.dailyChangePct = quote.dailyChangePct
        view.weekHigh52Usd = quote.weekHigh52
        view.weekLow52Usd = quote.weekLow52
        view.weekRangeRatio = weekRangeRatio(last, quote.weekHigh52, quote.weekLow52)
      }
      positions.push(view)
    }
    // 시세 실패 종목·미보유 종목의 누적 배당도 전체 손익 합계엔 포함
    for (const [ticker, amount] of dividendsByTicker) {
      if (!quoteByTicker.has(ticker)) totalUnrealizedPnlUsd = totalUnrealizedPnlUsd.plus(amount)
    }

    // 3-1) 당일 변동: 전일 종가 = 현재가 / (1 + 등락률/100)
    let dailyChange = ZERO
    let prevValue = ZERO
    let dailyCount = 0
    for (const p of sorted) {
      const q = quoteByTicker.get(p.ticker)
      if (!q || q.dailyChangePct == null) continue
      const pct = new D(q.dailyChangePct)
      const factor = pct.dividedBy(100).plus(1)
      if (!factor.isPositive()) continue
      const last = new D(q.price)
      const prev = last.dividedBy(factor)
      dailyChange = dailyChange.plus(last.minus(prev).times(p.qty))
      prevValue = prevValue.plus(prev.times(p.qty))
      dailyCount++
    }

    // 4) 수익률
    const currentTotalUsd = totalMarketValueUsd.plus(cashUsd)
    const principal = portfolio.principal()
    const flows: CashFlow[] = []
    for (const t of allTrades) {
      if (t.cashAmount == null) continue
      const amount = new D(t.cashAmount)
      if (t.type === 'DEPOSIT') flows.push({ at: Date.parse(t.executedAt), amountUsd: amount.negated() })
      else if (t.type === 'WITHDRAW' || t.type === 'DIVIDEND') flows.push({ at: Date.parse(t.executedAt), amountUsd: amount })
    }
    let irr: string | null = null
    if (flows.length > 0) {
      flows.push({ at: nowMs, amountUsd: currentTotalUsd })
      irr = xirr(flows)
    }

    return {
      cashUsd: fixed(cashUsd, MONEY_SCALE),
      cashKrw: toKrw(cashUsd, usdKrwRate),
      cashWeight: weight(cashUsd, denominator),
      principalUsd: fixed(principal, MONEY_SCALE),
      principalKrw: toKrw(principal, usdKrwRate),
      cumulativeDepositUsd: fixed(portfolio.cumulativeDeposit, MONEY_SCALE),
      cumulativeWithdrawUsd: fixed(portfolio.cumulativeWithdraw, MONEY_SCALE),
      totalMarketValueUsd: fixed(totalMarketValueUsd, MONEY_SCALE),
      totalMarketValueKrw: toKrw(totalMarketValueUsd, usdKrwRate),
      totalCostBasisUsd: fixed(totalCostBasisUsd, MONEY_SCALE),
      totalCostBasisKrw: toKrw(totalCostBasisUsd, usdKrwRate),
      totalUnrealizedPnlUsd: fixed(totalUnrealizedPnlUsd, MONEY_SCALE),
      totalUnrealizedPnlKrw: toKrw(totalUnrealizedPnlUsd, usdKrwRate),
      totalAssetsUsd: fixed(currentTotalUsd, MONEY_SCALE),
      totalAssetsKrw: toKrw(currentTotalUsd, usdKrwRate),
      usdKrwRate: usdKrwRate.toString(),
      asOf,
      positions,
      irr,
      simpleReturn: simpleReturn(currentTotalUsd, principal),
      quoteAsOf,
      quoteCount: quoteByTicker.size,
      positionsCount: sorted.length,
      dailyChangeUsd: dailyCount > 0 ? fixed(dailyChange, MONEY_SCALE) : null,
      dailyChangeKrw: dailyCount > 0 ? toKrw(money(dailyChange), usdKrwRate) : null,
      dailyChangeRatio: dailyCount > 0 ? weight(dailyChange, prevValue) : null,
    }
  }

  // ---------------------------------------------------------------- 스냅샷

  async takeSnapshot(dstActive: boolean): Promise<SnapshotView> {
    const view = await this.view(dstActive, false)
    const snapshot = toSnapshot(view)
    await this.serialized(async () => {
      await this.repo.saveSnapshot(snapshot)
      await this.markModified()
    })
    return snapshot
  }

  /**
   * 오늘(KST) 스냅샷이 없으면 자동으로 박제한다. 저장했으면 스냅샷, 아니면 null.
   * - 설정에서 끈 경우, 이미 오늘 스냅샷이 있는 경우(수동 포함) 건너뛴다 — 덮어쓰지 않는다.
   * - 보유 종목 중 시세를 하나라도 못 받았으면 평가액이 과소 계산되므로 건너뛴다 (다음 기회에 재시도).
   * - 거래가 하나도 없는 빈 포트폴리오도 건너뛴다.
   */
  async autoSnapshotIfDue(dstActive: boolean): Promise<SnapshotView | null> {
    if (!(await this.isAutoSnapshotEnabled())) return null
    if (await this.repo.hasSnapshot(kstDate(this.now()))) return null
    const view = await this.view(dstActive, false)
    if (view.quoteCount < view.positionsCount) return null
    if (new D(view.totalAssetsUsd).isZero() && new D(view.principalUsd).isZero()) return null
    const snapshot = toSnapshot(view)
    const saved = await this.serialized(async () => {
      // view 계산 중 수동 박제가 끼어들었으면 그대로 둔다.
      if (await this.repo.hasSnapshot(snapshot.date)) return false
      await this.repo.saveSnapshot(snapshot)
      await this.markModified()
      return true
    })
    return saved ? snapshot : null
  }

  async isAutoSnapshotEnabled(): Promise<boolean> {
    // 기본값: 켜짐
    return (await this.repo.getKv(KV_AUTO_SNAPSHOT)) !== '0'
  }

  async setAutoSnapshotEnabled(enabled: boolean): Promise<void> {
    await this.repo.setKv(KV_AUTO_SNAPSHOT, enabled ? '1' : '0')
  }

  // ---------------------------------------------------------------- 백업 알림

  async backupStatus(): Promise<BackupStatus> {
    const nowMs = this.now()
    const [lastBackupAt, dataModifiedAt, snoozedUntil] = await Promise.all([
      this.repo.getKv(KV_LAST_BACKUP_AT),
      this.repo.getKv(KV_DATA_MODIFIED_AT),
      this.repo.getKv(KV_BACKUP_SNOOZED_UNTIL),
    ])
    let reminderDue: boolean
    if (snoozedUntil && Date.parse(snoozedUntil) > nowMs) {
      reminderDue = false
    } else if (!lastBackupAt) {
      // 백업한 적이 없다: 거래가 하나라도 있으면 알림
      reminderDue = (await this.repo.listRecentTrades(1)).length > 0
    } else {
      const last = Date.parse(lastBackupAt)
      const modified = dataModifiedAt ? Date.parse(dataModifiedAt) : 0
      reminderDue = modified > last && nowMs - last >= BACKUP_REMINDER_DAYS * DAY_MS
    }
    const daysSinceLastBackup = lastBackupAt ? Math.max(0, Math.floor((nowMs - Date.parse(lastBackupAt)) / DAY_MS)) : null
    return { lastBackupAt, daysSinceLastBackup, dataModifiedAt, reminderDue }
  }

  /** 백업 파일을 내보낸 직후 호출. */
  async markBackupDone(): Promise<void> {
    await this.repo.setKv(KV_LAST_BACKUP_AT, new Date(this.now()).toISOString())
    await this.repo.setKv(KV_BACKUP_SNOOZED_UNTIL, null)
  }

  async snoozeBackupReminder(): Promise<void> {
    await this.repo.setKv(KV_BACKUP_SNOOZED_UNTIL, new Date(this.now() + BACKUP_SNOOZE_DAYS * DAY_MS).toISOString())
  }

  /**
   * 백업에서 복원. 복원 직후의 데이터는 그 백업 파일과 같으므로 "백업됨" 상태로 기록한다.
   */
  restoreUserData(data: UserData): Promise<void> {
    return this.serialized(async () => {
      await this.repo.replaceUserData(data)
      const nowIso = new Date(this.now()).toISOString()
      await this.repo.setKv(KV_DATA_MODIFIED_AT, nowIso)
      await this.repo.setKv(KV_LAST_BACKUP_AT, nowIso)
      await this.repo.setKv(KV_BACKUP_SNOOZED_UNTIL, null)
    })
  }

  private async markModified(): Promise<void> {
    await this.repo.setKv(KV_DATA_MODIFIED_AT, new Date(this.now()).toISOString())
  }

  async listSnapshots(from?: string, to?: string): Promise<{ snapshots: SnapshotView[] }> {
    const effectiveTo = to || kstDate(this.now())
    const effectiveFrom = from || addDays(effectiveTo, -DEFAULT_SNAPSHOT_DAYS)
    if (effectiveFrom > effectiveTo) {
      throw new DomainError(`from(${effectiveFrom})은 to(${effectiveTo})보다 늦을 수 없다`)
    }
    return { snapshots: await this.repo.findSnapshots(effectiveFrom, effectiveTo) }
  }

  // ---------------------------------------------------------------- 시세 + 거래소 결정

  /** META 가 없거나·거래소 미확정이거나·연속 실패가 임계 이상이면 NAS → NYS → AMS 탐색. */
  private async resolveWithMeta(ticker: string, dstActive: boolean): Promise<TickerMeta> {
    const existing = await this.repo.findMeta(ticker)
    if (existing && existing.exchange && existing.consecutiveQuoteFailures < FAILURE_THRESHOLD) return existing
    let lastError: unknown = null
    for (const exchange of SEARCH_ORDER) {
      try {
        await this.cachedQuote(ticker, exchange, dstActive, false)
        const updated: TickerMeta = {
          ticker,
          exchange,
          lastVerifiedAt: new Date(this.now()).toISOString(),
          consecutiveQuoteFailures: 0,
          sector: existing?.sector ?? null,
        }
        await this.repo.saveMeta(updated)
        return updated
      } catch (e) {
        if (e instanceof KisNotConfiguredError) throw e
        lastError = e
      }
    }
    throw lastError ?? new Error(`거래소 탐색 실패: ${ticker}`)
  }

  private async onQuoteSuccess(ticker: string, exchange: Exchange): Promise<void> {
    const meta = await this.repo.findMeta(ticker)
    const nowMs = this.now()
    if (meta && meta.consecutiveQuoteFailures === 0 && meta.lastVerifiedAt &&
        kstDate(Date.parse(meta.lastVerifiedAt)) === kstDate(nowMs)) {
      return
    }
    await this.repo.saveMeta({
      ticker,
      exchange,
      lastVerifiedAt: new Date(nowMs).toISOString(),
      consecutiveQuoteFailures: 0,
      sector: meta?.sector ?? null,
    })
  }

  private async onQuoteFailure(ticker: string): Promise<void> {
    const meta = await this.repo.findMeta(ticker)
    if (!meta) return
    await this.repo.saveMeta({ ...meta, consecutiveQuoteFailures: meta.consecutiveQuoteFailures + 1 })
  }

  private async fetchQuoteWithRetry(ticker: string, exchange: Exchange, dstActive: boolean, forceRefresh: boolean): Promise<Quote> {
    let lastError: unknown = null
    for (let attempt = 1; attempt <= QUOTE_FETCH_MAX_RETRIES + 1; attempt++) {
      try {
        return await this.cachedQuote(ticker, exchange, dstActive, forceRefresh)
      } catch (e) {
        if (e instanceof KisNotConfiguredError) throw e
        lastError = e
        if (attempt <= QUOTE_FETCH_MAX_RETRIES) await this.sleep(QUOTE_FETCH_RETRY_DELAY_MS)
      }
    }
    throw lastError
  }

  /** KST 10분 슬롯 단위 시세 캐시. forceRefresh 면 캐시 read 를 건너뛰고 결과로 덮어쓴다. */
  private async cachedQuote(ticker: string, exchange: Exchange, dstActive: boolean, forceRefresh: boolean): Promise<Quote> {
    const nowMs = this.now()
    const slot = kstTenMinuteSlot(nowMs)
    if (!forceRefresh) {
      const cached = await this.repo.findQuote(ticker, exchange, slot, nowMs).catch(() => null)
      if (cached) return cached
    }
    const fresh = await this.market.getQuote(ticker, exchange, dstActive, forceRefresh)
    await this.repo.putQuote(fresh, slot, nowMs + QUOTE_CACHE_TTL_MS).catch(() => undefined)
    return fresh
  }
}

// ---------------------------------------------------------------- helpers

function toSnapshot(view: PortfolioView): SnapshotView {
  return {
    date: view.asOf.slice(0, 10),
    takenAt: view.asOf,
    usdKrwRate: view.usdKrwRate,
    cashUsd: view.cashUsd,
    cashKrw: view.cashKrw,
    principalUsd: view.principalUsd,
    principalKrw: view.principalKrw,
    totalMarketValueUsd: view.totalMarketValueUsd,
    totalMarketValueKrw: view.totalMarketValueKrw,
    totalCostBasisUsd: view.totalCostBasisUsd,
    totalCostBasisKrw: view.totalCostBasisKrw,
    totalUnrealizedPnlUsd: view.totalUnrealizedPnlUsd,
    totalUnrealizedPnlKrw: view.totalUnrealizedPnlKrw,
    totalAssetsUsd: view.totalAssetsUsd,
    totalAssetsKrw: view.totalAssetsKrw,
  }
}

function toTradeView(t: Trade, realizedPnlUsd: string | undefined): TradeView {
  const v: TradeView = { tradeId: t.id, type: t.type, executedAt: t.executedAt }
  if (t.ticker != null) v.ticker = t.ticker
  if (t.qty != null) v.qty = t.qty
  if (t.price != null) v.price = t.price
  if (t.fee != null) v.fee = t.fee
  if (t.cashAmount != null) v.cashAmount = t.cashAmount
  if (t.memo != null) v.memo = t.memo
  if (realizedPnlUsd != null) v.realizedPnlUsd = realizedPnlUsd
  return v
}

function parseOptional(raw: string | undefined, field: string): Dec | null {
  if (raw == null || String(raw).trim() === '') return null
  const d = parseDec(raw)
  if (!d) throw new DomainError(`${field} 값이 숫자가 아닙니다: ${raw}`)
  return d
}

function positiveOrNull(raw: string | undefined, field: string): Dec | null {
  const d = parseOptional(raw, field)
  if (d && (d.isNegative() || d.isZero())) throw new DomainError(`${field} 는 0보다 커야 합니다`)
  return d
}

export function normalizeMemo(raw: string | null | undefined): string | null {
  if (raw == null || raw.trim() === '') return null
  if (raw.length > MEMO_MAX_LENGTH) {
    throw new DomainError(`memo 는 최대 ${MEMO_MAX_LENGTH}자 (입력: ${raw.length}자)`)
  }
  return raw
}

export function normalizeSector(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (trimmed.length > SECTOR_MAX_LENGTH) {
    throw new DomainError(`sector 는 최대 ${SECTOR_MAX_LENGTH}자 (입력: ${trimmed.length}자)`)
  }
  return trimmed
}

function toKrw(usd: Dec, rate: Dec): string {
  return fixed(usd.times(rate), MONEY_SCALE)
}

function weight(numerator: Dec, denominator: Dec): string {
  if (denominator.isZero()) return fixed(ZERO, WEIGHT_SCALE)
  return fixed(numerator.dividedBy(denominator), WEIGHT_SCALE)
}

function weekRangeRatio(last: Dec, highRaw: string | null, lowRaw: string | null): string | null {
  if (highRaw == null || lowRaw == null) return null
  const high = new D(highRaw)
  const low = new D(lowRaw)
  const range = high.minus(low)
  if (range.isNegative() || range.isZero()) return null
  const ratio = new D(fixed(last.minus(low).dividedBy(range), WEEK_RANGE_RATIO_SCALE))
  if (ratio.isNegative()) return fixed(ZERO, WEEK_RANGE_RATIO_SCALE)
  if (ratio.greaterThan(1)) return fixed(new D(1), WEEK_RANGE_RATIO_SCALE)
  return fixed(ratio, WEEK_RANGE_RATIO_SCALE)
}

async function runWithConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      await fn(item)
    }
  })
  await Promise.all(workers)
}

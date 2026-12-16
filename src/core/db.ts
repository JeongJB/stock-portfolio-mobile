import type { SnapshotView, Exchange, TradeType } from '../api/types'
import type { AccountState, PortfolioState, PositionState, Quote, TickerMeta, Trade } from './types'

/**
 * 플랫폼별 SQLite 구현(Android: @capacitor-community/sqlite + SQLCipher, 웹 개발·테스트: sql.js)이
 * 공통으로 제공하는 최소 인터페이스.
 */
export interface SqlDb {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
  /** 여러 문장을 하나의 트랜잭션으로 실행 (전부 성공 또는 전부 롤백). */
  transaction(statements: SqlStatement[]): Promise<void>
  /** 스키마 등 파라미터 없는 다중 문장 실행. */
  executeScript(sql: string): Promise<void>
}

export interface SqlStatement {
  sql: string
  params?: unknown[]
}

export const SCHEMA_VERSION = 1

// 숫자는 정밀도 보존을 위해 모두 TEXT 로 저장한다.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  executed_at TEXT NOT NULL,
  ticker TEXT,
  qty TEXT,
  price TEXT,
  fee TEXT,
  cash_amount TEXT,
  memo TEXT
);
CREATE INDEX IF NOT EXISTS idx_trades_executed_at ON trades (executed_at);
CREATE TABLE IF NOT EXISTS positions (
  ticker TEXT PRIMARY KEY NOT NULL,
  qty TEXT NOT NULL,
  avg_cost TEXT NOT NULL,
  realized_pnl TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  cash_usd TEXT NOT NULL,
  cumulative_deposit TEXT NOT NULL,
  cumulative_withdraw TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  date TEXT PRIMARY KEY NOT NULL,
  body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ticker_meta (
  ticker TEXT PRIMARY KEY NOT NULL,
  exchange TEXT,
  last_verified_at TEXT,
  consecutive_quote_failures INTEGER NOT NULL DEFAULT 0,
  sector TEXT
);
CREATE TABLE IF NOT EXISTS quote_cache (
  ticker TEXT NOT NULL,
  exchange TEXT NOT NULL,
  slot TEXT NOT NULL,
  body TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (ticker, exchange, slot)
);
CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`

const ZERO_ACCOUNT: AccountState = { cashUsd: '0.0000', cumulativeDeposit: '0.0000', cumulativeWithdraw: '0.0000' }

interface TradeRow {
  id: string
  type: string
  executed_at: string
  ticker: string | null
  qty: string | null
  price: string | null
  fee: string | null
  cash_amount: string | null
  memo: string | null
}

function rowToTrade(r: TradeRow): Trade {
  return {
    id: r.id,
    type: r.type as TradeType,
    executedAt: r.executed_at,
    ticker: r.ticker ?? null,
    qty: r.qty ?? null,
    price: r.price ?? null,
    fee: r.fee ?? null,
    cashAmount: r.cash_amount ?? null,
    memo: r.memo ?? null,
  }
}

function insertTrade(t: Trade): SqlStatement {
  return {
    sql: `INSERT INTO trades (id, type, executed_at, ticker, qty, price, fee, cash_amount, memo)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [t.id, t.type, t.executedAt, t.ticker, t.qty, t.price, t.fee, t.cashAmount, t.memo],
  }
}

/** 파생 캐시(현금·포지션) 전체 교체 문장. */
function replaceDerived(state: PortfolioState): SqlStatement[] {
  const stmts: SqlStatement[] = [
    {
      sql: `INSERT OR REPLACE INTO account (id, cash_usd, cumulative_deposit, cumulative_withdraw)
            VALUES (1, ?, ?, ?)`,
      params: [state.account.cashUsd, state.account.cumulativeDeposit, state.account.cumulativeWithdraw],
    },
    { sql: 'DELETE FROM positions' },
  ]
  for (const p of state.positions) {
    stmts.push({
      sql: 'INSERT INTO positions (ticker, qty, avg_cost, realized_pnl) VALUES (?, ?, ?, ?)',
      params: [p.ticker, p.qty, p.avgCost, p.realizedPnl],
    })
  }
  return stmts
}

function metaUpsert(m: TickerMeta): SqlStatement {
  return {
    sql: `INSERT OR REPLACE INTO ticker_meta (ticker, exchange, last_verified_at, consecutive_quote_failures, sector)
          VALUES (?, ?, ?, ?, ?)`,
    params: [m.ticker, m.exchange, m.lastVerifiedAt, m.consecutiveQuoteFailures, m.sector],
  }
}

/** 백업/이관 단위로 다루는 사용자 데이터 전체 (시세 캐시·토큰·KIS 키 제외). */
export interface UserData {
  state: PortfolioState
  trades: Trade[]
  snapshots: SnapshotView[]
  tickerMeta: TickerMeta[]
}

export class Repository {
  private readonly db: SqlDb

  constructor(db: SqlDb) {
    this.db = db
  }

  async migrate(): Promise<void> {
    await this.db.executeScript(SCHEMA)
  }

  // ---- 포트폴리오 상태 ----

  async loadState(): Promise<PortfolioState> {
    const acc = await this.db.query<{ cash_usd: string; cumulative_deposit: string; cumulative_withdraw: string }>(
      'SELECT cash_usd, cumulative_deposit, cumulative_withdraw FROM account WHERE id = 1',
    )
    const positions = await this.db.query<{ ticker: string; qty: string; avg_cost: string; realized_pnl: string }>(
      'SELECT ticker, qty, avg_cost, realized_pnl FROM positions ORDER BY ticker',
    )
    return {
      account: acc[0]
        ? {
            cashUsd: acc[0].cash_usd,
            cumulativeDeposit: acc[0].cumulative_deposit,
            cumulativeWithdraw: acc[0].cumulative_withdraw,
          }
        : { ...ZERO_ACCOUNT },
      positions: positions.map(
        (p): PositionState => ({ ticker: p.ticker, qty: p.qty, avgCost: p.avg_cost, realizedPnl: p.realized_pnl }),
      ),
    }
  }

  /** 거래 append + 파생 캐시 교체를 한 트랜잭션으로. */
  async recordTrade(trade: Trade, newState: PortfolioState): Promise<void> {
    await this.db.transaction([insertTrade(trade), ...replaceDerived(newState)])
  }

  /** 거래 삭제 + 파생 캐시 교체를 한 트랜잭션으로. */
  async deleteTradeAndReplaceDerived(tradeId: string, newState: PortfolioState): Promise<void> {
    await this.db.transaction([{ sql: 'DELETE FROM trades WHERE id = ?', params: [tradeId] }, ...replaceDerived(newState)])
  }

  /** 거래 수정(같은 id 의 행 교체) + 파생 캐시 교체를 한 트랜잭션으로. */
  async replaceTradeAndDerived(oldId: string, trade: Trade, newState: PortfolioState): Promise<void> {
    await this.db.transaction([
      { sql: 'DELETE FROM trades WHERE id = ?', params: [oldId] },
      insertTrade(trade),
      ...replaceDerived(newState),
    ])
  }

  // ---- 거래 ----

  async listAllTrades(): Promise<Trade[]> {
    const rows = await this.db.query<TradeRow>('SELECT * FROM trades ORDER BY executed_at ASC, id ASC')
    return rows.map(rowToTrade)
  }

  async listRecentTrades(limit: number): Promise<Trade[]> {
    const rows = await this.db.query<TradeRow>('SELECT * FROM trades ORDER BY executed_at DESC, id DESC LIMIT ?', [
      limit,
    ])
    return rows.map(rowToTrade)
  }

  async findTrade(id: string): Promise<Trade | null> {
    const rows = await this.db.query<TradeRow>('SELECT * FROM trades WHERE id = ?', [id])
    return rows[0] ? rowToTrade(rows[0]) : null
  }

  // ---- 스냅샷 ----

  async saveSnapshot(s: SnapshotView): Promise<boolean> {
    const existed = await this.db.query('SELECT 1 FROM snapshots WHERE date = ?', [s.date])
    await this.db.transaction([
      { sql: 'INSERT OR REPLACE INTO snapshots (date, body) VALUES (?, ?)', params: [s.date, JSON.stringify(s)] },
    ])
    return existed.length > 0
  }

  async hasSnapshot(date: string): Promise<boolean> {
    const rows = await this.db.query('SELECT 1 FROM snapshots WHERE date = ?', [date])
    return rows.length > 0
  }

  async findSnapshots(from: string, to: string): Promise<SnapshotView[]> {
    const rows = await this.db.query<{ body: string }>(
      'SELECT body FROM snapshots WHERE date >= ? AND date <= ? ORDER BY date ASC',
      [from, to],
    )
    return rows.map((r) => JSON.parse(r.body) as SnapshotView)
  }

  // ---- 종목 META ----

  async findMeta(ticker: string): Promise<TickerMeta | null> {
    const rows = await this.db.query<{
      ticker: string
      exchange: string | null
      last_verified_at: string | null
      consecutive_quote_failures: number
      sector: string | null
    }>('SELECT * FROM ticker_meta WHERE ticker = ?', [ticker])
    const r = rows[0]
    if (!r) return null
    return {
      ticker: r.ticker,
      exchange: (r.exchange as Exchange | null) ?? null,
      lastVerifiedAt: r.last_verified_at ?? null,
      consecutiveQuoteFailures: Number(r.consecutive_quote_failures ?? 0),
      sector: r.sector ?? null,
    }
  }

  async saveMeta(meta: TickerMeta): Promise<void> {
    await this.db.transaction([metaUpsert(meta)])
  }

  async listMeta(): Promise<TickerMeta[]> {
    const rows = await this.db.query<{ ticker: string }>('SELECT ticker FROM ticker_meta ORDER BY ticker')
    const result: TickerMeta[] = []
    for (const r of rows) {
      const m = await this.findMeta(r.ticker)
      if (m) result.push(m)
    }
    return result
  }

  // ---- 시세 캐시 ----

  async findQuote(ticker: string, exchange: Exchange, slot: string, nowMs: number): Promise<Quote | null> {
    const rows = await this.db.query<{ body: string }>(
      'SELECT body FROM quote_cache WHERE ticker = ? AND exchange = ? AND slot = ? AND expires_at > ?',
      [ticker, exchange, slot, nowMs],
    )
    return rows[0] ? (JSON.parse(rows[0].body) as Quote) : null
  }

  async putQuote(quote: Quote, slot: string, expiresAtMs: number): Promise<void> {
    await this.db.transaction([
      {
        sql: 'INSERT OR REPLACE INTO quote_cache (ticker, exchange, slot, body, expires_at) VALUES (?, ?, ?, ?, ?)',
        params: [quote.ticker, quote.exchange, slot, JSON.stringify(quote), expiresAtMs],
      },
    ])
  }

  async purgeExpiredQuotes(nowMs: number): Promise<void> {
    await this.db.transaction([{ sql: 'DELETE FROM quote_cache WHERE expires_at <= ?', params: [nowMs] }])
  }

  // ---- key-value (KIS 키·토큰·환율 캐시) ----

  async getKv(key: string): Promise<string | null> {
    const rows = await this.db.query<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key])
    return rows[0]?.value ?? null
  }

  async setKv(key: string, value: string | null): Promise<void> {
    await this.db.transaction([
      value == null
        ? { sql: 'DELETE FROM kv WHERE key = ?', params: [key] }
        : { sql: 'INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', params: [key, value] },
    ])
  }

  // ---- 백업 / 복원 ----

  async exportUserData(): Promise<UserData> {
    const rows = await this.db.query<{ body: string }>('SELECT body FROM snapshots ORDER BY date ASC')
    return {
      state: await this.loadState(),
      trades: await this.listAllTrades(),
      snapshots: rows.map((r) => JSON.parse(r.body) as SnapshotView),
      tickerMeta: await this.listMeta(),
    }
  }

  /** 사용자 데이터 전체 교체 (단일 트랜잭션). 시세 캐시도 비운다. KIS 키·토큰(kv)은 유지. */
  async replaceUserData(data: UserData): Promise<void> {
    const stmts: SqlStatement[] = [
      { sql: 'DELETE FROM trades' },
      { sql: 'DELETE FROM snapshots' },
      { sql: 'DELETE FROM ticker_meta' },
      { sql: 'DELETE FROM quote_cache' },
      ...replaceDerived(data.state),
    ]
    for (const t of data.trades) stmts.push(insertTrade(t))
    for (const s of data.snapshots) {
      stmts.push({ sql: 'INSERT OR REPLACE INTO snapshots (date, body) VALUES (?, ?)', params: [s.date, JSON.stringify(s)] })
    }
    for (const m of data.tickerMeta) stmts.push(metaUpsert(m))
    await this.db.transaction(stmts)
  }
}

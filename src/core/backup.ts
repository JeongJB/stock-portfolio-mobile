import type { Exchange, SnapshotView, TradeType } from '../api/types'
import { fixed, money, parseDec, quantity, MONEY_SCALE, QTY_SCALE } from './decimal'
import type { UserData } from './db'
import { normalizeMemo, normalizeSector } from './service'
import { DomainError, type PositionState, type TickerMeta, type Trade } from './types'

// 백업 파일 형식. AWS 버전 웹앱의 "모바일 앱으로 내보내기" 도 같은 형식(plain)을 만든다.
export const BACKUP_FORMAT = 'stock-portfolio-backup'
export const ENCRYPTED_FORMAT = 'stock-portfolio-backup-encrypted'
export const BACKUP_VERSION = 1

const PBKDF2_ITERATIONS = 600_000

export interface BackupFile {
  format: typeof BACKUP_FORMAT
  version: number
  exportedAt: string
  /** 'mobile-app' | 'aws-migration' 등 출처 표시 (정보용) */
  source?: string
  data: {
    account: { cashUsd: string; cumulativeDeposit: string; cumulativeWithdraw: string }
    positions: PositionState[]
    trades: Trade[]
    snapshots: SnapshotView[]
    tickerMeta: Array<Partial<TickerMeta> & { ticker: string }>
  }
}

interface EncryptedBackupFile {
  format: typeof ENCRYPTED_FORMAT
  version: number
  exportedAt: string
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string }
  cipher: { name: 'AES-GCM'; iv: string }
  data: string
}

export function toBackupFile(data: UserData, nowMs: number): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date(nowMs).toISOString(),
    source: 'mobile-app',
    data: {
      account: data.state.account,
      positions: data.state.positions,
      trades: data.trades,
      snapshots: data.snapshots,
      tickerMeta: data.tickerMeta,
    },
  }
}

/** 백업 JSON 문자열 생성. password 가 있으면 AES-256-GCM(PBKDF2-SHA256 60만 회)으로 암호화. */
export async function serializeBackup(file: BackupFile, password?: string): Promise<string> {
  const plain = JSON.stringify(file)
  if (!password) return plain
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain))
  const envelope: EncryptedBackupFile = {
    format: ENCRYPTED_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: file.exportedAt,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(new Uint8Array(cipher)),
  }
  return JSON.stringify(envelope)
}

export function isEncryptedBackup(text: string): boolean {
  try {
    return (JSON.parse(text) as { format?: string }).format === ENCRYPTED_FORMAT
  } catch {
    return false
  }
}

/** 백업 파일 텍스트를 검증·정규화해 UserData 로. 형식 오류면 DomainError. */
export async function parseBackup(text: string, password?: string): Promise<{ data: UserData; exportedAt: string; source?: string }> {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new DomainError('백업 파일이 올바른 JSON 이 아닙니다')
  }
  let obj = raw as Record<string, unknown>
  if (obj.format === ENCRYPTED_FORMAT) {
    if (!password) throw new DomainError('암호화된 백업입니다. 비밀번호를 입력해 주세요.')
    const env = obj as unknown as EncryptedBackupFile
    try {
      const key = await deriveKey(password, fromBase64(env.kdf.salt), env.kdf.iterations)
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(env.cipher.iv) },
        key,
        fromBase64(env.data),
      )
      obj = JSON.parse(new TextDecoder().decode(plainBuf)) as Record<string, unknown>
    } catch {
      throw new DomainError('백업을 복호화하지 못했습니다. 비밀번호를 확인해 주세요.')
    }
  }
  if (obj.format !== BACKUP_FORMAT) throw new DomainError('이 앱의 백업 파일 형식이 아닙니다')
  if (typeof obj.version !== 'number' || obj.version > BACKUP_VERSION) {
    throw new DomainError(`지원하지 않는 백업 버전입니다: ${String(obj.version)}`)
  }
  const file = obj as unknown as BackupFile
  const d = file.data
  if (!d || typeof d !== 'object') throw new DomainError('백업에 data 가 없습니다')

  const account = {
    cashUsd: moneyField(d.account?.cashUsd, 'account.cashUsd'),
    cumulativeDeposit: moneyField(d.account?.cumulativeDeposit, 'account.cumulativeDeposit'),
    cumulativeWithdraw: moneyField(d.account?.cumulativeWithdraw, 'account.cumulativeWithdraw'),
  }
  const positions: PositionState[] = arr(d.positions, 'positions').map((p, i) => ({
    ticker: tickerField((p as PositionState).ticker, `positions[${i}].ticker`),
    qty: fixed(quantity(numField((p as PositionState).qty, `positions[${i}].qty`)), QTY_SCALE),
    avgCost: moneyField((p as PositionState).avgCost, `positions[${i}].avgCost`),
    realizedPnl: moneyField((p as PositionState).realizedPnl ?? '0', `positions[${i}].realizedPnl`),
  }))
  const trades: Trade[] = arr(d.trades, 'trades').map((t, i) => normalizeTrade(t as Trade, i))
  const ids = new Set<string>()
  for (const t of trades) {
    if (ids.has(t.id)) throw new DomainError(`거래 id 가 중복됩니다: ${t.id}`)
    ids.add(t.id)
  }
  const snapshots = arr(d.snapshots, 'snapshots').map((s, i) => {
    const snap = s as SnapshotView
    if (typeof snap.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(snap.date)) {
      throw new DomainError(`snapshots[${i}].date 형식 오류`)
    }
    return snap
  })
  const tickerMeta: TickerMeta[] = arr(d.tickerMeta ?? [], 'tickerMeta').map((m, i) => {
    const meta = m as Partial<TickerMeta>
    const exchange = meta.exchange && ['NAS', 'NYS', 'AMS'].includes(meta.exchange) ? (meta.exchange as Exchange) : null
    return {
      ticker: tickerField(meta.ticker, `tickerMeta[${i}].ticker`),
      exchange,
      lastVerifiedAt: exchange ? meta.lastVerifiedAt ?? null : null,
      consecutiveQuoteFailures: 0,
      sector: normalizeSector(meta.sector ?? null),
    }
  })

  return {
    data: { state: { account, positions }, trades, snapshots, tickerMeta },
    exportedAt: String(file.exportedAt ?? ''),
    source: file.source,
  }
}

const TRADE_TYPES: TradeType[] = ['DEPOSIT', 'WITHDRAW', 'BUY', 'SELL', 'DIVIDEND']

function normalizeTrade(t: Trade, i: number): Trade {
  const where = `trades[${i}]`
  if (typeof t.id !== 'string' || t.id === '') throw new DomainError(`${where}.id 누락`)
  if (!TRADE_TYPES.includes(t.type)) throw new DomainError(`${where}.type 오류: ${String(t.type)}`)
  const ms = Date.parse(t.executedAt)
  if (Number.isNaN(ms)) throw new DomainError(`${where}.executedAt 오류`)
  const opt = (v: unknown, f: (x: string) => string) => (v == null || v === '' ? null : f(String(v)))
  return {
    id: t.id,
    type: t.type,
    executedAt: new Date(ms).toISOString(),
    ticker: t.ticker ? tickerField(t.ticker, `${where}.ticker`) : null,
    qty: opt(t.qty, (v) => fixed(quantity(numField(v, `${where}.qty`)), QTY_SCALE)),
    price: opt(t.price, (v) => moneyField(v, `${where}.price`)),
    fee: opt(t.fee, (v) => moneyField(v, `${where}.fee`)),
    cashAmount: opt(t.cashAmount, (v) => moneyField(v, `${where}.cashAmount`)),
    memo: normalizeMemo(t.memo ?? null),
  }
}

function arr(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) throw new DomainError(`백업의 ${field} 가 배열이 아닙니다`)
  return v
}

function numField(v: unknown, field: string): string {
  const d = parseDec(v == null ? null : String(v))
  if (!d) throw new DomainError(`${field} 값이 숫자가 아닙니다`)
  return d.toString()
}

function moneyField(v: unknown, field: string): string {
  return fixed(money(numField(v, field)), MONEY_SCALE)
}

function tickerField(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new DomainError(`${field} 누락`)
  return v.trim().toUpperCase()
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

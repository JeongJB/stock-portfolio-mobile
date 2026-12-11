import type { Exchange } from '../../api/types'
import { D, fixed, parseDec, type Dec } from '../decimal'
import type { Repository } from '../db'
import { kstParts } from '../time'
import type { Quote } from '../types'
import type { HttpClient } from './http'

// 백엔드 KisMarketDataAdapter + KisAccessTokenManager + KisHttpClient 이식.
// 서버가 없으므로 appkey/appsecret·access token·환율 캐시 모두 폰의 암호화 DB(kv 테이블)에 둔다.

export const KIS_BASE_URL = 'https://openapi.koreainvestment.com:9443'
export const FX_FALLBACK_URL = 'https://api.frankfurter.dev'
const PRICE_DETAIL_PATH = '/uapi/overseas-price/v1/quotations/price-detail'
const PRICE_DETAIL_TR_ID = 'HHDFS76200200'
const FX_PROBE_SYMBOL = 'AAPL'
const FX_PROBE_EXCHANGE: Exchange = 'NAS'

const TOKEN_REFRESH_MARGIN_MS = 60_000
const FX_TTL_MS = 6 * 60 * 60 * 1000

export const KV_KIS_APP_KEY = 'kis.appKey'
export const KV_KIS_APP_SECRET = 'kis.appSecret'
const KV_KIS_TOKEN = 'kis.accessToken'
const KV_FX = 'fx.usdKrw'

export interface MarketData {
  getQuote(ticker: string, exchange: Exchange, dstActive: boolean, forceRefresh: boolean): Promise<Quote>
  getUsdKrwRate(): Promise<string>
}

export class KisNotConfiguredError extends Error {
  constructor() {
    super('KIS API 키가 설정되지 않았습니다. 설정 화면에서 appkey / appsecret 을 입력해 주세요.')
    this.name = 'KisNotConfiguredError'
  }
}

interface StoredToken {
  accessToken: string
  expiresAt: number
}

interface StoredRate {
  rate: string
  expiresAt: number
}

type Json = Record<string, unknown>

export class KisMarketData implements MarketData {
  private readonly repo: Repository
  private readonly http: HttpClient
  private readonly now: () => number
  private tokenCache: StoredToken | null = null
  private tokenInflight: Promise<string> | null = null
  private fxCache: StoredRate | null = null

  constructor(repo: Repository, http: HttpClient, now: () => number = Date.now) {
    this.repo = repo
    this.http = http
    this.now = now
  }

  /** 키 변경 시 메모리 캐시 무효화. */
  resetCaches(): void {
    this.tokenCache = null
    this.fxCache = null
  }

  async getQuote(ticker: string, exchange: Exchange, dstActive: boolean): Promise<Quote> {
    if (isDaySessionNow(this.now(), dstActive)) {
      const dayCode = dayExcd(exchange)
      try {
        return await this.queryQuote(ticker, exchange, dayCode)
      } catch (e) {
        if (e instanceof KisNotConfiguredError) throw e
        // 주간장 코드 미적중 → 정규장 코드로 1회 fallback
        return this.queryQuote(ticker, exchange, exchange)
      }
    }
    return this.queryQuote(ticker, exchange, exchange)
  }

  private async queryQuote(ticker: string, exchange: Exchange, excd: string): Promise<Quote> {
    const output = await this.priceDetail(ticker, excd)
    const price = readDecimal(output, 'last')
    if (!price) {
      throw new Error(`KIS 시세 응답에서 가격을 찾을 수 없습니다 (${ticker} / ${excd})`)
    }
    const week = readWeekRange(output)
    return {
      ticker,
      exchange,
      price: price.toString(),
      asOf: new Date(this.now()).toISOString(),
      dailyChangePct: readDailyChangePct(output, price),
      weekHigh52: week[0],
      weekLow52: week[1],
    }
  }

  async getUsdKrwRate(): Promise<string> {
    const now = this.now()
    if (this.fxCache && this.fxCache.expiresAt > now) return this.fxCache.rate

    const storedRaw = await this.repo.getKv(KV_FX)
    const stored = storedRaw ? (JSON.parse(storedRaw) as StoredRate) : null
    if (stored && stored.expiresAt > now) {
      this.fxCache = stored
      return stored.rate
    }

    let rate = await this.fetchRateFromKis()
    if (rate == null) {
      try {
        rate = await this.fetchRateFromFallback()
      } catch (e) {
        // 오프라인 등으로 두 소스 모두 실패하면 만료된 마지막 환율이라도 사용 (화면 전체가 깨지지 않도록).
        if (stored) return stored.rate
        throw e
      }
    }
    const entry: StoredRate = { rate, expiresAt: now + FX_TTL_MS }
    this.fxCache = entry
    await this.repo.setKv(KV_FX, JSON.stringify(entry)).catch(() => undefined)
    return rate
  }

  private async fetchRateFromKis(): Promise<string | null> {
    try {
      const output = await this.priceDetail(FX_PROBE_SYMBOL, FX_PROBE_EXCHANGE)
      const rate = readDecimal(output, 't_rate')
      if (!rate || rate.lessThan(100) || rate.greaterThan(5000)) return null
      return rate.toString()
    } catch (e) {
      if (e instanceof KisNotConfiguredError) return null
      return null
    }
  }

  private async fetchRateFromFallback(): Promise<string> {
    const res = await this.http({
      method: 'GET',
      url: `${FX_FALLBACK_URL}/v2/rates`,
      params: { base: 'USD', quotes: 'KRW' },
    })
    const body = res.data
    if (res.status >= 400 || !Array.isArray(body) || body.length === 0 || (body[0] as Json).rate == null) {
      throw new Error('환율을 가져오지 못했습니다 (KIS·frankfurter 모두 실패)')
    }
    return new D(String((body[0] as Json).rate)).toString()
  }

  private async priceDetail(symbol: string, excd: string): Promise<Json> {
    const creds = await this.credentials()
    const token = await this.accessToken(creds)
    const res = await this.http({
      method: 'GET',
      url: KIS_BASE_URL + PRICE_DETAIL_PATH,
      params: { AUTH: '', EXCD: excd, SYMB: symbol },
      headers: {
        authorization: `Bearer ${token}`,
        appkey: creds.appKey,
        appsecret: creds.appSecret,
        tr_id: PRICE_DETAIL_TR_ID,
        custtype: 'P',
        'content-type': 'application/json; charset=utf-8',
      },
    })
    const body = (res.data ?? {}) as Json
    if (res.status >= 400) {
      throw new Error(`KIS 시세 조회 실패 (HTTP ${res.status}${kisMessage(body)})`)
    }
    const output = body.output
    if (!output || typeof output !== 'object') {
      throw new Error(`KIS 응답에 output 이 없습니다${kisMessage(body)}`)
    }
    return output as Json
  }

  private async credentials(): Promise<{ appKey: string; appSecret: string }> {
    const [appKey, appSecret] = await Promise.all([this.repo.getKv(KV_KIS_APP_KEY), this.repo.getKv(KV_KIS_APP_SECRET)])
    if (!appKey || !appSecret) throw new KisNotConfiguredError()
    return { appKey, appSecret }
  }

  private async accessToken(creds: { appKey: string; appSecret: string }): Promise<string> {
    const now = this.now()
    if (this.tokenCache && this.tokenCache.expiresAt > now + TOKEN_REFRESH_MARGIN_MS) return this.tokenCache.accessToken
    // 병렬 시세 조회가 동시에 토큰 발급을 시도하지 않도록 단일 비행.
    // (KIS 는 토큰 발급을 1분에 1회로 제한한다 — EGW00133)
    if (!this.tokenInflight) {
      this.tokenInflight = this.loadOrIssueToken(creds).finally(() => {
        this.tokenInflight = null
      })
    }
    return this.tokenInflight
  }

  private async loadOrIssueToken(creds: { appKey: string; appSecret: string }): Promise<string> {
    const now = this.now()
    const raw = await this.repo.getKv(KV_KIS_TOKEN)
    if (raw) {
      const stored = JSON.parse(raw) as StoredToken
      if (stored.expiresAt > now + TOKEN_REFRESH_MARGIN_MS) {
        this.tokenCache = stored
        return stored.accessToken
      }
    }
    const res = await this.http({
      method: 'POST',
      url: `${KIS_BASE_URL}/oauth2/tokenP`,
      headers: { 'content-type': 'application/json' },
      body: { grant_type: 'client_credentials', appkey: creds.appKey, appsecret: creds.appSecret },
    })
    const body = (res.data ?? {}) as Json
    if (res.status >= 400 || typeof body.access_token !== 'string') {
      const code = typeof body.error_code === 'string' ? ` ${body.error_code}` : ''
      const desc = typeof body.error_description === 'string' ? `: ${body.error_description}` : ''
      throw new Error(`KIS 토큰 발급 실패 (HTTP ${res.status}${code}${desc})`)
    }
    const expiresIn = Number(body.expires_in ?? 86400) || 86400
    const token: StoredToken = { accessToken: body.access_token, expiresAt: this.now() + expiresIn * 1000 }
    this.tokenCache = token
    await this.repo.setKv(KV_KIS_TOKEN, JSON.stringify(token)).catch(() => undefined)
    return token.accessToken
  }
}

/** 저장된 토큰·환율 캐시 삭제 (키를 바꿀 때). */
export async function clearKisCaches(repo: Repository): Promise<void> {
  await repo.setKv(KV_KIS_TOKEN, null)
  await repo.setKv(KV_FX, null)
}

function kisMessage(body: Json): string {
  const code = typeof body.msg_cd === 'string' ? body.msg_cd : ''
  const msg = typeof body.msg1 === 'string' ? body.msg1.trim() : ''
  return code || msg ? `: ${[code, msg].filter(Boolean).join(' ')}` : ''
}

/**
 * 한국 주간장(미국 주식 주간거래) 시간이면 BAQ/BAY/BAA 코드로 조회해야 시세가 잡힌다.
 * DST 적용: KST 09:00~17:00, 미적용: 10:00~18:00. 토/일은 항상 정규장 코드.
 */
export function isDaySessionNow(nowMs: number, dstActive: boolean): boolean {
  const p = kstParts(nowMs)
  if (p.dayOfWeek === 0 || p.dayOfWeek === 6) return false
  const minutes = p.hour * 60 + p.minute
  const start = (dstActive ? 9 : 10) * 60
  const end = (dstActive ? 17 : 18) * 60
  return minutes >= start && minutes < end
}

function dayExcd(exchange: Exchange): string {
  switch (exchange) {
    case 'NAS':
      return 'BAQ'
    case 'NYS':
      return 'BAY'
    case 'AMS':
      return 'BAA'
  }
}

function readString(output: Json, key: string): string | null {
  const raw = output[key]
  if (raw == null) return null
  const s = String(raw).trim()
  return s === '' ? null : s
}

function readDecimal(output: Json, key: string): Dec | null {
  return parseDec(readString(output, key))
}

/**
 * 등락률(%) 추출 우선순위: rate+sign → rate 단독 → (last-base)/base*100 → null.
 * sign: 1,2 상승(+) / 3 보합(0) / 4,5 하락(-).
 */
function readDailyChangePct(output: Json, last: Dec): string | null {
  const rate = readDecimal(output, 'rate')
  const sign = readString(output, 'sign')
  if (rate && sign) {
    const abs = rate.abs()
    switch (sign) {
      case '1':
      case '2':
        return fixed(abs, 2)
      case '3':
        return '0.00'
      case '4':
      case '5':
        return fixed(abs.negated(), 2)
      default:
        return fixed(rate, 2)
    }
  }
  if (rate) return fixed(rate, 2)
  const base = readDecimal(output, 'base')
  if (base && base.isPositive() && !base.isZero()) {
    return fixed(last.minus(base).dividedBy(base).times(100), 2)
  }
  return null
}

/** 52주 고저는 한 쌍으로만 의미가 있다. 하나라도 없으면 둘 다 null. [high, low] */
function readWeekRange(output: Json): [string | null, string | null] {
  const high = readDecimal(output, 'h52p')
  const low = readDecimal(output, 'l52p')
  if (!high || !low) return [null, null]
  return [high.toString(), low.toString()]
}

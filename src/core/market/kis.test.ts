import { describe, expect, it } from 'vitest'
import { memoryRepository } from '../testing'
import type { HttpRequest, HttpResponse } from './http'
import { KisMarketData, KisNotConfiguredError, KV_KIS_APP_KEY, KV_KIS_APP_SECRET, isDaySessionNow } from './kis'

// 2026-12-11 (금) KST 12:00 = 03:00Z → DST 미적용 주간장(10~18) 안
const DAY_SESSION = Date.UTC(2026, 11, 11, 3, 0, 0)
// 2026-12-11 KST 23:00 → 정규장 코드
const NIGHT = Date.UTC(2026, 11, 11, 14, 0, 0)

async function setup(handler: (req: HttpRequest) => HttpResponse, now: number) {
  const repo = await memoryRepository()
  await repo.setKv(KV_KIS_APP_KEY, 'key')
  await repo.setKv(KV_KIS_APP_SECRET, 'secret')
  const requests: HttpRequest[] = []
  const http = async (req: HttpRequest) => {
    requests.push(req)
    return handler(req)
  }
  return { repo, requests, kis: new KisMarketData(repo, http, () => now) }
}

const tokenResponse: HttpResponse = { status: 200, data: { access_token: 'tok', expires_in: 86400 } }

describe('KisMarketData', () => {
  it('주간장 시간대 판정 (DST 토글, 주말 제외)', () => {
    expect(isDaySessionNow(DAY_SESSION, false)).toBe(true)
    expect(isDaySessionNow(Date.UTC(2026, 11, 11, 8, 30), false)).toBe(true) // 17:30 KST
    expect(isDaySessionNow(Date.UTC(2026, 11, 11, 8, 30), true)).toBe(false)
    expect(isDaySessionNow(Date.UTC(2026, 11, 12, 3, 0), false)).toBe(false) // 토요일
  })

  it('주간장엔 BAQ 로 조회하고 비면 NAS 로 fallback, 토큰은 1회만 발급·DB 보관', async () => {
    const { kis, requests, repo } = await setup((req) => {
      if (req.url.endsWith('/oauth2/tokenP')) return tokenResponse
      if (req.params?.EXCD === 'BAQ') return { status: 200, data: { rt_cd: '0', output: { last: '' } } }
      return {
        status: 200,
        data: { rt_cd: '0', output: { last: '190.5', rate: '1.234', sign: '5', h52p: '200', l52p: '150' } },
      }
    }, DAY_SESSION)
    const q = await kis.getQuote('AAPL', 'NAS', false)
    expect(q.price).toBe('190.5')
    expect(q.dailyChangePct).toBe('-1.23')
    expect([q.weekHigh52, q.weekLow52]).toEqual(['200', '150'])
    expect(requests.map((r) => r.params?.EXCD ?? 'token')).toEqual(['token', 'BAQ', 'NAS'])
    expect(requests[1].headers).toMatchObject({ authorization: 'Bearer tok', appkey: 'key', tr_id: 'HHDFS76200200', custtype: 'P' })
    expect(await repo.getKv('kis.accessToken')).toContain('tok')
  })

  it('병렬 조회에서도 토큰 발급은 한 번', async () => {
    const { kis, requests } = await setup((req) => {
      if (req.url.endsWith('/oauth2/tokenP')) return tokenResponse
      return { status: 200, data: { output: { last: '1' } } }
    }, NIGHT)
    await Promise.all([kis.getQuote('A', 'NAS', false), kis.getQuote('B', 'NYS', false), kis.getQuote('C', 'AMS', false)])
    expect(requests.filter((r) => r.url.endsWith('/oauth2/tokenP'))).toHaveLength(1)
    expect(requests.filter((r) => r.params?.EXCD).map((r) => r.params!.EXCD).sort()).toEqual(['AMS', 'NAS', 'NYS'])
  })

  it('환율: KIS t_rate 우선, 범위 밖이면 frankfurter 폴백, 결과는 DB 캐시', async () => {
    let tRate = '1385.5'
    const { kis, requests } = await setup((req) => {
      if (req.url.endsWith('/oauth2/tokenP')) return tokenResponse
      if (req.url.includes('frankfurter')) return { status: 200, data: [{ date: '2026-12-10', base: 'USD', quote: 'KRW', rate: 1390.12 }] }
      return { status: 200, data: { output: { last: '1', t_rate: tRate } } }
    }, NIGHT)
    expect(await kis.getUsdKrwRate()).toBe('1385.5')
    kis.resetCaches()
    expect(await kis.getUsdKrwRate()).toBe('1385.5') // DB 캐시 hit (6h)
    expect(requests.filter((r) => r.params?.SYMB === 'AAPL')).toHaveLength(1)

    tRate = '0'
    const fresh = await setup((req) => {
      if (req.url.endsWith('/oauth2/tokenP')) return tokenResponse
      if (req.url.includes('frankfurter')) return { status: 200, data: [{ rate: 1390.12 }] }
      return { status: 200, data: { output: { last: '1', t_rate: tRate } } }
    }, NIGHT)
    expect(await fresh.kis.getUsdKrwRate()).toBe('1390.12')
  })

  it('두 환율 소스가 모두 실패하면 만료된 마지막 환율 사용', async () => {
    const repo = await memoryRepository()
    await repo.setKv('fx.usdKrw', JSON.stringify({ rate: '1333', expiresAt: NIGHT - 1 }))
    const kis = new KisMarketData(repo, async () => ({ status: 503, data: {} }), () => NIGHT)
    expect(await kis.getUsdKrwRate()).toBe('1333')
  })

  it('키가 없으면 KisNotConfiguredError, 환율은 폴백으로 계속 동작', async () => {
    const repo = await memoryRepository()
    const kis = new KisMarketData(repo, async (req) =>
      req.url.includes('frankfurter') ? { status: 200, data: [{ rate: 1400 }] } : { status: 500, data: {} },
    () => NIGHT)
    await expect(kis.getQuote('AAPL', 'NAS', false)).rejects.toBeInstanceOf(KisNotConfiguredError)
    expect(await kis.getUsdKrwRate()).toBe('1400')
  })

  it('토큰 발급 실패 메시지에 KIS 오류 코드 포함', async () => {
    const { kis } = await setup(() => ({ status: 403, data: { error_code: 'EGW00133', error_description: '1분당 1회' } }), NIGHT)
    await expect(kis.getQuote('AAPL', 'NAS', false)).rejects.toThrow('EGW00133')
  })
})

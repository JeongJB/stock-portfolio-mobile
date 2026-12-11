import { Capacitor } from '@capacitor/core'
import { Repository, type SqlDb } from './db'
import { defaultHttpClient } from './market/http'
import { KisMarketData, KV_KIS_APP_KEY, KV_KIS_APP_SECRET, clearKisCaches } from './market/kis'
import { PortfolioService } from './service'

export interface Runtime {
  repo: Repository
  market: KisMarketData
  service: PortfolioService
}

let runtimePromise: Promise<Runtime> | null = null

async function openDb(): Promise<SqlDb> {
  if (Capacitor.isNativePlatform()) {
    const { openNativeDb } = await import('./nativeDb')
    return openNativeDb()
  }
  const { openWebDevDb } = await import('./sqljsDb')
  return openWebDevDb()
}

/** 앱 전체에서 공유하는 DB·시세·서비스 싱글턴 (최초 호출 시 1회 초기화). */
export function getRuntime(): Promise<Runtime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const repo = new Repository(await openDb())
      await repo.migrate()
      const market = new KisMarketData(repo, defaultHttpClient)
      const service = new PortfolioService({ repo, market })
      return { repo, market, service }
    })().catch((e) => {
      runtimePromise = null
      throw e
    })
  }
  return runtimePromise
}

// ---- KIS 키 관리 (설정 화면) ----

export interface KisKeyStatus {
  configured: boolean
  /** 화면 표시용: appkey 앞 4자리 + 마스킹 */
  appKeyHint: string | null
}

export async function getKisKeyStatus(): Promise<KisKeyStatus> {
  const { repo } = await getRuntime()
  const [appKey, appSecret] = await Promise.all([repo.getKv(KV_KIS_APP_KEY), repo.getKv(KV_KIS_APP_SECRET)])
  return {
    configured: Boolean(appKey && appSecret),
    appKeyHint: appKey ? `${appKey.slice(0, 4)}${'•'.repeat(8)}` : null,
  }
}

export async function saveKisKeys(appKey: string, appSecret: string): Promise<void> {
  const { repo, market } = await getRuntime()
  await repo.setKv(KV_KIS_APP_KEY, appKey.trim())
  await repo.setKv(KV_KIS_APP_SECRET, appSecret.trim())
  await clearKisCaches(repo)
  market.resetCaches()
}

export async function deleteKisKeys(): Promise<void> {
  const { repo, market } = await getRuntime()
  await repo.setKv(KV_KIS_APP_KEY, null)
  await repo.setKv(KV_KIS_APP_SECRET, null)
  await clearKisCaches(repo)
  market.resetCaches()
}

/** 연결 테스트: AAPL 시세 1건 조회. 성공 시 가격 문자열. */
export async function testKisConnection(dstActive: boolean): Promise<string> {
  const { market } = await getRuntime()
  const quote = await market.getQuote('AAPL', 'NAS', dstActive)
  return quote.price
}

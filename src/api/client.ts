import { getRuntime } from '../core/runtime'
import type {
  PortfolioView,
  RecordTradeRequest,
  RecordTradeResponse,
  SnapshotListResponse,
  SnapshotView,
  TradeView,
} from './types'

// 서버 API 대신 폰 로컬 DB + 서비스 계층을 호출한다. 함수 시그니처는 AWS 버전과 동일하게 유지해
// 화면 컴포넌트(react-query)는 그대로 재사용한다.

export async function getPortfolio(dstActive = false, forceRefresh = false): Promise<PortfolioView> {
  const { service } = await getRuntime()
  return service.view(dstActive, forceRefresh)
}

export async function recordTrade(req: RecordTradeRequest): Promise<RecordTradeResponse> {
  const { service } = await getRuntime()
  return service.recordTrade(req)
}

export async function takeSnapshot(dstActive = false): Promise<SnapshotView> {
  const { service } = await getRuntime()
  return service.takeSnapshot(dstActive)
}

export async function listTrades(limit = 200): Promise<TradeView[]> {
  const { service } = await getRuntime()
  return service.recentTrades(limit)
}

export async function deleteTrade(id: string): Promise<void> {
  const { service } = await getRuntime()
  await service.deleteTrade(id)
}

export async function listSnapshots(from?: string, to?: string): Promise<SnapshotListResponse> {
  const { service } = await getRuntime()
  return service.listSnapshots(from, to)
}

export interface UpdateSectorResponse {
  ticker: string
  sector: string | null
}

export async function updateSector(ticker: string, sector: string | null): Promise<UpdateSectorResponse> {
  const { service } = await getRuntime()
  return service.updateSector(ticker, sector)
}

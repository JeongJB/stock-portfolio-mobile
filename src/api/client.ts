import { getRuntime } from '../core/runtime'
import type { UserData } from '../core/db'
import type {
  BackupStatus,
  PortfolioView,
  RecordTradeRequest,
  RecordTradeResponse,
  SnapshotListResponse,
  SnapshotView,
  TradeSearchFilter,
  TradeSearchResponse,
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

export async function searchTrades(filter: TradeSearchFilter, limit: number): Promise<TradeSearchResponse> {
  const { service } = await getRuntime()
  return service.searchTrades(filter, limit)
}

export async function updateTrade(id: string, req: RecordTradeRequest): Promise<RecordTradeResponse> {
  const { service } = await getRuntime()
  return service.updateTrade(id, req)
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

// ---- 스냅샷 자동 기록 ----

/** 오늘(KST) 스냅샷이 없고 조건이 맞으면 박제. 저장했으면 스냅샷, 아니면 null. */
export async function autoSnapshotIfDue(dstActive = false): Promise<SnapshotView | null> {
  const { service } = await getRuntime()
  return service.autoSnapshotIfDue(dstActive)
}

export async function getAutoSnapshotEnabled(): Promise<boolean> {
  const { service } = await getRuntime()
  return service.isAutoSnapshotEnabled()
}

export async function setAutoSnapshotEnabled(enabled: boolean): Promise<void> {
  const { service } = await getRuntime()
  await service.setAutoSnapshotEnabled(enabled)
}

// ---- 백업 알림 ----

export async function getBackupStatus(): Promise<BackupStatus> {
  const { service } = await getRuntime()
  return service.backupStatus()
}

export async function markBackupDone(): Promise<void> {
  const { service } = await getRuntime()
  await service.markBackupDone()
}

export async function snoozeBackupReminder(): Promise<void> {
  const { service } = await getRuntime()
  await service.snoozeBackupReminder()
}

export async function restoreUserData(data: UserData): Promise<void> {
  const { service } = await getRuntime()
  await service.restoreUserData(data)
}

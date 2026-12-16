import { useCallback, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getBackupStatus, getPortfolio, snoozeBackupReminder } from '../api/client'
import { SummaryCards } from '../components/dashboard/SummaryCards'
import { AllocationPanel } from '../components/dashboard/AllocationPanel'
import { PositionsTable } from '../components/dashboard/PositionsTable'
import { AmountMaskToggle, IconButton } from '../components/dashboard/AmountMaskToggle'
import { PositionDetailSheet } from '../components/dashboard/PositionDetailSheet'
import { useAmountMask } from '../components/dashboard/useAmountMask'
import { RebalanceModal } from '../components/dashboard/RebalanceModal'
import { saveElementAsPng } from '../app/exportImage'
import { formatKstFileStamp } from '../app/format'
import { useDst } from '../app/dstContext'
import { Link } from 'react-router-dom'
import { getKisKeyStatus } from '../core/runtime'
import { useToast } from '../app/toastContext'
import { usePullRefreshHandler } from '../app/pullRefreshContext'

export function Dashboard() {
  const { dstActive } = useDst()
  const query = useQuery({
    queryKey: ['portfolio', dstActive],
    queryFn: () => getPortfolio(dstActive),
  })

  const captureRef = useRef<HTMLDivElement>(null)
  const [exporting, setExporting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const { showToast } = useToast()
  const { masked, toggle: toggleMask } = useAmountMask()
  const [rebalanceTicker, setRebalanceTicker] = useState<string | null>(null)
  const [detailTicker, setDetailTicker] = useState<string | null>(null)
  const closeDetail = useCallback(() => setDetailTicker(null), [])
  const queryClient = useQueryClient()

  const handleExport = async () => {
    if (!captureRef.current || exporting) return
    setExporting(true)
    try {
      // 같은 날 여러 번 저장해도 덮어쓰지 않도록 KST 시각까지 넣는다.
      // (Android 11+ 에선 앱 재설치 전 만든 같은 이름 파일을 덮어쓸 권한이 없어 저장이 실패할 수 있다)
      const filename = `portfolio-${formatKstFileStamp()}.png`
      const where = await saveElementAsPng(captureRef.current, filename)
      showToast(`이미지 저장 완료: ${where}`, 'success')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      showToast(`이미지 저장 실패: ${message}`, 'error')
    } finally {
      setExporting(false)
    }
  }

  // 시세 새로고침: 캐시 read 를 건너뛰고 KIS 직접 조회 후 react-query 캐시를 새 값으로 교체.
  // 1회성 액션이라 useMutation 없이 단순 fetch + setQueryData 로 충분 (refetch 추가 호출 없음).
  const refreshingRef = useRef(false)
  const handleRefresh = useCallback(async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    try {
      const fresh = await getPortfolio(dstActive, true)
      queryClient.setQueryData(['portfolio', dstActive], fresh)
      showToast('시세를 새로고침했습니다', 'success')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      showToast(`시세 새로고침 실패: ${message}`, 'error')
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
    }
  }, [dstActive, queryClient, showToast])
  // 화면을 아래로 당겨 새로고침: 대시보드에서는 시세 재조회 버튼과 같은 동작 (캐시 무시).
  usePullRefreshHandler(handleRefresh)

  const positions = query.data?.positions
  const sectorSuggestions = useMemo(
    () => [...new Set((positions ?? []).map((p) => p.sector).filter((s): s is string => !!s))].sort(),
    [positions],
  )

  if (query.isPending) {
    return <DashboardSkeleton />
  }

  if (query.isError) {
    return (
      <section className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
        <p className="mb-2">
          포트폴리오를 불러오지 못했습니다: {(query.error as Error).message}
        </p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="rounded border border-rose-300 px-3 py-1 text-xs hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-900/40"
        >
          재시도
        </button>
      </section>
    )
  }

  const data = query.data
  // 상세 시트는 ticker 만 기억하고 최신 데이터에서 찾는다 (분류 저장·새로고침 후에도 최신 값)
  const detailPosition = detailTicker ? data.positions.find((p) => p.ticker === detailTicker) : undefined

  return (
    <div className="space-y-4">
    <KisSetupBanner />
    <BackupReminderBanner />
    <div ref={captureRef} className="space-y-4">
      <SummaryCards
        data={data}
        masked={masked}
        actions={
          <>
            <AmountMaskToggle masked={masked} onToggle={toggleMask} />
            <IconButton label={refreshing ? '시세 재조회 중' : '시세 재조회'} onClick={() => void handleRefresh()} disabled={refreshing} spinning={refreshing}>
              <path d="M21 12a9 9 0 0 1-15.5 6.2L3 15.7M3 12a9 9 0 0 1 15.5-6.2L21 8.3M21 3v5.3h-5.3M3 21v-5.3h5.3" />
            </IconButton>
            <IconButton label={exporting ? '이미지 저장 중' : '이미지 저장'} onClick={() => void handleExport()} disabled={exporting}>
              <path d="M12 4v11m0 0-4-4m4 4 4-4M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2" />
            </IconButton>
          </>
        }
      />
      <AllocationPanel data={data} />
      <PositionsTable positions={data.positions} masked={masked} onSelect={setDetailTicker} />
      <RebalanceModal
        open={rebalanceTicker != null}
        portfolio={data}
        initialTicker={rebalanceTicker}
        onClose={() => setRebalanceTicker(null)}
      />
      {detailPosition && (
        <PositionDetailSheet
          position={detailPosition}
          sectorSuggestions={sectorSuggestions}
          masked={masked}
          onClose={closeDetail}
          onRebalance={setRebalanceTicker}
        />
      )}
    </div>
    </div>
  )
}

// KIS 키가 없으면 시세 없이 현금·원금만 보이므로 설정으로 안내한다.
function KisSetupBanner() {
  const { data } = useQuery({ queryKey: ['kis-status'], queryFn: getKisKeyStatus })
  if (!data || data.configured) return null
  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
      시세를 불러오려면 한국투자증권 OpenAPI 키가 필요합니다.{' '}
      <Link to="/settings" className="font-medium underline">
        설정에서 입력하기
      </Link>
    </section>
  )
}

// 데이터는 휴대폰에만 있으므로 오래 백업하지 않았으면 알린다 (조건은 service.backupStatus).
function BackupReminderBanner() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: ['backup-status'],
    queryFn: getBackupStatus,
    staleTime: 0,
  })
  const snooze = useMutation({
    mutationFn: snoozeBackupReminder,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['backup-status'] }),
  })
  if (!data?.reminderDue) return null
  return (
    <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-100">
      <p>
        {data.daysSinceLastBackup == null
          ? '아직 백업한 적이 없습니다. 데이터는 이 휴대폰에만 있으니 백업 파일을 만들어 두세요.'
          : `마지막 백업 후 ${data.daysSinceLastBackup}일이 지났고 그 사이 데이터가 바뀌었습니다.`}
      </p>
      <div className="flex gap-2">
        <Link
          to="/settings"
          className="inline-flex min-h-[40px] items-center rounded-md bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-800"
        >
          지금 백업
        </Link>
        <button
          type="button"
          onClick={() => snooze.mutate()}
          disabled={snooze.isPending}
          className="min-h-[40px] rounded-md border border-sky-300 px-3 py-1.5 text-xs hover:bg-sky-100 disabled:opacity-60 dark:border-sky-800 dark:hover:bg-sky-900/40"
        >
          3일 뒤 다시 알림
        </button>
      </div>
    </section>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <div className="h-32 animate-pulse rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="h-16 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
          />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <p className="text-xs text-slate-500 dark:text-slate-400">로딩 중...</p>
    </div>
  )
}

import { useCallback, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getBackupStatus, getPortfolio, snoozeBackupReminder } from '../api/client'
import { SummaryCards } from '../components/dashboard/SummaryCards'
import { AllocationPanel } from '../components/dashboard/AllocationPanel'
import { PositionsTable } from '../components/dashboard/PositionsTable'
import { AmountMaskToggle } from '../components/dashboard/AmountMaskToggle'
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

  return (
    <div className="space-y-4">
    <KisSetupBanner />
    <BackupReminderBanner />
    <div ref={captureRef} className="space-y-4">
      <div className="flex justify-end gap-2">
        <AmountMaskToggle masked={masked} onToggle={toggleMask} />
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <RefreshIcon />
          {refreshing ? '재조회 중...' : '시세 재조회'}
        </button>
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <DownloadIcon />
          {exporting ? '저장 중...' : '이미지 저장'}
        </button>
      </div>
      <SummaryCards data={data} masked={masked} />
      <AllocationPanel data={data} />
      <PositionsTable
        positions={data.positions}
        masked={masked}
        onRebalance={(ticker) => setRebalanceTicker(ticker)}
      />
      <RebalanceModal
        open={rebalanceTicker != null}
        portfolio={data}
        initialTicker={rebalanceTicker}
        onClose={() => setRebalanceTicker(null)}
      />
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

function DownloadIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <path d="M10.75 2.75a.75.75 0 0 0-1.5 0v8.69L6.03 8.22a.75.75 0 0 0-1.06 1.06l4.5 4.5a.75.75 0 0 0 1.06 0l4.5-4.5a.75.75 0 1 0-1.06-1.06l-3.22 3.22V2.75Z" />
      <path d="M3.5 13.75a.75.75 0 0 0-1.5 0v2.5A2.75 2.75 0 0 0 4.75 19h10.5A2.75 2.75 0 0 0 18 16.25v-2.5a.75.75 0 0 0-1.5 0v2.5c0 .69-.56 1.25-1.25 1.25H4.75c-.69 0-1.25-.56-1.25-1.25v-2.5Z" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-3.5 w-3.5"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.989a.75.75 0 0 0-.75.75v4.242a.75.75 0 0 0 1.5 0v-2.43l.31.31a7 7 0 0 0 11.712-3.138.75.75 0 1 0-1.449-.39Zm1.23-3.723a.75.75 0 0 0 .219-.53V2.929a.75.75 0 0 0-1.5 0V5.36l-.31-.31A7 7 0 0 0 3.239 8.188a.75.75 0 1 0 1.448.389A5.5 5.5 0 0 1 13.89 6.11l.311.31h-2.432a.75.75 0 0 0 0 1.5h4.243a.75.75 0 0 0 .53-.219Z"
        clipRule="evenodd"
      />
    </svg>
  )
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
          />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <div className="h-48 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <p className="text-xs text-slate-500 dark:text-slate-400">로딩 중...</p>
    </div>
  )
}

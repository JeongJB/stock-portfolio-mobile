import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteTrade, searchTrades, updateTrade } from '../api/client'
import type { RecordTradeRequest, TradeSearchFilter, TradeView } from '../api/types'
import { useToast } from '../app/toastContext'
import { DeleteTradeModal } from '../components/history/DeleteTradeModal'
import { EditTradeModal } from '../components/history/EditTradeModal'
import { TradeFilterBar } from '../components/history/TradeFilterBar'
import { isFilterEmpty } from '../components/history/tradeFilter'
import { TradeHistoryTable } from '../components/history/TradeHistoryTable'
import { TradeDetailSheet } from '../components/history/TradeDetailSheet'

const PAGE_SIZE = 100

export function History() {
  const queryClient = useQueryClient()
  const { showToast } = useToast()
  const [deleteTarget, setDeleteTarget] = useState<TradeView | null>(null)
  const [editTarget, setEditTarget] = useState<TradeView | null>(null)
  const [selected, setSelected] = useState<TradeView | null>(null)
  const closeSelected = useCallback(() => setSelected(null), [])
  // ?ticker=AAPL 로 들어오면 (대시보드 종목 상세의 "거래 내역") 그 종목으로 거른 상태로 시작
  const [searchParams] = useSearchParams()
  const [filter, setFilter] = useState<TradeSearchFilter>(() => {
    const ticker = searchParams.get('ticker')?.trim().toUpperCase()
    return ticker ? { ticker } : {}
  })
  const [limit, setLimit] = useState(PAGE_SIZE)

  const query = useQuery({
    queryKey: ['trades', 'search', filter, limit],
    queryFn: () => searchTrades(filter, limit),
    // 필터·더 보기 전환 중에도 기존 목록을 유지해 화면이 깜빡이지 않게 한다.
    placeholderData: keepPreviousData,
  })

  // 거래 / 포트폴리오 / 스냅샷 / 백업 알림 모두 영향 받음 — 일괄 invalidate.
  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['trades'] })
    void queryClient.invalidateQueries({ queryKey: ['portfolio'] })
    void queryClient.invalidateQueries({ queryKey: ['snapshots'] })
    void queryClient.invalidateQueries({ queryKey: ['backup-status'] })
  }

  const deleteMutation = useMutation({
    mutationFn: deleteTrade,
    onSuccess: () => {
      invalidateAll()
      showToast('거래가 삭제되었습니다', 'success')
      setDeleteTarget(null)
    },
    onError: (e: Error) => {
      showToast(`삭제 실패: ${e.message}`, 'error')
    },
  })

  const editMutation = useMutation({
    mutationFn: ({ id, req }: { id: string; req: RecordTradeRequest }) => updateTrade(id, req),
    onSuccess: () => {
      invalidateAll()
      showToast('거래가 수정되었습니다', 'success')
      setEditTarget(null)
    },
  })

  const changeFilter = (next: TradeSearchFilter) => {
    setFilter(next)
    setLimit(PAGE_SIZE)
  }

  const data = query.data
  const filtered = !isFilterEmpty(filter)

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xl font-medium">거래 내역</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          거래를 누르면 상세 내용과 수정·삭제 버튼이 나옵니다 (넓은 화면에서는 표의 연필·휴지통 버튼).
          금액은 USD 기준입니다 (거래 시점 환율은 저장하지 않음).
        </p>
      </div>

      <TradeFilterBar filter={filter} tickers={data?.tickers ?? []} onChange={changeFilter} />

      {query.isPending && <HistorySkeleton />}

      {query.isError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          <p className="mb-2">
            거래 내역을 불러오지 못했습니다: {(query.error as Error).message}
          </p>
          <button
            type="button"
            onClick={() => query.refetch()}
            className="rounded border border-rose-300 px-3 py-1 text-xs hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-900/40"
          >
            재시도
          </button>
        </div>
      )}

      {data && (
        <>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered ? '조건에 맞는 거래' : '전체 거래'} {data.total.toLocaleString('ko-KR')}건
            {data.total > data.trades.length && ` 중 ${data.trades.length.toLocaleString('ko-KR')}건 표시`}
          </p>
          <TradeHistoryTable
            trades={data.trades}
            onDelete={(trade) => setDeleteTarget(trade)}
            onEdit={(trade) => {
              editMutation.reset()
              setEditTarget(trade)
            }}
            onSelect={setSelected}
            emptyMessage={filtered ? '조건에 맞는 거래가 없습니다.' : undefined}
            pendingDeleteId={deleteMutation.isPending ? deleteTarget?.tradeId ?? null : null}
          />
          {data.total > data.trades.length && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setLimit((n) => n + PAGE_SIZE)}
                disabled={query.isFetching}
                className="min-h-[44px] rounded-md border border-slate-300 px-4 py-2 text-sm hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {query.isFetching ? '불러오는 중...' : `${PAGE_SIZE}건 더 보기`}
              </button>
            </div>
          )}
        </>
      )}

      {selected && (
        <TradeDetailSheet
          trade={selected}
          onClose={closeSelected}
          onEdit={(trade) => {
            setSelected(null)
            editMutation.reset()
            setEditTarget(trade)
          }}
          onDelete={(trade) => {
            setSelected(null)
            setDeleteTarget(trade)
          }}
        />
      )}

      {deleteTarget && (
        <DeleteTradeModal
          trade={deleteTarget}
          isPending={deleteMutation.isPending}
          onCancel={() => {
            if (!deleteMutation.isPending) setDeleteTarget(null)
          }}
          onConfirm={() => deleteMutation.mutate(deleteTarget.tradeId)}
        />
      )}

      {editTarget && (
        <EditTradeModal
          trade={editTarget}
          isPending={editMutation.isPending}
          errorMessage={editMutation.error ? editMutation.error.message : null}
          onCancel={() => {
            if (!editMutation.isPending) setEditTarget(null)
          }}
          onSubmit={(req) => editMutation.mutate({ id: editTarget.tradeId, req })}
        />
      )}
    </section>
  )
}

function HistorySkeleton() {
  return (
    <div className="space-y-2">
      <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800" />
      <p className="text-xs text-slate-500 dark:text-slate-400">로딩 중...</p>
    </div>
  )
}

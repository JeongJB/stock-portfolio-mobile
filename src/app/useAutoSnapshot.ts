import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { autoSnapshotIfDue } from '../api/client'
import { useDst } from './dstContext'
import { useToast } from './toastContext'

// 앱 시작 직후엔 대시보드가 시세를 받는 중이라, 그 조회가 끝난 뒤(시세 캐시 적중) 실행해 KIS 중복 호출을 피한다.
const START_DELAY_MS = 2_000
const WAIT_STEP_MS = 1_000
const MAX_WAIT_MS = 30_000

/** 앱 시작·포그라운드 복귀 시 오늘(KST) 스냅샷이 없으면 자동 박제 (조건은 service.autoSnapshotIfDue). */
export function useAutoSnapshot(): void {
  const queryClient = useQueryClient()
  const { dstActive } = useDst()
  const { showToast } = useToast()
  const running = useRef(false)

  useEffect(() => {
    let cancelled = false
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

    const run = async () => {
      if (running.current) return
      running.current = true
      try {
        await sleep(START_DELAY_MS)
        for (let waited = 0; waited < MAX_WAIT_MS && queryClient.isFetching({ queryKey: ['portfolio'] }) > 0; waited += WAIT_STEP_MS) {
          await sleep(WAIT_STEP_MS)
        }
        if (cancelled) return
        const snapshot = await autoSnapshotIfDue(dstActive)
        if (snapshot && !cancelled) {
          void queryClient.invalidateQueries({ queryKey: ['snapshots'] })
          void queryClient.invalidateQueries({ queryKey: ['backup-status'] })
          showToast(`${snapshot.date} 스냅샷을 자동 기록했습니다`, 'success')
        }
      } catch {
        // 자동 기록은 조용히 실패한다 (다음 실행 때 재시도)
      } finally {
        running.current = false
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible') void run()
    }
    void run()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [dstActive, queryClient, showToast])
}

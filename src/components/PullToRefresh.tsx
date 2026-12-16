import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PullRefreshContext, type RefreshHandler } from '../app/pullRefreshContext'

// 손가락 이동 대비 표시 거리 비율, 새로고침이 발동하는 표시 거리, 최대 표시 거리 (px)
const RESISTANCE = 0.5
const TRIGGER_DISTANCE = 64
const MAX_DISTANCE = 96
// 이 거리만큼 움직인 뒤 방향(세로/가로)을 판정한다
const DIRECTION_SLOP = 8

/**
 * 화면 맨 위에서 아래로 당기면 새로고침. 현재 화면이 usePullRefreshHandler 로 등록한 동작을,
 * 없으면 react-query 의 활성 쿼리를 다시 불러온다.
 * 모달이 열려 있거나 가로 스크롤(표)·스크롤 중간에서 시작한 제스처는 무시한다.
 */
export function PullToRefresh({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const handlerRef = useRef<RefreshHandler | null>(null)
  const [distance, setDistance] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  // 손가락으로 끄는 중에는 애니메이션 없이 바로 따라오게 한다
  const [dragging, setDragging] = useState(false)

  const gesture = useRef<{ startX: number; startY: number; pulling: boolean | null } | null>(null)
  const distanceRef = useRef(0)
  const refreshingRef = useRef(false)

  const setHandler = useCallback((h: RefreshHandler | null) => {
    handlerRef.current = h
  }, [])
  const ctx = useMemo(() => ({ setHandler }), [setHandler])

  const runRefresh = useCallback(async () => {
    refreshingRef.current = true
    setRefreshing(true)
    setDistance(TRIGGER_DISTANCE)
    try {
      if (handlerRef.current) await handlerRef.current()
      else await queryClient.refetchQueries({ type: 'active' })
    } catch {
      // 화면별 핸들러가 자체적으로 오류를 표시한다
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
      distanceRef.current = 0
      setDistance(0)
    }
  }, [queryClient])

  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      if (refreshingRef.current || e.touches.length !== 1) return
      if (window.scrollY > 0) return
      if (document.querySelector('[aria-modal="true"]')) return
      const t = e.touches[0]
      gesture.current = { startX: t.clientX, startY: t.clientY, pulling: null }
    }
    const onMove = (e: TouchEvent) => {
      const g = gesture.current
      if (!g) return
      const t = e.touches[0]
      const dx = t.clientX - g.startX
      const dy = t.clientY - g.startY
      if (g.pulling == null) {
        if (Math.abs(dx) < DIRECTION_SLOP && Math.abs(dy) < DIRECTION_SLOP) return
        // 아래로, 세로 방향이 우세할 때만 당기기로 본다
        g.pulling = dy > 0 && Math.abs(dy) > Math.abs(dx)
        if (!g.pulling) {
          gesture.current = null
          return
        }
      }
      if (window.scrollY > 0) {
        gesture.current = null
        distanceRef.current = 0
        setDistance(0)
        return
      }
      const d = Math.max(0, Math.min(MAX_DISTANCE, dy * RESISTANCE))
      distanceRef.current = d
      setDragging(true)
      setDistance(d)
    }
    const onEnd = () => {
      const g = gesture.current
      gesture.current = null
      setDragging(false)
      if (!g?.pulling) return
      if (distanceRef.current >= TRIGGER_DISTANCE) {
        void runRefresh()
      } else {
        distanceRef.current = 0
        setDistance(0)
      }
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchmove', onMove, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    window.addEventListener('touchcancel', onEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchmove', onMove)
      window.removeEventListener('touchend', onEnd)
      window.removeEventListener('touchcancel', onEnd)
    }
  }, [runRefresh])

  const visible = distance > 0 || refreshing
  const progress = Math.min(1, distance / TRIGGER_DISTANCE)

  return (
    <PullRefreshContext.Provider value={ctx}>
      <div
        aria-hidden={!visible}
        className="pointer-events-none fixed inset-x-0 z-40 flex justify-center"
        style={{
          top: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
          transform: `translateY(${distance - 40}px)`,
          opacity: visible ? 1 : 0,
          transition: dragging ? 'none' : 'transform 150ms ease-out, opacity 150ms ease-out',
        }}
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white shadow dark:border-slate-700 dark:bg-slate-800">
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            className={`h-4 w-4 ${progress >= 1 || refreshing ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400'} ${refreshing ? 'animate-spin' : ''}`}
            style={refreshing ? undefined : { transform: `rotate(${progress * 270}deg)` }}
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.989a.75.75 0 0 0-.75.75v4.242a.75.75 0 0 0 1.5 0v-2.43l.31.31a7 7 0 0 0 11.712-3.138.75.75 0 1 0-1.449-.39Zm1.23-3.723a.75.75 0 0 0 .219-.53V2.929a.75.75 0 0 0-1.5 0V5.36l-.31-.31A7 7 0 0 0 3.239 8.188a.75.75 0 1 0 1.448.389A5.5 5.5 0 0 1 13.89 6.11l.311.31h-2.432a.75.75 0 0 0 0 1.5h4.243a.75.75 0 0 0 .53-.219Z"
              clipRule="evenodd"
            />
          </svg>
        </div>
      </div>
      {refreshing && <span className="sr-only" role="status">새로고침 중</span>}
      {children}
    </PullRefreshContext.Provider>
  )
}

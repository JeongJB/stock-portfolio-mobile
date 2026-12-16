import { createContext, useContext, useEffect, useRef } from 'react'

export type RefreshHandler = () => Promise<unknown>

export interface PullRefreshContextValue {
  /** 현재 화면이 등록한 새로고침 동작. 없으면 PullToRefresh 가 활성 쿼리를 다시 불러온다. */
  setHandler: (handler: RefreshHandler | null) => void
}

export const PullRefreshContext = createContext<PullRefreshContextValue | null>(null)

/**
 * 화면별 "당겨서 새로고침" 동작 등록. 화면을 떠나면 자동 해제.
 * 예: 대시보드는 시세 캐시를 무시하고 KIS 를 다시 조회한다.
 */
export function usePullRefreshHandler(handler: RefreshHandler): void {
  const ctx = useContext(PullRefreshContext)
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  }, [handler])
  useEffect(() => {
    if (!ctx) return
    ctx.setHandler(() => latest.current())
    return () => ctx.setHandler(null)
  }, [ctx])
}

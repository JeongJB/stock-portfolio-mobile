import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface Props {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  /** 제목 오른쪽 보조 정보 (예: 현재가) */
  aside?: ReactNode
}

/**
 * 휴대폰: 화면 아래에서 올라오는 시트 (엄지로 닿기 쉬운 위치). 넓은 화면: 가운데 대화상자.
 * ESC·바깥 탭으로 닫힌다. 열려 있는 동안 배경 스크롤을 막는다.
 * aria-modal="true" 라 당겨서 새로고침도 이 동안은 동작하지 않는다.
 */
export function BottomSheet({ title, onClose, children, aside }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className="max-h-[85svh] w-full overflow-y-auto rounded-t-2xl border border-slate-200 bg-white px-4 pt-2 shadow-xl dark:border-slate-700 dark:bg-slate-900 sm:max-w-md sm:rounded-2xl sm:p-5"
        style={{ paddingBottom: 'calc(1rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))' }}
      >
        {/* 잡는 손잡이 모양 (휴대폰에서만) */}
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-600 sm:hidden" aria-hidden="true" />
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0 text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</div>
          <div className="flex items-center gap-2">
            {aside}
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="-mr-2 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5" aria-hidden="true">
                <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
              </svg>
            </button>
          </div>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** 시트 안의 "라벨 — 값" 줄 목록 */
export function DetailRows({ rows }: { rows: { label: string; value: ReactNode; valueClass?: string }[] }) {
  return (
    <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center justify-between gap-3 py-2">
          <dt className="text-slate-500 dark:text-slate-400">{r.label}</dt>
          <dd className={`text-right font-medium tabular-nums ${r.valueClass || 'text-slate-800 dark:text-slate-100'}`}>
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

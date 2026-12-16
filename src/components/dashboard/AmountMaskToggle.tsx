interface Props {
  masked: boolean
  onToggle: () => void
}

/** 금액 가리기 — 대시보드 상단 아이콘 버튼 (눈 / 눈 가림). */
export function AmountMaskToggle({ masked, onToggle }: Props) {
  return (
    <IconButton label={masked ? '금액 표시' : '금액 숨기기'} pressed={masked} onClick={onToggle}>
      {masked ? (
        <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-2.9 4.1M6.6 6.6A13 13 0 0 0 2 12c1 2.5 5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
      ) : (
        <>
          <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
    </IconButton>
  )
}

/** 대시보드 상단의 원형 아이콘 버튼 (44px 터치 영역). children 은 24×24 stroke path. */
export function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  spinning,
  children,
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  spinning?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`h-5 w-5 ${spinning ? 'animate-spin' : ''}`}
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  )
}

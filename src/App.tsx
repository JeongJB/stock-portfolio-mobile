import { lazy, Suspense } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router-dom'
import { CurrencyToggle } from './components/CurrencyToggle'
import { DstToggle } from './components/DstToggle'
import { PullToRefresh } from './components/PullToRefresh'
import { useAutoSnapshot } from './app/useAutoSnapshot'

const Dashboard = lazy(() =>
  import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })),
)
const Trades = lazy(() =>
  import('./pages/Trades').then((m) => ({ default: m.Trades })),
)
const Snapshots = lazy(() =>
  import('./pages/Snapshots').then((m) => ({ default: m.Snapshots })),
)
const History = lazy(() =>
  import('./pages/History').then((m) => ({ default: m.History })),
)
const Pnl = lazy(() => import('./pages/Pnl').then((m) => ({ default: m.Pnl })))
const Settings = lazy(() =>
  import('./pages/Settings').then((m) => ({ default: m.Settings })),
)

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? 'font-medium text-slate-900 dark:text-slate-100'
    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'

function RouteFallback() {
  return (
    <p className="text-xs text-slate-500 dark:text-slate-400">로딩 중...</p>
  )
}

// 아이콘: 24×24 stroke path
const NAV_ITEMS: { to: string; label: string; icon: React.ReactNode }[] = [
  {
    to: '/',
    label: '대시보드',
    icon: <path d="M3 12 12 4l9 8M5 10v10h5v-6h4v6h5V10" />,
  },
  {
    to: '/trades',
    label: '거래 입력',
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v8M8 12h8" />
      </>
    ),
  },
  {
    to: '/history',
    label: '거래 내역',
    icon: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  },
  {
    to: '/snapshots',
    label: '스냅샷',
    icon: <path d="M3 3v18h18M7 15l4-4 3 3 6-6" />,
  },
  {
    to: '/pnl',
    label: '손익',
    icon: <path d="M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  },
]

/** 휴대폰 전용 하단 탭바 (엄지 닿는 위치). 넓은 화면은 헤더 메뉴를 쓴다. */
function BottomTabBar() {
  return (
    <nav
      aria-label="주 메뉴"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 sm:hidden"
      style={{ paddingBottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))' }}
    >
      <ul className="grid grid-cols-5">
        {NAV_ITEMS.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] ${
                  isActive ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-500 dark:text-slate-400'
                }`
              }
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-6 w-6"
                aria-hidden="true"
              >
                {item.icon}
              </svg>
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function GearIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export default function App() {
  useAutoSnapshot()
  return (
    <PullToRefresh>
    {/* 휴대폰에서는 하단 탭바(약 4rem)에 내용이 가리지 않도록 아래 여백을 둔다 */}
    <div className="mx-auto max-w-5xl space-y-6 p-3 pb-24 sm:p-6">
      {/*
        휴대폰: [제목 ........ 톱니바퀴] / [DST·통화 토글], 메뉴는 화면 아래 탭바
        넓은 화면: [제목] [메뉴] ...... [DST·통화 토글] [톱니바퀴]
      */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-x-6">
        <h1 className="order-1 text-lg font-semibold sm:text-2xl">Stock Portfolio</h1>
        <nav className="order-3 hidden gap-4 text-sm sm:order-2 sm:flex">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} className={navLinkClass}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="order-4 flex w-full items-center gap-2 sm:order-3 sm:ml-auto sm:w-auto">
          <DstToggle />
          <CurrencyToggle />
        </div>
        <NavLink
          to="/settings"
          aria-label="설정"
          title="설정"
          className={({ isActive }) =>
            `order-2 -mr-2 ml-auto inline-flex h-11 w-11 items-center justify-center rounded-full sm:order-4 sm:ml-0 ${
              isActive
                ? 'bg-slate-200 text-slate-900 dark:bg-slate-700 dark:text-slate-100'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
            }`
          }
        >
          <GearIcon />
        </NavLink>
      </header>
      <main>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/trades" element={<Trades />} />
            <Route path="/snapshots" element={<Snapshots />} />
            <Route path="/history" element={<History />} />
            {/* 분류 변경은 대시보드 종목 상세로 옮겼다 (예전 링크 호환) */}
            <Route path="/sectors" element={<Navigate to="/" replace />} />
            <Route path="/pnl" element={<Pnl />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </Suspense>
      </main>
    </div>
    <BottomTabBar />
    </PullToRefresh>
  )
}

import { lazy, Suspense } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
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
const Sectors = lazy(() =>
  import('./pages/Sectors').then((m) => ({ default: m.Sectors })),
)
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
    <div className="mx-auto max-w-5xl space-y-6 p-3 sm:p-6">
      {/*
        휴대폰: [제목 ........ 톱니바퀴] / [메뉴] / [DST·통화 토글]
        넓은 화면: [제목] [메뉴] ...... [DST·통화 토글] [톱니바퀴]
      */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-x-6">
        <h1 className="order-1 text-lg font-semibold sm:text-2xl">Stock Portfolio</h1>
        <nav className="order-3 flex w-full flex-wrap gap-x-3 gap-y-1 text-sm sm:order-2 sm:w-auto sm:gap-4">
          <NavLink to="/" end className={navLinkClass}>
            대시보드
          </NavLink>
          <NavLink to="/trades" className={navLinkClass}>
            거래 입력
          </NavLink>
          <NavLink to="/snapshots" className={navLinkClass}>
            스냅샷
          </NavLink>
          <NavLink to="/history" className={navLinkClass}>
            거래 내역
          </NavLink>
          <NavLink to="/sectors" className={navLinkClass}>
            분류
          </NavLink>
          <NavLink to="/pnl" className={navLinkClass}>
            손익
          </NavLink>
        </nav>
        <div className="order-4 flex items-center gap-2 sm:order-3 sm:ml-auto">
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
            <Route path="/sectors" element={<Sectors />} />
            <Route path="/pnl" element={<Pnl />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </Suspense>
      </main>
    </div>
    </PullToRefresh>
  )
}

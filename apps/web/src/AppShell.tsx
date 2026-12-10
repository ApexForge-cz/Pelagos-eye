import { lazy, Suspense, useCallback, useEffect, useState } from 'react'

import type { AdminTabId } from './api/ops'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'

const AdminConsole = lazy(() =>
  import('./components/admin/AdminConsole').then((m) => ({ default: m.AdminConsole })),
)

const VALID_TABS: ReadonlySet<string> = new Set([
  'overview',
  'sources',
  'scheduler',
  'risk',
  'audit',
])

function normalizedBasePrefix(): string {
  const raw = import.meta.env.BASE_URL || '/'
  return raw.endsWith('/') ? raw.slice(0, -1) : raw
}

function appRelativePath(pathname: string): string {
  const prefix = normalizedBasePrefix()
  if (prefix && pathname.startsWith(prefix)) {
    const rest = pathname.slice(prefix.length)
    return rest.startsWith('/') ? rest : `/${rest}`
  }
  return pathname
}

function withBasePath(relativeUrl: string): string {
  const prefix = normalizedBasePrefix()
  return `${prefix}${relativeUrl.startsWith('/') ? relativeUrl : `/${relativeUrl}`}`
}

function readRouteFromWindow(): { isAdmin: boolean; tab: AdminTabId } {
  const path = appRelativePath(window.location.pathname)
  const isAdmin = path === '/admin' || path.startsWith('/admin/')
  const params = new URLSearchParams(window.location.search)
  const rawTab = params.get('tab') ?? 'overview'
  const tab: AdminTabId = VALID_TABS.has(rawTab) ? (rawTab as AdminTabId) : 'overview'
  return { isAdmin, tab }
}

export interface PendingMapFocus {
  longitude: number
  latitude: number
  label: string
  token: number
}

export function AppShell() {
  const [route, setRoute] = useState(readRouteFromWindow)
  const [pendingFocus, setPendingFocus] = useState<PendingMapFocus | null>(null)

  useEffect(() => {
    const onPop = () => setRoute(readRouteFromWindow())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigateToAdmin = useCallback((tab: AdminTabId = 'overview') => {
    const targetUrl = withBasePath(tab === 'overview' ? '/admin' : `/admin?tab=${tab}`)
    if (window.location.pathname + window.location.search !== targetUrl) {
      window.history.pushState(null, '', targetUrl)
    }
    setRoute({ isAdmin: true, tab })
  }, [])

  const updateAdminTab = useCallback((tab: AdminTabId) => {
    const targetUrl = withBasePath(tab === 'overview' ? '/admin' : `/admin?tab=${tab}`)
    window.history.replaceState(null, '', targetUrl)
    setRoute({ isAdmin: true, tab })
  }, [])

  const navigateToCommandCenter = useCallback(() => {
    const homeUrl = withBasePath('/')
    if (window.location.pathname !== homeUrl) {
      window.history.pushState(null, '', homeUrl)
    }
    setRoute({ isAdmin: false, tab: 'overview' })
  }, [])

  const handleFocusOnMap = useCallback(
    (longitude: number, latitude: number, label: string) => {
      setPendingFocus({ longitude, latitude, label, token: Date.now() })
      navigateToCommandCenter()
    },
    [navigateToCommandCenter],
  )

  if (route.isAdmin) {
    return (
      <ErrorBoundary
        title="后台管理控制台加载异常"
        description="运维控制面渲染遇到异常，可立即返回 3D 态势大屏。"
        fallbackActionLabel="返回 3D 态势大屏"
        onFallbackAction={navigateToCommandCenter}
      >
        <Suspense
          fallback={
            <div className="admin-shell" style={{ alignItems: 'center', justifyContent: 'center' }}>
              <p>正在加载 OceanScope 运维与治理后台…</p>
            </div>
          }
        >
          <AdminConsole
            initialTab={route.tab}
            onTabChange={updateAdminTab}
            onBackToCommandCenter={navigateToCommandCenter}
            onFocusOnMap={handleFocusOnMap}
          />
        </Suspense>
      </ErrorBoundary>
    )
  }

  return <App onOpenAdmin={navigateToAdmin} initialFocus={pendingFocus} />
}

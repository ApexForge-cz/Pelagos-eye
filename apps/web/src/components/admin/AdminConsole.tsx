import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Clock3,
  Database,
  FileClock,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import {
  fetchOpsAuthStatus,
  fetchOpsOverview,
  getStoredOperatorToken,
  setStoredOperatorToken,
  verifyOperatorToken,
  type AdminTabId,
  type OpsAuthStatus,
  type OpsOverviewData,
} from '../../api/ops'
import { loadPlatformStatus, type PlatformStatus } from '../../api/status'
import { OceanScopeLogo } from '../OceanScopeLogo'
import { AdminAuditTab } from './AdminAuditTab'
import { AdminOverviewTab } from './AdminOverviewTab'
import { AdminRiskTab } from './AdminRiskTab'
import { AdminSchedulerTab } from './AdminSchedulerTab'
import { AdminSourcesTab } from './AdminSourcesTab'
import './admin.css'

const NAV_ITEMS: Array<{ id: AdminTabId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: '系统运行总览', icon: Activity },
  { id: 'sources', label: '数据源与入库中心', icon: Database },
  { id: 'scheduler', label: '定时采集调度', icon: Clock3 },
  { id: 'risk', label: '围栏与告警审批', icon: AlertTriangle },
  { id: 'audit', label: '操作审计日志', icon: FileClock },
]

export interface AdminConsoleProps {
  initialTab?: AdminTabId
  onTabChange?: (tab: AdminTabId) => void
  onBackToCommandCenter: () => void
  onFocusOnMap: (longitude: number, latitude: number, label: string) => void
}

export function AdminConsole({
  initialTab = 'overview',
  onTabChange,
  onBackToCommandCenter,
  onFocusOnMap,
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<AdminTabId>(initialTab)
  const [prevInitialTab, setPrevInitialTab] = useState<AdminTabId>(initialTab)
  if (prevInitialTab !== initialTab) {
    setPrevInitialTab(initialTab)
    setActiveTab(initialTab)
  }
  const [authStatus, setAuthStatus] = useState<OpsAuthStatus | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState<string | null>(null)
  const [tokenInput, setTokenInput] = useState('')
  const [verifying, setVerifying] = useState(false)

  const [overview, setOverview] = useState<OpsOverviewData | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [platformStatus, setPlatformStatus] = useState<PlatformStatus | null>(null)
  const [auditRefreshToken, setAuditRefreshToken] = useState(0)
  const [toast, setToast] = useState<{ message: string; tone: 'ok' | 'warn' | 'err' } | null>(null)

  const showToast = useCallback((message: string, tone: 'ok' | 'warn' | 'err' = 'ok') => {
    setToast({ message, tone })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const checkAuth = useCallback(async (signal?: AbortSignal) => {
    setAuthLoading(true)
    setAuthError(null)
    try {
      const res = await fetchOpsAuthStatus(signal)
      if (!res.ok || !res.data) {
        setAuthStatus(null)
        setAuthError(res.error ?? '无法校验后台权限状态')
        return
      }
      setAuthStatus(res.data)
    } finally {
      setAuthLoading(false)
    }
  }, [])

  useEffect(() => {
    if (import.meta.env.VITE_STATIC_PAGES_MODE === 'true') return
    const controller = new AbortController()
    const timer = window.setTimeout(() => void checkAuth(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [checkAuth])

  const loadOverview = useCallback(async (signal?: AbortSignal) => {
    setOverviewLoading(true)
    try {
      const res = await fetchOpsOverview(signal)
      if (res.ok && res.data) {
        setOverview(res.data)
      }
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const loadPlatform = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadPlatformStatus(signal)
      setPlatformStatus(data)
    } catch {
      // handled gracefully by child view
    }
  }, [])

  useEffect(() => {
    if (!authStatus?.authorized) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void loadOverview(controller.signal)
      void loadPlatform(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [authStatus?.authorized, loadOverview, loadPlatform])

  const handleSelectTab = (tab: AdminTabId) => {
    setActiveTab(tab)
    onTabChange?.(tab)
  }

  const handleTokenSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!tokenInput.trim()) {
      setAuthError('请输入 OCEANSCOPE_OPERATOR_TOKEN')
      return
    }
    setVerifying(true)
    setAuthError(null)
    try {
      const res = await verifyOperatorToken(tokenInput)
      if (!res.ok || !res.data) {
        setAuthError(res.error ?? '令牌无效或权限不足')
        return
      }
      setTokenInput('')
      setAuthStatus(res.data)
      showToast('操作员令牌校验通过，已进入管理后台', 'ok')
    } finally {
      setVerifying(false)
    }
  }

  const handleLogoutToken = () => {
    setStoredOperatorToken(null)
    setOverview(null)
    showToast('已清除当前浏览器会话令牌', 'warn')
    void checkAuth()
  }

  const handleDataChanged = useCallback(() => {
    void loadOverview()
    setAuditRefreshToken((v) => v + 1)
  }, [loadOverview])

  const isStaticPagesMode = import.meta.env.VITE_STATIC_PAGES_MODE === 'true'
  const hasStoredToken = getStoredOperatorToken() !== null

  if (isStaticPagesMode) {
    return (
      <div className="admin-shell">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <div className="admin-brand">
              <OceanScopeLogo size={26} />
              <div>
                <strong>OceanScope 运维与治理后台</strong>
                <span>GitHub Pages 静态公开展示模式 · /admin</span>
              </div>
            </div>
          </div>
          <div className="admin-topbar-right">
            <button
              type="button"
              className="admin-btn is-primary is-sm"
              onClick={onBackToCommandCenter}
            >
              <ArrowLeft size={13} /> 返回 3D 态势大屏
            </button>
          </div>
        </header>
        <main className="admin-gate-wrap">
          <div className="admin-gate-card">
            <div className="admin-gate-icon">
              <ShieldCheck size={24} />
            </div>
            <h1>当前为 GitHub Pages 静态公开展示版</h1>
            <p className="admin-subtitle">
              运维管理后台（PostGIS 库表统计、Redis
              缓存治理、定时采集调度、电子围栏持久化、告警批量审批与操作审计日志）需要运行完整的
              FastAPI + PostGIS + Redis 后端服务，无法在纯静态托管页面执行写入。
            </p>
            <p className="admin-subtitle">
              如需体验完整后台治理能力，请克隆仓库并通过本地一键启动器（OceanScope_Launcher.exe）或
              Docker Compose 启动全栈服务。
            </p>
            <div className="admin-gate-actions">
              <button
                type="button"
                className="admin-btn is-primary"
                onClick={onBackToCommandCenter}
              >
                <ArrowLeft size={14} /> 返回 3D 态势大屏继续体验
              </button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-left">
          <div className="admin-brand">
            <OceanScopeLogo size={26} />
            <div>
              <strong>OceanScope 运维与治理后台</strong>
              <span>Operations & Governance Control Plane · /admin</span>
            </div>
          </div>
        </div>

        <div className="admin-topbar-right">
          {authStatus && (
            <span className={`admin-session-pill ${authStatus.authorized ? 'is-ok' : 'is-locked'}`}>
              <ShieldCheck size={13} />
              {authStatus.authorized
                ? authStatus.auth_scheme === 'bearer-token'
                  ? '令牌会话已认证'
                  : `本机开发回环模式 (${authStatus.environment})`
                : '等待操作员令牌认证'}
            </span>
          )}
          {hasStoredToken && (
            <button type="button" className="admin-btn is-subtle is-sm" onClick={handleLogoutToken}>
              <LogOut size={13} /> 锁定退出
            </button>
          )}
          <button
            type="button"
            className="admin-btn is-primary is-sm"
            onClick={onBackToCommandCenter}
          >
            <ArrowLeft size={13} /> 返回 3D 态势大屏
          </button>
        </div>
      </header>

      {toast && (
        <div className={`admin-toast is-${toast.tone}`} role="status">
          {toast.message}
        </div>
      )}

      {authLoading ? (
        <main className="admin-gate-wrap">
          <div className="admin-gate-card">
            <p>正在校验后台访问权限与操作员令牌状态…</p>
          </div>
        </main>
      ) : !authStatus || !authStatus.authorized ? (
        <main className="admin-gate-wrap">
          <div className="admin-gate-card">
            <div className="admin-gate-icon">
              <Lock size={24} />
            </div>
            <h1>OceanScope 管理后台访问验证</h1>
            <p className="admin-subtitle">
              {authStatus?.environment === 'production' && !authStatus.token_configured
                ? '当前为生产环境且未配置 OCEANSCOPE_OPERATOR_TOKEN，后台已按安全策略默认关闭。'
                : '请输入服务端环境变量 OCEANSCOPE_OPERATOR_TOKEN 对应的操作员令牌（仅暂存于当前标签页 sessionStorage，关闭即销毁）。'}
            </p>
            {authError && (
              <p className="admin-gate-error" role="alert">
                {authError}
              </p>
            )}
            <form className="admin-gate-form" onSubmit={(e) => void handleTokenSubmit(e)}>
              <label>
                <span>
                  <KeyRound size={13} /> 操作员令牌 (Operator Token)
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="粘贴 OCEANSCOPE_OPERATOR_TOKEN…"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                />
              </label>
              <div className="admin-gate-actions">
                <button type="submit" className="admin-btn is-primary" disabled={verifying}>
                  {verifying ? '校验中…' : '验证并进入后台'}
                </button>
                <button
                  type="button"
                  className="admin-btn is-subtle"
                  onClick={onBackToCommandCenter}
                >
                  返回 3D 态势大屏
                </button>
              </div>
            </form>
          </div>
        </main>
      ) : (
        <div className="admin-body">
          <aside className="admin-sidebar" aria-label="后台功能导航">
            <nav className="admin-nav">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`admin-nav-btn ${activeTab === item.id ? 'is-active' : ''}`}
                    aria-current={activeTab === item.id ? 'page' : undefined}
                    onClick={() => handleSelectTab(item.id)}
                  >
                    <Icon size={15} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </nav>

            <div className="admin-sidebar-note">
              <strong>数据真实性原则</strong>
              <p>
                本控制面展示的所有库表行数、缓存占用、入库记录与审计事件均来自真实 PostGIS/Redis
                运行状态，严禁伪造数据。
              </p>
            </div>
          </aside>

          <main className="admin-main">
            {activeTab === 'overview' && (
              <AdminOverviewTab
                overview={overview}
                loading={overviewLoading}
                onRefresh={() => void loadOverview()}
                onToast={showToast}
              />
            )}
            {activeTab === 'sources' && (
              <AdminSourcesTab
                platformStatus={platformStatus}
                onReloadPlatform={() => {
                  void loadPlatform()
                  handleDataChanged()
                }}
                onToast={showToast}
              />
            )}
            {activeTab === 'scheduler' && (
              <AdminSchedulerTab onToast={showToast} onChanged={handleDataChanged} />
            )}
            {activeTab === 'risk' && (
              <AdminRiskTab
                onFocusOnMap={onFocusOnMap}
                onToast={showToast}
                onChanged={handleDataChanged}
              />
            )}
            {activeTab === 'audit' && (
              <AdminAuditTab refreshToken={auditRefreshToken} onToast={showToast} />
            )}
          </main>
        </div>
      )}
    </div>
  )
}

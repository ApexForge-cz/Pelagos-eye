import { Clock3, Play, RefreshCw, Save } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import {
  fetchScheduledJobs,
  runScheduledJobNow,
  updateScheduledJob,
  type ScheduledJobItem,
} from '../../api/ops'
import { formatUtcTimestamp } from './formatters'

interface AdminSchedulerTabProps {
  onToast: (message: string, tone?: 'ok' | 'warn' | 'err') => void
  onChanged: () => void
}

export function AdminSchedulerTab({ onToast, onChanged }: AdminSchedulerTabProps) {
  const [jobs, setJobs] = useState<ScheduledJobItem[]>([])
  const [draftIntervals, setDraftIntervals] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const loadJobs = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    try {
      const res = await fetchScheduledJobs(signal)
      if (res.ok && res.data) {
        setJobs(res.data)
        const nextDrafts: Record<string, string> = {}
        for (const job of res.data) {
          nextDrafts[job.job_key] = String(job.interval_minutes)
        }
        setDraftIntervals(nextDrafts)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadJobs(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadJobs])

  const handleToggle = async (job: ScheduledJobItem) => {
    setBusyKey(job.job_key)
    try {
      const res = await updateScheduledJob(job.job_key, { enabled: !job.enabled })
      if (!res.ok || !res.data) {
        onToast(res.error ?? '切换任务状态失败', 'err')
        return
      }
      setJobs((prev) => prev.map((item) => (item.job_key === job.job_key ? res.data! : item)))
      onToast(
        `${job.display_name} 已${res.data.enabled ? '启用' : '停用'}`,
        res.data.enabled ? 'ok' : 'warn',
      )
      onChanged()
    } finally {
      setBusyKey(null)
    }
  }

  const handleSaveInterval = async (job: ScheduledJobItem) => {
    const parsed = Number(draftIntervals[job.job_key])
    if (!Number.isInteger(parsed) || parsed < job.min_interval_minutes || parsed > 1440) {
      onToast(`同步周期必须为 ${job.min_interval_minutes} ~ 1440 之间的整数分钟`, 'err')
      return
    }
    setBusyKey(job.job_key)
    try {
      const res = await updateScheduledJob(job.job_key, { interval_minutes: parsed })
      if (!res.ok || !res.data) {
        onToast(res.error ?? '保存同步周期失败', 'err')
        return
      }
      setJobs((prev) => prev.map((item) => (item.job_key === job.job_key ? res.data! : item)))
      onToast(`${job.display_name} 周期已更新为每 ${parsed} 分钟`, 'ok')
      onChanged()
    } finally {
      setBusyKey(null)
    }
  }

  const handleRunNow = async (job: ScheduledJobItem) => {
    setBusyKey(job.job_key)
    try {
      const res = await runScheduledJobNow(job.job_key)
      if (!res.ok || !res.data) {
        onToast(res.error ?? '立即执行任务失败', 'err')
        return
      }
      setJobs((prev) => prev.map((item) => (item.job_key === job.job_key ? res.data! : item)))
      if (res.data.last_status === 'succeeded') {
        onToast(res.data.last_summary ?? `${job.display_name} 执行成功`, 'ok')
      } else {
        onToast(res.data.last_error ?? `${job.display_name} 执行失败`, 'err')
      }
      onChanged()
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="admin-section-stack">
      <div className="admin-section-head">
        <div>
          <h2>定时自动采集调度中心</h2>
          <p className="admin-subtitle">
            配置持久化存储在 PostGIS（scheduled_sync_job），后端异步调度器每 30
            秒检查到期任务并在后台线程执行。默认关闭，按需显式开启。
          </p>
        </div>
        <button
          type="button"
          className="admin-btn"
          disabled={loading}
          onClick={() => void loadJobs()}
        >
          <RefreshCw size={14} className={loading ? 'is-spinning' : ''} /> 刷新任务状态
        </button>
      </div>

      {jobs.length === 0 ? (
        <div className="admin-empty-card">
          {loading
            ? '正在加载定时采集任务…'
            : '暂无已注册的定时采集任务（请确认 PostGIS 已完成 0009 迁移）。'}
        </div>
      ) : (
        <div className="admin-job-grid">
          {jobs.map((job) => {
            const busy = busyKey === job.job_key
            return (
              <article
                key={job.job_key}
                className={`admin-job-card ${job.enabled ? 'is-enabled' : ''}`}
              >
                <div className="admin-job-head">
                  <div>
                    <div className="admin-job-title-row">
                      <h3>{job.display_name}</h3>
                      <span className={`admin-outcome-pill is-${job.last_status}`}>
                        {job.last_status}
                      </span>
                    </div>
                    <div className="admin-cell-sub">
                      {job.job_key} · 关联源：{job.source_slug}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={job.enabled}
                    className={`admin-switch ${job.enabled ? 'is-on' : ''}`}
                    disabled={busy}
                    onClick={() => void handleToggle(job)}
                  >
                    <span>{job.enabled ? '自动运行中' : '已停用'}</span>
                  </button>
                </div>

                <p className="admin-job-desc">{job.description}</p>

                <div className="admin-job-controls">
                  <label className="admin-inline-field">
                    <Clock3 size={13} />
                    <span>周期（分钟，最小 {job.min_interval_minutes}）</span>
                    <input
                      type="number"
                      min={job.min_interval_minutes}
                      max={1440}
                      value={draftIntervals[job.job_key] ?? String(job.interval_minutes)}
                      onChange={(e) =>
                        setDraftIntervals((prev) => ({ ...prev, [job.job_key]: e.target.value }))
                      }
                    />
                  </label>
                  <button
                    type="button"
                    className="admin-btn is-sm"
                    disabled={busy}
                    onClick={() => void handleSaveInterval(job)}
                  >
                    <Save size={13} /> 保存周期
                  </button>
                  <button
                    type="button"
                    className="admin-btn is-primary is-sm"
                    disabled={busy}
                    onClick={() => void handleRunNow(job)}
                  >
                    <Play size={12} /> {busy ? '执行中…' : '立即执行一次'}
                  </button>
                </div>

                <div className="admin-job-telemetry">
                  <div>
                    <span>上次运行</span>
                    <strong>{formatUtcTimestamp(job.last_run_at)}</strong>
                  </div>
                  <div>
                    <span>下次计划</span>
                    <strong>{job.enabled ? formatUtcTimestamp(job.next_run_at) : '已暂停'}</strong>
                  </div>
                  <div>
                    <span>上次耗时</span>
                    <strong>
                      {job.last_duration_seconds !== null ? `${job.last_duration_seconds}s` : '—'}
                    </strong>
                  </div>
                </div>

                {job.last_summary && <p className="admin-job-summary">{job.last_summary}</p>}
                {job.last_error && (
                  <p className="admin-job-error" role="alert">
                    最近报错：{job.last_error}
                  </p>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

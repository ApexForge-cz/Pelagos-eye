import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getOperatorHeaders, sanitizeCsvCell, setStoredOperatorToken } from '../../api/ops'
import { AdminConsole } from './AdminConsole'

afterEach(() => {
  cleanup()
  setStoredOperatorToken(null)
  vi.restoreAllMocks()
})

describe('ops client helpers', () => {
  it('neutralizes spreadsheet formula prefixes in CSV cells', () => {
    expect(sanitizeCsvCell('=CMD|calc')).toBe("'=CMD|calc")
    expect(sanitizeCsvCell('+1+2')).toBe("'+1+2")
    expect(sanitizeCsvCell('-alert')).toBe("'-alert")
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)")
    expect(sanitizeCsvCell('hello, "world"')).toBe('"hello, ""world"""')
    expect(sanitizeCsvCell('normal-text')).toBe('normal-text')
  })

  it('attaches X-OceanScope-Request and optional Bearer token from sessionStorage', () => {
    setStoredOperatorToken(null)
    const noTok = getOperatorHeaders()
    expect(noTok['X-OceanScope-Request']).toBe('1')
    expect(noTok.Authorization).toBeUndefined()

    setStoredOperatorToken('test-ops-token')
    const withTok = getOperatorHeaders()
    expect(withTok.Authorization).toBe('Bearer test-ops-token')
  })
})

describe('AdminConsole', () => {
  it('shows lightweight token gate when unauthorized and unlocks after verification', async () => {
    const respond = (url: string, init?: RequestInit): Response => {
      if (url === '/ops/auth/status') {
        return new Response(
          JSON.stringify({
            environment: 'development',
            token_configured: true,
            auth_required: true,
            authorized: false,
            identity: null,
            auth_scheme: null,
            detail: 'Operator token required.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === '/ops/auth/verify' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            environment: 'development',
            token_configured: true,
            auth_required: true,
            authorized: true,
            identity: 'operator:token',
            auth_scheme: 'bearer-token',
            detail: 'Operator token verified.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === '/ops/overview') {
        return new Response(
          JSON.stringify({
            generated_at: '2026-12-09T00:00:00Z',
            service: 'oceanscope-api',
            version: '0.1.0',
            environment: 'development',
            uptime_seconds: 125,
            token_configured: true,
            rate_limit_enabled: true,
            rate_limit_per_minute: 180,
            database_state: 'LIVE',
            table_stats: [
              {
                table_name: 'port_source_record',
                display_name: '全球公开港口 (port_source_record)',
                row_count: 17600,
                total_bytes: 5242880,
              },
            ],
            total_stored_rows: 17600,
            total_database_bytes: 5242880,
            redis: {
              state: 'LIVE',
              configured: true,
              db_size: 4,
              oceanscope_keys: 2,
              used_memory_bytes: 1048576,
              used_memory_human: '1.00M',
              uptime_seconds: 600,
              detail: 'Redis responded to ping.',
            },
            provider_caches: [
              {
                module: 'weather_field',
                display_name: 'Open-Meteo 气象风场与全球网格缓存',
                cached_entries: 3,
                last_retrieved_at: '2026-12-09T00:00:00Z',
                age_seconds: 12,
              },
            ],
            total_memory_cache_entries: 3,
            scheduled_jobs_total: 4,
            scheduled_jobs_enabled: 1,
            audit_events_24h: 8,
            audit_failures_24h: 0,
            live_ais_worker_configured: false,
            live_ais_active_clients: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === '/system/status') {
        return new Response(
          JSON.stringify({
            service: 'oceanscope-api',
            version: '0.1.0',
            overall_state: 'READY',
            checked_at: '2026-12-09T00:00:00Z',
            database: { state: 'LIVE', detail: 'ok' },
            redis: { state: 'LIVE', detail: 'ok' },
            providers: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === '/data/sources') {
        return new Response(JSON.stringify({ generated_at: '2026-12-09T00:00:00Z', sources: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === '/ops/cache/clear' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            scope: 'weather_field',
            cleared_memory_entries: 3,
            cleared_redis_keys: 0,
            affected_modules: ['weather_field'],
            cleared_at: '2026-12-09T00:00:05Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response('{}', { status: 404 })
    }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      return Promise.resolve(respond(url, init))
    })

    const onBack = vi.fn()
    render(<AdminConsole onBackToCommandCenter={onBack} onFocusOnMap={vi.fn()} />)

    expect(await screen.findByText('OceanScope 管理后台访问验证')).toBeInTheDocument()

    const input = screen.getByPlaceholderText('粘贴 OCEANSCOPE_OPERATOR_TOKEN…')
    fireEvent.change(input, { target: { value: 'valid-secret-token' } })
    fireEvent.click(screen.getByRole('button', { name: '验证并进入后台' }))

    expect(await screen.findByText('系统运行总览与缓存治理')).toBeInTheDocument()
    expect(await screen.findByText('17,600 行')).toBeInTheDocument()

    // Test per-module cache clear button
    const clearBtn = screen.getByRole('button', { name: '清空' })
    fireEvent.click(clearBtn)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/ops/cache/clear',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })
})

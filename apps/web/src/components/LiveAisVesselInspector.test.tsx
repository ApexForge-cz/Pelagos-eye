import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import sharedFixture from '../../../../test-fixtures/live-ais/v1-server-events.json'

import type { LiveAisPosition, LiveAisServerEvent } from '../api/liveAis'
import { createInitialLiveAisState, reduceLiveAisEvent } from '../api/liveAisState'
import type { FintrafficAisResponse } from '../api/maritimeLive'
import { ACCESSIBLE_AIS_LIST_LIMIT, LiveAisVesselInspector } from './LiveAisVesselInspector'

const events = sharedFixture.events as LiveAisServerEvent[]
const state = events.slice(0, 2).reduce(reduceLiveAisEvent, createInitialLiveAisState())

describe('LiveAisVesselInspector', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-20T12:00:10Z'))
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('does not expose stale positions when transport is disconnected', () => {
    render(
      <LiveAisVesselInspector
        state={state}
        transportConnected={false}
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )

    expect(screen.getByText('DATA UNAVAILABLE')).toBeInTheDocument()
    expect(screen.getByText(/WebSocket 连接已断开/)).toBeInTheDocument()
    expect(screen.queryByText('MMSI 999000001')).not.toBeInTheDocument()
  })

  it('selects a TEST DATA observation and presents units, provenance, and limitations', () => {
    const onSelect = vi.fn()
    const { rerender } = render(
      <LiveAisVesselInspector
        state={state}
        transportConnected
        selectedMmsi={null}
        onSelect={onSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /MMSI 999000001/ }))
    expect(onSelect).toHaveBeenCalledWith(state.positions['999000001'])

    rerender(
      <LiveAisVesselInspector
        state={state}
        transportConnected
        selectedMmsi="999000001"
        onSelect={onSelect}
      />,
    )
    expect(screen.getByRole('region', { name: '已选实时 AIS 船舶观测' })).toBeInTheDocument()
    expect(screen.getByText('40.70000°, -74.01000° · WGS 84')).toBeInTheDocument()
    expect(screen.getByText('12.4 kn')).toBeInTheDocument()
    expect(screen.getByText('91.2 °')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'TEST DATA only' })).toHaveAttribute(
      'href',
      'https://example.test/live-ais',
    )
    expect(screen.getByText('质量标记：TEST DATA')).toBeInTheDocument()
    expect(screen.getByText(/可出错的无线电观测值/)).toBeInTheDocument()
  })

  it('keeps no coverage distinct from an empty covered result', () => {
    const noCoverage = {
      ...state,
      status: {
        ...state.status!,
        coverage: {
          ...state.status!.coverage,
          state: 'NO COVERAGE' as const,
          description: 'TEST DATA outside the bounded region.',
          bounds: null,
        },
      },
    }
    const { rerender } = render(
      <LiveAisVesselInspector
        state={noCoverage}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('NO COVERAGE')).toBeInTheDocument()

    rerender(
      <LiveAisVesselInspector
        state={{ ...state, positions: {} }}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('当前暂无船舶观测')).toBeInTheDocument()
    expect(screen.getByText(/并不代表该海域没有船舶活动/)).toBeInTheDocument()
  })

  it('does not describe a disconnected or expired cached source as an empty region', () => {
    const disconnected = {
      ...state,
      status: { ...state.status!, connection_state: 'RECONNECTING' as const },
    }
    const { rerender } = render(
      <LiveAisVesselInspector
        state={disconnected}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('DATA UNAVAILABLE')).toBeInTheDocument()
    expect(screen.queryByText('当前暂无船舶观测')).not.toBeInTheDocument()

    rerender(
      <LiveAisVesselInspector
        state={{
          ...state,
          status: { ...state.status!, source_state: 'CACHED', cache_age_seconds: 301 },
        }}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText(/超过 5 分钟展示有效期/)).toBeInTheDocument()
  })

  it('bounds the accessible list without changing the full observation count', () => {
    const base = state.positions['999000001']!
    const positions = Object.fromEntries(
      Array.from({ length: ACCESSIBLE_AIS_LIST_LIMIT + 5 }, (_, index) => {
        const mmsi = String(100_000_000 + index)
        return [mmsi, { ...base, mmsi } satisfies LiveAisPosition]
      }),
    )
    render(
      <LiveAisVesselInspector
        state={{ ...state, positions, truncated: true }}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )

    expect(screen.getAllByRole('button')).toHaveLength(ACCESSIBLE_AIS_LIST_LIMIT)
    expect(screen.getByText('当前展示 100 / 105 条实时船位观测')).toBeInTheDocument()
    expect(screen.getByText(/已截断展示/)).toBeInTheDocument()
  })

  it('hides the list and selection as soon as a fresh snapshot is required', () => {
    render(
      <LiveAisVesselInspector
        state={{ ...state, requiresSnapshot: true }}
        transportConnected
        selectedMmsi="999000001"
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('需重新同步快照')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '已选实时 AIS 船舶观测' })).not.toBeInTheDocument()
  })

  it('removes an observation after its five-minute display window without a new event', async () => {
    render(
      <LiveAisVesselInspector
        state={state}
        transportConnected
        selectedMmsi={null}
        onSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('MMSI 999000001')).toBeInTheDocument()

    await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000))

    expect(screen.queryByText('MMSI 999000001')).not.toBeInTheDocument()
    expect(screen.getByText('当前暂无船舶观测')).toBeInTheDocument()
  })

  it('renders live Fintraffic vessels and invokes selection callback when WebSocket is disconnected', () => {
    const onSelectFintraffic = vi.fn()
    const fintrafficFallback: FintrafficAisResponse = {
      generated_at: '2026-12-18T03:35:00Z',
      retrieved_at: '2026-12-18T03:35:00Z',
      data_updated_at: '2026-12-18T03:34:30Z',
      source_state: 'LIVE',
      cache_age_seconds: 0,
      attribution_text: 'TEST DATA Fintraffic',
      coverage: 'TEST DATA Baltic',
      warning: 'TEST DATA warning',
      source_urls: ['https://meri.digitraffic.fi/api/ais/v1/locations'],
      total_live_vessels: 1,
      returned_vessels: 1,
      total_port_calls: 12,
      vessels: [
        {
          mmsi: '230123456',
          name: 'TEST DATA FINLANDIA',
          imo: 9214379,
          call_sign: 'OJAA',
          ship_type_code: 69,
          ship_type_label: 'Passenger / Ferry',
          destination: 'HELSINKI',
          draught_m: 6.5,
          latitude: 60.15,
          longitude: 24.95,
          sog_kn: 17.8,
          cog_deg: 210,
          heading_deg: 211,
          nav_status_code: 0,
          nav_status_label: 'Under way using engine',
          position_timestamp: '2026-12-18T03:34:00Z',
        },
      ],
      port_calls: [],
    }

    render(
      <LiveAisVesselInspector
        state={state}
        transportConnected={false}
        selectedMmsi={null}
        onSelect={vi.fn()}
        fintrafficFallback={fintrafficFallback}
        selectedFintrafficMmsi={null}
        onSelectFintraffic={onSelectFintraffic}
      />,
    )

    expect(screen.queryByText(/WebSocket 连接已断开/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /TEST DATA FINLANDIA/ }))
    expect(onSelectFintraffic).toHaveBeenCalledWith(fintrafficFallback.vessels[0])
  })
})

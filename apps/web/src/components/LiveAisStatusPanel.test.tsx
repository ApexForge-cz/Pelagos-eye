import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { LiveAisGapEvent, LiveAisStatusEvent } from '../api/liveAis'
import type { FintrafficAisResponse } from '../api/maritimeLive'

import { LiveAisStatusPanel } from './LiveAisStatusPanel'

afterEach(cleanup)

const status: LiveAisStatusEvent = {
  protocol_version: '1.0',
  event: 'stream.status',
  stream_epoch: 'test-epoch',
  sequence: 1,
  emitted_at: '2026-09-20T12:00:03Z',
  connection_state: 'CONNECTED',
  source_state: 'LIVE',
  cache_age_seconds: null,
  availability: 'AVAILABLE',
  coverage: {
    state: 'COVERED',
    description: 'TEST DATA bounded contract region.',
    bounds: null,
    effective_at: '2026-09-20T12:00:00Z',
  },
  last_observation_at: '2026-09-20T12:00:00Z',
  retry_at: null,
  detail: 'TEST DATA stream connected.',
}

const gap: LiveAisGapEvent = {
  protocol_version: '1.0',
  event: 'stream.gap',
  stream_epoch: 'test-epoch',
  sequence: 2,
  emitted_at: '2026-09-20T12:00:40Z',
  gap_started_at: '2026-09-20T12:00:08Z',
  gap_ended_at: '2026-09-20T12:00:38Z',
  reason: 'provider_disconnect',
  dropped_updates: null,
  replay_available: false,
  detail: 'TEST DATA continuity gap.',
}

describe('LiveAisStatusPanel', () => {
  it('shows honest unavailable state before a worker event exists', () => {
    render(<LiveAisStatusPanel status={null} />)

    expect(screen.getAllByText('DATA UNAVAILABLE')).toHaveLength(3)
    expect(screen.getByText('已断开')).toBeInTheDocument()
    expect(screen.getByText(/WebSocket 连接已断开/)).toBeInTheDocument()
  })

  it('renders connected status and continuity gaps without raw payloads', () => {
    render(<LiveAisStatusPanel status={status} gap={gap} transportConnected />)

    expect(screen.getByText('服务可用')).toBeInTheDocument()
    expect(screen.getByText('已连接')).toBeInTheDocument()
    expect(screen.getByText('LIVE')).toBeInTheDocument()
    expect(screen.getByText('试点覆盖区')).toBeInTheDocument()
    expect(screen.getByText('数据流连续性缺口')).toBeInTheDocument()
    expect(screen.getByText('上游数据流中断')).toBeInTheDocument()
    expect(screen.getByText('需重新拉取完整快照')).toBeInTheDocument()
    expect(screen.queryByText('test-epoch')).not.toBeInTheDocument()
  })

  it('does not present a stale available status after transport disconnects', () => {
    render(<LiveAisStatusPanel status={status} transportConnected={false} />)

    expect(screen.queryByText('服务可用')).not.toBeInTheDocument()
    expect(screen.queryByText('试点覆盖区')).not.toBeInTheDocument()
    expect(screen.getByText('已断开')).toBeInTheDocument()
    expect(screen.getAllByText('DATA UNAVAILABLE')).toHaveLength(3)
  })

  it('presents honest Fintraffic live AIS status when WebSocket is unavailable in static mode', () => {
    const fintrafficLive: FintrafficAisResponse = {
      generated_at: '2026-12-18T03:35:00Z',
      retrieved_at: '2026-12-18T03:35:00Z',
      data_updated_at: '2026-12-18T03:34:30Z',
      source_state: 'LIVE',
      cache_age_seconds: 0,
      attribution_text: 'TEST DATA Fintraffic',
      coverage: 'TEST DATA Baltic',
      warning: 'TEST DATA warning',
      source_urls: ['https://meri.digitraffic.fi/api/ais/v1/locations'],
      total_live_vessels: 643,
      returned_vessels: 400,
      total_port_calls: 190,
      vessels: [],
      port_calls: [],
    }

    render(
      <LiveAisStatusPanel
        status={null}
        transportConnected={false}
        fintrafficFallback={fintrafficLive}
        staticPagesMode
      />,
    )

    expect(screen.getByText('官源实时直连')).toBeInTheDocument()
    expect(screen.getByText('Fintraffic · LIVE')).toBeInTheDocument()
    expect(screen.getByText('LIVE')).toBeInTheDocument()
    expect(screen.getByText('OFFLINE（静态模式）')).toBeInTheDocument()
    expect(screen.queryByText(/WebSocket 连接已断开/)).not.toBeInTheDocument()
  })
})

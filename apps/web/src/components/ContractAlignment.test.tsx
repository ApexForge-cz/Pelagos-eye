import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createInitialLiveAisState, pruneExpiredPositions } from '../api/liveAisState'
import type { SourceStatus } from '../api/status'
import { ErrorBoundary } from './ErrorBoundary'
import { AreaTrendChart } from './HudCharts'
import { LiveAisStatusPanel } from './LiveAisStatusPanel'
import { SourceCard } from './SourceCard'
import { HistoryAnalyticsDrawer, IntelligenceDrawer, RiskCenterDrawer } from './WorkspaceDrawers'

afterEach(cleanup)

describe('frontend-backend contract alignment & safety regressions (TEST DATA)', () => {
  it('maps all four backend redistribution_status values in SourceCard and blocks unsafe URLs', () => {
    const baseSource: SourceStatus = {
      slug: 'test-src',
      display_name: 'TEST DATA Source',
      official_url: 'javascript:alert(1)',
      terms_url: 'https://example.test/terms',
      attribution_text: 'TEST DATA attribution',
      license_identifier: 'CC-BY-4.0',
      redistribution_status: 'allowed',
      state: 'LIVE',
      availability: 'AVAILABLE',
      has_usable_data: true,
      cache_age_seconds: null,
      freshness: {
        age_seconds: 12,
        live_ttl_seconds: 300,
        delayed_ttl_seconds: 900,
        cache_ttl_seconds: 3600,
      },
      latest_run: null,
      latest_usable_run: null,
      latest_version: null,
      quality_issues: [],
    }

    const { rerender } = render(<SourceCard source={baseSource} />)
    expect(screen.getByText('已核验允许公开')).toBeInTheDocument()
    // javascript: official_url must NOT be rendered as an anchor
    expect(screen.queryByRole('link', { name: '官方来源' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: '使用条款' })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    )

    rerender(<SourceCard source={{ ...baseSource, redistribution_status: 'unreviewed' }} />)
    expect(screen.getByText('待合规复核')).toBeInTheDocument()

    rerender(<SourceCard source={{ ...baseSource, redistribution_status: 'prohibited' }} />)
    expect(screen.getByText('禁止公开再分发')).toBeInTheDocument()
  })

  it('translates backend Live AIS stream.gap reasons accurately', () => {
    render(
      <LiveAisStatusPanel
        status={null}
        transportConnected
        gap={{
          protocol_version: '1.0',
          event: 'stream.gap',
          stream_epoch: 'ep-1',
          sequence: 3,
          emitted_at: '2026-12-08T12:00:00Z',
          gap_started_at: '2026-12-08T11:59:00Z',
          gap_ended_at: null,
          reason: 'server_backpressure',
          dropped_updates: 12,
          replay_available: false,
          detail: 'overflow',
        }}
      />,
    )
    expect(screen.getByText('服务端背压缓冲溢出')).toBeInTheDocument()
  })

  it('renders warning severity, insufficient_evidence, western hemisphere coords, and validates geofence bounds', () => {
    const onCreate = vi.fn(async () => {})
    render(
      <RiskCenterDrawer
        riskData={{
          engine_version: 'risk-rules-v1.0',
          generated_at: '2026-12-08T00:00:00Z',
          total_indicators: 1,
          counts_by_rule: { ais_high_speed_observation: 1 },
          counts_by_severity: { warning: 1 },
          counts_by_review_status: { open: 1 },
          indicators: [
            {
              indicator_id: 'ind-1',
              rule_id: 'ais_high_speed_observation',
              rule_version: 'v1.0',
              severity: 'warning',
              title: 'TEST DATA Speed',
              summary: 'TEST DATA summary',
              observed_at: '2026-12-08T00:00:00Z',
              window_start: '2026-12-08T00:00:00Z',
              window_end: '2026-12-08T00:00:00Z',
              longitude: -90,
              latitude: 29,
              source_slug: 'noaa-marinecadastre-ais',
              source_state: 'CACHED',
              content_label: 'DERIVED',
              evidence: { sog_knots: 21.5, circular_delta_deg: 75 },
              disclaimer: 'TEST DATA',
              review_status: 'open',
              review_note: null,
              reviewed_by: null,
              review_updated_at: null,
            },
          ],
        }}
        geofences={[]}
        onReview={async () => {}}
        onCreateGeofence={onCreate}
        onDeleteGeofence={async () => {}}
        onFocusCoordinate={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText('预警复核')).toBeInTheDocument()
    expect(screen.getByText(/航速 \(kt\)/)).toBeInTheDocument()
    expect(screen.getByText(/航向变化 \(°\)/)).toBeInTheDocument()

    // Submit invalid inverted longitude bounds -> rejected client-side without calling onCreate
    fireEvent.change(screen.getByLabelText('西经'), { target: { value: '120' } })
    fireEvent.change(screen.getByLabelText('东经'), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: /创建围栏/ }))
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('-180 ≤ 西经 < 东经 ≤ 180')

    cleanup()

    render(
      <IntelligenceDrawer
        presets={[]}
        loading={false}
        brief={{
          brief_id: 'b-1',
          algorithm_version: 'intel-v1',
          content_label: 'DERIVED',
          generated_at: '2026-12-08T00:00:00Z',
          topic: 'overview',
          region_label: 'TEST REGION',
          min_longitude: -91,
          min_latitude: 28,
          max_longitude: -89,
          max_latitude: 30,
          grounding_status: 'insufficient_evidence',
          summary: 'Refused due to offline sources',
          refusal_or_caveat: 'Refused',
          findings: [
            {
              finding_id: 'f-1',
              domain: 'coverage',
              statement: 'No coverage',
              content_label: 'NO COVERAGE',
              source_state: 'OFFLINE',
              confidence: 'limited',
              evidence_refs: [],
            },
          ],
          coverage_matrix: [],
          disclaimer: 'TEST DATA',
        }}
        onGenerate={async () => {}}
        onFocusCoordinate={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText('证据不足已拒答')).toBeInTheDocument()
    expect(screen.getByText('置信度：有限')).toBeInTheDocument()

    cleanup()

    render(
      <HistoryAnalyticsDrawer
        summary={{
          generated_at: '2026-12-08T00:00:00Z',
          content_label: 'DERIVED',
          algorithm_version: 'v1',
          coverage_status: 'NO COVERAGE',
          coverage_note: 'Outside U.S. waters',
          coverage: {
            region: 'U.S. waters',
            is_global: false,
            min_longitude: -91,
            min_latitude: 28,
            max_longitude: -89,
            max_latitude: 30,
            earliest_at: '2024-01-14T00:00:00Z',
            latest_at: '2024-01-14T01:00:00Z',
            stored_positions: 0,
            stored_vessels: 0,
          },
          bucket_minutes: 2,
          total_positions: 0,
          unique_vessels: 0,
          missing_sog_count: 0,
          missing_sog_rate: null,
          mean_sog_knots: null,
          max_sog_knots: null,
          denominator_description: 'TEST DATA',
          buckets: [],
          vessel_types: [],
          provenance: {
            source_slug: 'noaa-marinecadastre-ais',
            source_display_name: 'MarineCadastre',
            source_url: 'https://example.test/ais',
            attribution_text: 'NOAA',
            data_version: '2024',
            schema_version: 'v1',
            published_at: null,
            retrieved_at: '2026-12-08T00:00:00Z',
            ingested_at: '2026-12-08T00:00:00Z',
            source_state: 'CACHED',
            cache_age_seconds: 60,
          },
        }}
        tracks={null}
        corridors={{
          generated_at: '2026-12-08T00:00:00Z',
          content_label: 'DERIVED',
          algorithm_version: 'v1',
          coverage_status: 'COVERED',
          coverage_note: 'U.S. waters',
          coverage: {
            region: 'U.S. waters',
            is_global: false,
            min_longitude: -91,
            min_latitude: 28,
            max_longitude: -89,
            max_latitude: 30,
            earliest_at: '2024-01-14T00:00:00Z',
            latest_at: '2024-01-14T01:00:00Z',
            stored_positions: 1,
            stored_vessels: 1,
          },
          grid_resolution_deg: 0.15,
          total_positions: 1,
          cells: [
            {
              cell_id: 'c-1',
              center_longitude: -90.25,
              center_latitude: -12.5,
              min_longitude: -90.3,
              min_latitude: -12.6,
              max_longitude: -90.2,
              max_latitude: -12.4,
              position_count: 5,
              unique_vessels: 2,
              mean_sog_knots: 10,
              density_share: 1,
            },
          ],
          provenance: {
            source_slug: 'noaa-marinecadastre-ais',
            source_display_name: 'MarineCadastre',
            source_url: 'https://example.test/ais',
            attribution_text: 'NOAA',
            data_version: '2024',
            schema_version: 'v1',
            published_at: null,
            retrieved_at: '2026-12-08T00:00:00Z',
            ingested_at: '2026-12-08T00:00:00Z',
            source_state: 'CACHED',
            cache_age_seconds: 60,
          },
        }}
        playbackIso={null}
        onPlaybackChange={() => {}}
        onFocusCoordinate={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByText(/NO COVERAGE · Outside U\.S\. waters/)).toBeInTheDocument()
    expect(screen.getByText('12.50°S, 90.25°W')).toBeInTheDocument()
  })

  it('gives AreaTrendChart unique SVG gradient IDs for Chinese labels and handles negative values', () => {
    const { container } = render(
      <div>
        <AreaTrendChart
          ariaLabel="全球气温趋势"
          unit="°C"
          points={[
            { label: '00:00', value: -4.5 },
            { label: '01:00', value: 2.0 },
          ]}
        />
        <AreaTrendChart
          ariaLabel="震级趋势"
          unit="M"
          points={[
            { label: '00:00', value: -0.5 },
            { label: '01:00', value: 1.5 },
          ]}
        />
      </div>,
    )
    const grads = [...container.querySelectorAll('linearGradient')].map((el) => el.id)
    expect(grads).toHaveLength(2)
    expect(grads[0]).not.toBe(grads[1])
    // Negative ticks must appear instead of clipping below 0
    expect(screen.getByText('-4.5')).toBeInTheDocument()
  })

  it('prunes expired Live AIS observations and isolates render errors in ErrorBoundary', () => {
    const now = Date.parse('2026-12-08T12:10:00Z')
    const base = createInitialLiveAisState()
    const populated = {
      ...base,
      positions: {
        stale: {
          observation_id: 'o1',
          mmsi: '111111111',
          observed_at: '2026-12-08T12:00:00Z',
          longitude: 25,
          latitude: 60,
          speed_over_ground_knots: 10,
          course_over_ground_deg: 90,
          true_heading_deg: 90,
          navigational_status_code: 0,
          quality_flags: [],
          provenance: {
            source_slug: 'pelyr-ais',
            source_url: 'https://example.test',
            attribution_text: 'TEST',
            data_version: '1',
            schema_version: '1',
            provider_message_type: 'pos',
            source_event_id: null,
            ingested_at: '2026-12-08T12:00:00Z',
            normalized_at: '2026-12-08T12:00:00Z',
            source_state: 'LIVE' as const,
            cache_age_seconds: null,
          },
        },
        fresh: {
          observation_id: 'o2',
          mmsi: '222222222',
          observed_at: '2026-12-08T12:09:30Z',
          longitude: 25,
          latitude: 60,
          speed_over_ground_knots: 10,
          course_over_ground_deg: 90,
          true_heading_deg: 90,
          navigational_status_code: 0,
          quality_flags: [],
          provenance: {
            source_slug: 'pelyr-ais',
            source_url: 'https://example.test',
            attribution_text: 'TEST',
            data_version: '1',
            schema_version: '1',
            provider_message_type: 'pos',
            source_event_id: null,
            ingested_at: '2026-12-08T12:09:30Z',
            normalized_at: '2026-12-08T12:09:30Z',
            source_state: 'LIVE' as const,
            cache_age_seconds: null,
          },
        },
      },
    }
    const pruned = pruneExpiredPositions(populated, now, 300_000)
    expect(Object.keys(pruned.positions)).toEqual(['fresh'])

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Crasher(): never {
      throw new Error('TEST DATA WebGL boom')
    }
    const onFallback = vi.fn()
    render(
      <ErrorBoundary fallbackActionLabel="切换 2D" onFallbackAction={onFallback}>
        <Crasher />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('TEST DATA WebGL boom')
    fireEvent.click(screen.getByRole('button', { name: '切换 2D' }))
    expect(onFallback).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })
})

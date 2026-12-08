import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DataProvenanceDrawer,
  HistoryAnalyticsDrawer,
  IntelligenceDrawer,
  RiskCenterDrawer,
} from './WorkspaceDrawers'

afterEach(() => {
  cleanup()
})

const NOW = '2026-09-20T12:00:00Z'

describe('Phase 5-8 Workspace Drawers', () => {
  it('renders U.S.-water historical analytics with compare mode and DERIVED badge', () => {
    const focus = vi.fn()
    render(
      <HistoryAnalyticsDrawer
        summary={{
          generated_at: NOW,
          content_label: 'DERIVED',
          algorithm_version: 'history-traffic-summary-v1',
          coverage_status: 'COVERED',
          coverage_note: 'U.S. waters',
          coverage: {
            region: 'U.S. waters (TEST DATA)',
            is_global: false,
            min_longitude: -91,
            min_latitude: 28,
            max_longitude: -89,
            max_latitude: 30,
            earliest_at: '2024-01-14T00:00:00Z',
            latest_at: '2024-01-14T00:12:00Z',
            stored_positions: 5000,
            stored_vessels: 804,
          },
          bucket_minutes: 2,
          total_positions: 5000,
          unique_vessels: 804,
          missing_sog_count: 10,
          missing_sog_rate: 0.002,
          mean_sog_knots: 6.4,
          max_sog_knots: 21.3,
          denominator_description: 'TEST DATA denominator',
          buckets: [
            {
              bucket_start: '2024-01-14T00:00:00Z',
              bucket_end: '2024-01-14T00:02:00Z',
              position_count: 800,
              unique_vessels: 300,
              mean_sog_knots: 6.1,
            },
            {
              bucket_start: '2024-01-14T00:02:00Z',
              bucket_end: '2024-01-14T00:04:00Z',
              position_count: 950,
              unique_vessels: 340,
              mean_sog_knots: 6.8,
            },
          ],
          vessel_types: [],
          provenance: {
            source_slug: 'noaa-marinecadastre-ais',
            source_display_name: 'TEST DATA NOAA',
            source_url: 'https://example.test/ais',
            attribution_text: 'TEST DATA',
            data_version: '2024-01-14',
            schema_version: 'v1',
            published_at: NOW,
            retrieved_at: NOW,
            ingested_at: NOW,
            source_state: 'CACHED',
            cache_age_seconds: 120,
          },
        }}
        tracks={null}
        corridors={null}
        playbackIso="2024-01-14T00:12:00Z"
        onPlaybackChange={vi.fn()}
        onFocusCoordinate={focus}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/绝不宣称全球历史覆盖/)).toBeInTheDocument()
    expect(screen.getByText('+150')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '定位美国墨西哥湾' }))
    expect(focus).toHaveBeenCalledWith(-90, 29, '美湾历史归档')
  })

  it('allows human review actions and geofence management in Risk Center', () => {
    const onReview = vi.fn().mockResolvedValue(undefined)
    const onFocus = vi.fn()
    render(
      <RiskCenterDrawer
        riskData={{
          engine_version: 'risk-rules-v1.0',
          generated_at: NOW,
          total_indicators: 1,
          counts_by_rule: { seismic_port_proximity: 1 },
          counts_by_severity: { elevated: 1 },
          counts_by_review_status: { open: 1 },
          indicators: [
            {
              indicator_id: 'ind-1',
              rule_id: 'seismic_port_proximity',
              rule_version: 'v1.0',
              severity: 'elevated',
              title: 'M4.7 earthquake near TEST Port',
              summary: 'TEST DATA geodesic distance 42.5 km',
              observed_at: NOW,
              window_start: NOW,
              window_end: NOW,
              longitude: 140.0,
              latitude: 35.0,
              source_slug: 'usgs-earthquakes',
              source_state: 'LIVE',
              content_label: 'DERIVED',
              evidence: { geodesic_distance_km: 42.5 },
              disclaimer: 'Review only',
              review_status: 'open',
              review_note: null,
              reviewed_by: null,
              review_updated_at: null,
            },
          ],
        }}
        geofences={[]}
        onReview={onReview}
        onCreateGeofence={vi.fn().mockResolvedValue(undefined)}
        onDeleteGeofence={vi.fn().mockResolvedValue(undefined)}
        onFocusCoordinate={onFocus}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/不构成意图认定/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /确认已阅/ }))
    expect(onReview).toHaveBeenCalledWith(
      expect.objectContaining({ indicator_id: 'ind-1' }),
      'acknowledged',
    )
    fireEvent.click(screen.getByRole('button', { name: /定位地图/ }))
    expect(onFocus).toHaveBeenCalledWith(140, 35, 'M4.7 earthquake near TEST Port')
  })

  it('surfaces grounding status, caveats, and clickable evidence refs in Intelligence view', () => {
    const onFocus = vi.fn()
    render(
      <IntelligenceDrawer
        presets={[]}
        brief={{
          brief_id: 'brief-1',
          algorithm_version: 'evidence-assembler-v1.0',
          content_label: 'DERIVED',
          generated_at: NOW,
          topic: 'overview',
          region_label: 'East Asia',
          min_longitude: 105,
          min_latitude: 15,
          max_longitude: 146,
          max_latitude: 45,
          grounding_status: 'partial_coverage',
          summary: 'Grounded partial brief.',
          refusal_or_caveat: 'NO COVERAGE for historical AIS in East Asia.',
          findings: [
            {
              finding_id: 'f1',
              domain: 'ports',
              statement: '120 geocoded public ports in region.',
              content_label: 'OBSERVED',
              source_state: 'LIVE',
              confidence: 'high',
              evidence_refs: [
                {
                  entity_type: 'port',
                  entity_id: 'p1',
                  label: 'Shanghai (CNSHA)',
                  source_slug: 'unece-unlocode',
                  observed_at: NOW,
                  longitude: 121.47,
                  latitude: 31.23,
                },
              ],
            },
          ],
          coverage_matrix: [],
          disclaimer: 'Analytical brief only.',
        }}
        loading={false}
        onGenerate={vi.fn().mockResolvedValue(undefined)}
        onFocusCoordinate={onFocus}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/NO COVERAGE for historical AIS/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Shanghai \(CNSHA\)/ }))
    expect(onFocus).toHaveBeenCalledWith(121.47, 31.23, 'Shanghai (CNSHA)')
  })

  it('renders unified multi-domain live feed health matrix in DataProvenanceDrawer', () => {
    render(
      <DataProvenanceDrawer
        status={null}
        runs={null}
        liveFeeds={[
          {
            id: 'celestrak',
            name: 'CelesTrak NORAD 在轨卫星 (TEST DATA)',
            domain: '近地空间',
            state: 'LIVE',
            contentLabel: 'MODEL DATA',
            countText: '10 颗航天器',
            cacheAgeSec: 45,
            coverage: '全球 LEO 轨道',
          },
          {
            id: 'ndbc',
            name: 'NOAA NDBC 实体浮标 (TEST DATA)',
            domain: '海洋实测',
            state: 'OFFLINE',
            contentLabel: '物理实测',
            countText: 'OFFLINE',
            cacheAgeSec: null,
            coverage: '全球海洋浮标网',
          },
        ]}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/全链路空天海地实时官源健康矩阵（1 \/ 2 路活跃）/)).toBeInTheDocument()
    expect(screen.getByText('CelesTrak NORAD 在轨卫星 (TEST DATA)')).toBeInTheDocument()
    expect(screen.getByText('45s')).toBeInTheDocument()
  })
})

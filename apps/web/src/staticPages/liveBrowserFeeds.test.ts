import { describe, expect, it } from 'vitest'

import {
  buildVesselMetaMap,
  parseFintrafficLocationsPayload,
  parseFintrafficPortCalls,
  parseNoaaAuroraPayload,
} from './liveBrowserFeeds'

describe('liveBrowserFeeds (TEST DATA)', () => {
  it('parses Fintraffic live locations, joins vessel metadata, deduplicates, and prioritizes moving named vessels', () => {
    const metaMap = buildVesselMetaMap([
      {
        mmsi: 230111111,
        name: 'TEST DATA BALTIC QUEEN',
        imo: 9443255,
        callSign: 'OJAA',
        shipType: 69,
        destination: 'HELSINKI',
        draught: 68,
      },
      {
        mmsi: 230222222,
        name: 'TEST DATA ANCHORED BARGE',
        shipType: 70,
        destination: 'TALLINN',
      },
    ])
    const portCalls = parseFintrafficPortCalls({
      portCalls: [
        {
          portCallId: 101,
          mmsi: 230111111,
          imoLloyds: 9443255,
          vesselName: 'TEST DATA BALTIC QUEEN',
          nationality: 'FI',
          portToVisit: 'FIHEL',
          prevPort: 'EETLL',
          nextPort: 'SESTK',
          portCallTimestamp: '2026-12-18T03:00:00Z',
          arrivalWithCargo: false,
        },
      ],
    })

    const result = parseFintrafficLocationsPayload(
      {
        dataUpdatedTime: '2026-12-18T03:30:00Z',
        features: [
          {
            mmsi: 230222222,
            geometry: { type: 'Point', coordinates: [24.8, 59.9] },
            properties: {
              mmsi: 230222222,
              sog: 0.0,
              cog: 120,
              heading: 511,
              navStat: 1,
              timestampExternal: 1797564000000,
            },
          },
          {
            // Older duplicate for 230111111 should be ignored
            mmsi: 230111111,
            geometry: { type: 'Point', coordinates: [24.9, 60.0] },
            properties: {
              mmsi: 230111111,
              sog: 11.0,
              cog: 30,
              heading: 31,
              navStat: 0,
              timestampExternal: 1797563000000,
            },
          },
          {
            // Newer position for 230111111 should win and sort first
            mmsi: 230111111,
            geometry: { type: 'Point', coordinates: [24.95, 60.15] },
            properties: {
              mmsi: 230111111,
              sog: 18.4,
              cog: 45.2,
              heading: 44,
              navStat: 0,
              timestampExternal: 1797564600000,
            },
          },
          {
            // Out-of-range latitude must be dropped
            mmsi: 230999999,
            geometry: { type: 'Point', coordinates: [25.0, 95.0] },
            properties: { mmsi: 230999999, sog: 10.0 },
          },
        ],
      },
      metaMap,
      portCalls,
      '2026-12-18T03:35:00Z',
      400,
    )

    expect(result).not.toBeNull()
    expect(result!.source_state).toBe('LIVE')
    expect(result!.cache_age_seconds).toBe(0)
    expect(result!.total_live_vessels).toBe(2)
    expect(result!.total_port_calls).toBe(1)
    expect(result!.vessels[0].mmsi).toBe('230111111')
    expect(result!.vessels[0].name).toBe('TEST DATA BALTIC QUEEN')
    expect(result!.vessels[0].ship_type_label).toBe('Passenger / Ferry')
    expect(result!.vessels[0].draught_m).toBe(6.8)
    expect(result!.vessels[0].sog_kn).toBe(18.4)
    expect(result!.vessels[0].latitude).toBe(60.15)
    expect(result!.vessels[1].mmsi).toBe('230222222')
    expect(result!.vessels[1].heading_deg).toBeNull()
  })

  it('parses NOAA SWPC OVATION aurora coordinates and Kp storm scale with MODEL DATA label', () => {
    const parsed = parseNoaaAuroraPayload(
      {
        'Observation Time': '2026-12-18T03:20:00Z',
        'Forecast Time': '2026-12-18T04:05:00Z',
        coordinates: [
          [20, 68, 45],
          [350, 70, 62],
          [180, -66, 38],
          [10, 20, 90], // below |lat| >= 42 -> filtered out
          [10, 70, 3], // below prob >= 6 -> filtered out
        ],
      },
      [
        { time_tag: '2026-12-18T03:19:00', estimated_kp: 4.33 },
        { time_tag: '2026-12-18T03:20:00', estimated_kp: 5.67 },
      ],
      '2026-12-18T03:35:00Z',
    )

    expect(parsed).not.toBeNull()
    expect(parsed!.content_label).toBe('MODEL DATA')
    expect(parsed!.source_state).toBe('LIVE')
    expect(parsed!.kp_index).toBe(5.67)
    expect(parsed!.storm_scale).toBe('G1')
    expect(parsed!.max_probability_north).toBe(62)
    expect(parsed!.max_probability_south).toBe(38)
    expect(parsed!.total_points).toBe(3)
    expect(parsed!.points.find((p) => p.longitude === -10)?.probability).toBe(62)
  })
})

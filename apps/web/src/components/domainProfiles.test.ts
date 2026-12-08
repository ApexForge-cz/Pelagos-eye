import { describe, expect, it } from 'vitest'

import { getAircraftProfile } from './aviationProfiles'
import {
  decodeUnLocodeFunctions,
  getCorridorProfile,
  getEarthquakeAssessment,
  getHazardProfile,
  getSatelliteProfile,
  getSeaWeatherAssessment,
  getShipTypeProfile,
  getSubmarineCableProfile,
} from './domainProfiles'

describe('domainProfiles (TEST DATA)', () => {
  it('returns authoritative mission profiles for Tiangong, ISS, and Sentinel-3 satellites', () => {
    const css = getSatelliteProfile({
      norad_id: 48274,
      object_name: 'CSS (TIANHE)',
      display_name: '中国天宫空间站 · 天和核心舱',
      object_id: '2021-035A',
      category: 'station',
      epoch: '2026-12-08T00:00:00Z',
      latitude: 30,
      longitude: 120,
      altitude_km: 395,
      velocity_kms: 7.67,
      inclination_deg: 41.47,
      period_minutes: 92.3,
      mean_motion_rev_day: 15.6,
      orbit_points: [],
    })
    expect(css.operator).toContain('CMSA')
    expect(css.summary).toContain('天和核心舱')

    const iss = getSatelliteProfile({
      norad_id: 25544,
      object_name: 'ISS (ZARYA)',
      display_name: '国际空间站 (ISS)',
      object_id: '1998-067A',
      category: 'station',
      epoch: '2026-12-08T00:00:00Z',
      latitude: 10,
      longitude: 20,
      altitude_km: 420,
      velocity_kms: 7.66,
      inclination_deg: 51.64,
      period_minutes: 92.9,
      mean_motion_rev_day: 15.5,
      orbit_points: [],
    })
    expect(iss.operator).toContain('NASA')
    expect(iss.launchInfo).toContain('1998')
    expect(iss.summary).toContain('2000')
  })

  it('decodes UN/LOCODE functions, Beaufort sea weather, and earthquake depth classes', () => {
    expect(decodeUnLocodeFunctions('1--4----')).toContain('海港')
    expect(decodeUnLocodeFunctions('1--4----')).toContain('航空机场')

    const eq = getEarthquakeAssessment(5.2, 42)
    expect(eq.depthClass).toContain('浅源')
    expect(eq.magnitudeClass).toContain('中强')

    const wx = getSeaWeatherAssessment(29, 3.8)
    expect(wx.beaufort).toContain('7 级')
    expect(wx.seaState).toContain('5 级大浪')
  })

  it('provides concise Chinese context for cables, corridors, aircraft, ships, and hazards', () => {
    const cab = getSubmarineCableProfile({
      cable_id: '2africa',
      name: '2Africa',
      color: '#f97316',
      length_km_est: 45000,
      segments: [
        [
          { latitude: 50, longitude: 0 },
          { latitude: -34, longitude: 18 },
        ],
      ],
    })
    expect(cab.officialUrl).toBe('https://www.submarinecablemap.com/submarine-cable/2africa')
    expect(cab.summary).toContain('非洲')

    expect(getCorridorProfile('asia-europe-suez').summary).toContain('苏伊士运河')
    expect(getAircraftProfile('A388', 38000, 0).modelDesc).toContain('空客 A380-800')
    expect(getAircraftProfile('A388', 38000, 0).flightPhase).toContain('高空平飞巡航')
    expect(getShipTypeProfile('Passenger / Ferry')).toContain('客轮')
    expect(getShipTypeProfile('High-speed craft')).toContain('高速客船')
    expect(getShipTypeProfile('Passenger')).toContain('客轮')
    expect(getHazardProfile('TC', 'Orange')).toContain('热带气旋')
  })
})

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { MultiDomainInspector } from './MultiDomainInspector'

afterEach(cleanup)

describe('MultiDomainInspector (TEST DATA)', () => {
  it('renders isolated live flight telemetry and route endpoints without mixing maritime terms', () => {
    const onFocus = vi.fn()
    render(
      <MultiDomainInspector
        selection={{
          kind: 'flight',
          sourceState: 'LIVE',
          attribution: 'TEST DATA adsb.lol + adsbdb.com',
          coverage: '9 international hub sectors',
          flight: {
            icao_hex: '896ABC',
            callsign: 'UAE5V',
            registration: 'A6-EUX',
            aircraft_type: 'A388',
            hub_id: 'dubai',
            hub_name: 'Dubai',
            latitude: 26.2,
            longitude: 54.1,
            altitude_ft: 39000,
            altitude_m: 11887,
            ground_speed_kn: 585,
            track_deg: 112,
            vertical_rate_fpm: 0,
            squawk: '1200',
            seen_seconds: 0.6,
            route: {
              callsign_iata: 'EK202',
              airline_name: 'Emirates',
              airline_iata: 'EK',
              airline_icao: 'UAE',
              origin_iata: 'JFK',
              origin_icao: 'KJFK',
              origin_name: 'John F Kennedy Intl',
              origin_country: 'United States',
              origin_latitude: 40.64,
              origin_longitude: -73.78,
              destination_iata: 'DXB',
              destination_icao: 'OMDB',
              destination_name: 'Dubai Intl',
              destination_country: 'UAE',
              destination_latitude: 25.25,
              destination_longitude: 55.36,
            },
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText(/独立航空图层/)).toBeInTheDocument()
    expect(screen.getByText(/UAE5V/)).toBeInTheDocument()
    expect(screen.getByText('JFK')).toBeInTheDocument()
    expect(screen.getByText('DXB')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '定位飞机位置' }))
    expect(onFocus).toHaveBeenCalledWith(54.1, 26.2, 'UAE5V', 2.05)
  })

  it('renders GDACS tropical cyclone details and maritime corridor provenance', () => {
    const onFocus = vi.fn()
    const { rerender } = render(
      <MultiDomainInspector
        selection={{
          kind: 'hazard',
          sourceState: 'LIVE',
          attribution: 'TEST DATA GDACS',
          hazard: {
            event_uid: 'gdacs:TC:1001353',
            event_type: 'TC',
            event_type_label: 'Tropical Cyclone',
            event_id: 1001353,
            episode_id: 23,
            name: 'Tropical Cyclone BERTRAND-27',
            alert_level: 'Orange',
            alert_score: 2,
            country: null,
            latitude: -6.2,
            longitude: 82.3,
            from_date: '2026-12-03T06:00:00',
            to_date: '2026-12-08T00:00:00',
            severity_value: 243,
            severity_unit: 'km/h',
            severity_text: 'Intense Tropical Cyclone (243 km/h)',
            description: null,
            report_url: 'https://www.gdacs.org/report.aspx?eventid=1001353',
            track_points: [],
            impact_polygon: [],
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText(/BERTRAND-27/)).toBeInTheDocument()
    expect(screen.getByText('橙色预警')).toBeInTheDocument()

    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'corridor',
          weatherState: 'LIVE',
          attribution: 'TEST DATA UN/LOCODE + Open-Meteo',
          corridor: {
            corridor_id: 'asia-europe-suez',
            name: '亚欧苏伊士黄金航道',
            region: '印度洋 / 地中海',
            origin_locode: 'SGSIN',
            origin_name: '新加坡港',
            destination_locode: 'NLRTM',
            destination_name: '鹿特丹港',
            chokepoints: ['马六甲海峡', '苏伊士运河'],
            distance_nm: 8250,
            waypoints: [
              { latitude: 1.26, longitude: 103.82 },
              { latitude: 51.92, longitude: 4.48 },
            ],
            nearest_station_name: '马六甲海峡',
            wind_speed_kn: 14,
            wave_height_m: 1.4,
            ocean_current_velocity_kmh: 1.8,
            sea_state_summary: '风 14 kt · 浪 1.4 m',
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText(/全球参考海运走廊/)).toBeInTheDocument()
    expect(screen.getByText('MODEL DATA')).toBeInTheDocument()
    expect(screen.getByText(/8,250/)).toBeInTheDocument()
  })

  it('renders live satellite ephemeris, real single-ship voyages, and submarine cables', () => {
    const onFocus = vi.fn()
    const { rerender } = render(
      <MultiDomainInspector
        selection={{
          kind: 'satellite',
          sourceState: 'LIVE',
          attribution: 'TEST DATA CelesTrak NORAD GP',
          satellite: {
            norad_id: 48274,
            object_name: 'CSS (TIANHE)',
            display_name: '中国天宫空间站 (CSS)',
            object_id: '2021-035A',
            category: 'station',
            epoch: '2026-12-08T00:00:00Z',
            latitude: 31.2,
            longitude: 121.4,
            altitude_km: 392.4,
            velocity_kms: 7.67,
            inclination_deg: 41.47,
            period_minutes: 92.4,
            mean_motion_rev_day: 15.58,
            orbit_points: [],
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText('中国天宫空间站 (CSS)')).toBeInTheDocument()
    expect(screen.getByText('MODEL DATA')).toBeInTheDocument()
    expect(screen.getByText(/NORAD #48274/)).toBeInTheDocument()
    expect(screen.getByText(/中国载人航天工程办公室/)).toBeInTheDocument()
    expect(screen.getByText(/天和核心舱与问天/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '全景定位航天器' }))
    expect(onFocus).toHaveBeenCalledWith(121.4, 31.2, '中国天宫空间站 (CSS)', 3.28)

    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'voyage',
          sourceState: 'LIVE',
          attribution: 'TEST DATA Fintraffic + UN/LOCODE',
          voyage: {
            voyage_id: 'ft-voy-1',
            vessel_name: 'FINNECO III',
            mmsi: '230690000',
            imo: 9856854,
            nationality: 'FI',
            ship_type_label: 'Cargo',
            sog_kn: 16.4,
            cog_deg: 65,
            live_latitude: 59.82,
            live_longitude: 23.41,
            port_call_timestamp: '2026-12-08T02:00:00Z',
            stops: [
              {
                un_locode: 'BEANR',
                name: 'Antwerpen',
                country_code: 'BE',
                latitude: 51.22,
                longitude: 4.4,
                role: 'previous',
              },
              {
                un_locode: 'FIHEL',
                name: 'Helsinki',
                country_code: 'FI',
                latitude: 60.16,
                longitude: 24.95,
                role: 'visiting',
              },
            ],
            waypoints: [
              { latitude: 51.22, longitude: 4.4 },
              { latitude: 60.16, longitude: 24.95 },
            ],
            distance_nm: 1020,
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText('FINNECO III')).toBeInTheDocument()
    expect(screen.getByText('BEANR')).toBeInTheDocument()
    expect(screen.getByText('FIHEL')).toBeInTheDocument()
    expect(screen.getByText(/DERIVED · 单船真实挂靠航次/)).toBeInTheDocument()

    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'cable',
          sourceState: 'LIVE',
          attribution: 'TEST DATA TeleGeography',
          cable: {
            cable_id: 'sea-me-we-5',
            name: 'SEA-ME-WE 5',
            color: '#f97316',
            length_km_est: 20000,
            segments: [
              [
                { latitude: 1.26, longitude: 103.82 },
                { latitude: 30.0, longitude: 32.5 },
              ],
            ],
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )

    expect(screen.getByText('SEA-ME-WE 5')).toBeInTheDocument()
    expect(screen.getByText(/20,000 公里/)).toBeInTheDocument()
  })

  it('renders NASA EONET natural events, NOAA NDBC physical buoys, and NOAA SWPC aurora cards', () => {
    const onFocus = vi.fn()
    const { rerender } = render(
      <MultiDomainInspector
        selection={{
          kind: 'eonet',
          sourceState: 'LIVE',
          attribution: 'TEST DATA NASA EONET',
          event: {
            event_id: 'EONET_ICE_1',
            title: 'Iceberg A23a',
            category_id: 'seaLakeIce',
            category_title: 'Sea and Lake Ice',
            latitude: -57.9,
            longitude: -43.2,
            latest_date: '2026-12-08T00:00:00Z',
            magnitude_value: 3200,
            magnitude_unit: 'NM^2',
            source_url: 'https://example.test/ice',
            eonet_link: null,
            track_points: [
              { latitude: -58.5, longitude: -45.0, date: '2026-12-05T00:00:00Z' },
              { latitude: -57.9, longitude: -43.2, date: '2026-12-08T00:00:00Z' },
            ],
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )
    expect(screen.getByText('Iceberg A23a')).toBeInTheDocument()
    expect(screen.getByText(/巨型冰山/)).toBeInTheDocument()

    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'buoy',
          sourceState: 'LIVE',
          attribution: 'TEST DATA NOAA NDBC',
          buoy: {
            station_id: '46001',
            latitude: 56.304,
            longitude: -148.021,
            observed_at: '2026-12-08T08:40:00Z',
            wind_direction_deg: 270,
            wind_speed_kn: 19.4,
            wind_gust_kn: 25.3,
            wave_height_m: 3.2,
            dominant_wave_period_s: 11.0,
            pressure_hpa: 1004.5,
            air_temp_c: 4.1,
            water_temp_c: 6.8,
            station_url: 'https://www.ndbc.noaa.gov/station_page.php?station=46001',
          },
          globalGrid: null,
        }}
        onFocusCoordinate={onFocus}
      />,
    )
    expect(screen.getByText('海洋浮标站 #46001')).toBeInTheDocument()
    expect(screen.getByText(/3.20 米/)).toBeInTheDocument()

    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'aurora',
          aurora: {
            generated_at: '2026-12-08T09:00:00Z',
            retrieved_at: '2026-12-08T09:00:00Z',
            observation_time: '2026-12-08T09:00:00Z',
            forecast_time: '2026-12-08T09:45:00Z',
            content_label: 'MODEL DATA',
            source_state: 'LIVE',
            cache_age_seconds: 0,
            attribution_text: 'TEST DATA NOAA SWPC',
            warning: 'MODEL DATA',
            source_urls: [],
            kp_index: 5.33,
            kp_observed_at: '2026-12-08T09:00:00Z',
            storm_scale: 'G1',
            max_probability_north: 45,
            max_probability_south: 32,
            total_points: 800,
            points: [],
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )
    expect(screen.getByText('南北极实时极光监测')).toBeInTheDocument()
    expect(screen.getByText(/G1 弱地磁暴/)).toBeInTheDocument()
  })

  it('renders two-point great-circle route plan and 24h satellite pass predictor cards', () => {
    const onFocus = vi.fn()
    const onSelectPass = vi.fn()
    const { rerender } = render(
      <MultiDomainInspector
        selection={{
          kind: 'route',
          plan: {
            generated_at: '2026-12-08T09:00:00Z',
            content_label: 'DERIVED',
            weather_source_state: 'LIVE',
            from_label: 'Shanghai (CNSHA)',
            to_label: 'Singapore (SGSIN)',
            from_latitude: 31.23,
            from_longitude: 121.47,
            to_latitude: 1.26,
            to_longitude: 103.82,
            distance_nm: 2050,
            distance_km: 3796,
            initial_bearing_deg: 214,
            requested_speed_kn: 18,
            eta_estimates: [
              { label: '经济散货 (14 kt)', speed_kn: 14, hours: 146.4, days: 6.1 },
              { label: '标准集装箱 (18 kt)', speed_kn: 18, hours: 113.9, days: 4.7 },
              { label: '高速班轮 (22 kt)', speed_kn: 22, hours: 93.2, days: 3.9 },
            ],
            max_wind_kn: 21.5,
            max_wave_m: 2.3,
            max_current_kmh: 1.9,
            min_temp_c: 12,
            max_temp_c: 29,
            nearby_cable_names: ['APG (TEST DATA)'],
            nearby_hazards: [],
            waypoints: [
              { latitude: 31.23, longitude: 121.47, cumulative_nm: 0 },
              { latitude: 1.26, longitude: 103.82, cumulative_nm: 2050 },
            ],
            attribution_text: 'TEST DATA',
            warning: 'DERIVED',
          },
        }}
        onFocusCoordinate={onFocus}
      />,
    )
    expect(screen.getByText(/2,050 NM/)).toBeInTheDocument()
    expect(screen.getByText(/APG \(TEST DATA\)/)).toBeInTheDocument()

    const passObj = {
      norad_id: 48274,
      object_name: 'CSS (TIANHE)',
      display_name: '中国天宫空间站 · 天和核心舱',
      category: 'station' as const,
      rise_at: '2026-12-08T11:20:00Z',
      max_elevation_at: '2026-12-08T11:24:00Z',
      set_at: '2026-12-08T11:28:00Z',
      duration_seconds: 480,
      max_elevation_deg: 64.2,
      min_slant_range_km: 430.5,
      arc_points: [{ latitude: 31.2, longitude: 121.4, altitude_km: 396 }],
    }
    rerender(
      <MultiDomainInspector
        selection={{
          kind: 'passes',
          label: '上海港 (CNSHA)',
          activePassIndex: 0,
          snapshot: {
            generated_at: '2026-12-08T09:00:00Z',
            retrieved_at: '2026-12-08T09:00:00Z',
            observer_latitude: 31.23,
            observer_longitude: 121.47,
            horizon_hours: 24,
            min_elevation_deg: 10,
            content_label: 'MODEL DATA',
            source_state: 'LIVE',
            attribution_text: 'TEST DATA CelesTrak',
            warning: 'MODEL DATA',
            total_passes: 1,
            passes: [passObj],
          },
        }}
        onFocusCoordinate={onFocus}
        onSelectPassIndex={onSelectPass}
      />,
    )
    expect(screen.getByText(/上海港 \(CNSHA\) 上空过境时刻表/)).toBeInTheDocument()
    expect(screen.getByText(/仰角 64°/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /中国天宫空间站/ }))
    expect(onSelectPass).toHaveBeenCalledWith(0, passObj)
  })
})

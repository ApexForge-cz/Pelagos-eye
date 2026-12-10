import { afterEach, describe, expect, it, vi } from 'vitest'

describe('staticPages fetch adapter', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('serves real filtered UN/LOCODE snapshot ports and great-circle route plans', async () => {
    const mockPorts = {
      provenance: {
        source_slug: 'unece-unlocode',
        source_display_name: 'UNECE UN/LOCODE',
        source_url: 'https://unlocode.unece.org/',
        attribution_text: 'UNECE',
        data_version: '2026-1',
        schema_version: 'unlocode-v1',
        published_at: '2026-01-01T00:00:00Z',
        retrieved_at: '2026-12-10T00:00:00Z',
        ingested_at: '2026-12-10T00:00:00Z',
        normalized_at: '2026-12-10T00:00:00Z',
        source_state: 'CACHED',
        cache_age_seconds: 0,
      },
      total_ports: 2,
      geocoded_ports: 2,
      rows: [
        ['unlocode-0', 'CNSHA', 'Shanghai', 'CN', 121.47, 31.23, '12345---', 'AI', '2401'],
        ['unlocode-1', 'SGSIN', 'Singapore', 'SG', 103.85, 1.29, '12345---', 'AI', '2401'],
      ],
    }

    vi.spyOn(window, 'fetch').mockImplementation((input: RequestInfo | URL) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('pages-data/ports-public.json')) {
        return Promise.resolve(
          new Response(JSON.stringify(mockPorts), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }
      if (url.includes('eonet.gsfc.nasa.gov')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              events: [
                {
                  id: 'EONET_1',
                  title: 'Test Iceberg',
                  categories: [{ id: 'seaLakeIce', title: 'Sea and Lake Ice' }],
                  geometry: [
                    { date: '2026-12-09T00:00:00Z', type: 'Point', coordinates: [-40.0, -60.0] },
                    { date: '2026-12-10T00:00:00Z', type: 'Point', coordinates: [-39.5, -59.8] },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        )
      }
      return Promise.resolve(new Response('{}', { status: 404 }))
    })

    const { installStaticPagesFetch } = await import('./installStaticPagesFetch')
    installStaticPagesFetch()

    const eonetRes = await window.fetch('/hazards/eonet')
    expect(eonetRes.status).toBe(200)
    const eonetBody = (await eonetRes.json()) as {
      total_events: number
      iceberg_count: number
      events: Array<{ track_points: Array<{ latitude: number; longitude: number }> }>
    }
    expect(eonetBody.total_events).toBe(1)
    expect(eonetBody.iceberg_count).toBe(1)
    expect(eonetBody.events[0]?.track_points).toHaveLength(2)

    const searchRes = await window.fetch('/ports?q=shanghai&has_coordinates=true&limit=10')
    expect(searchRes.status).toBe(200)
    const searchBody = (await searchRes.json()) as {
      total: number
      records: Array<{ un_locode: string; provenance: { source_state: string } }>
    }
    expect(searchBody.total).toBe(1)
    expect(searchBody.records[0]?.un_locode).toBe('CNSHA')
    expect(searchBody.records[0]?.provenance.source_state).toBe('CACHED')

    const routeRes = await window.fetch(
      '/ocean/route-plan?from_lat=31.23&from_lon=121.47&to_lat=1.29&to_lon=103.85&speed_kn=18',
    )
    expect(routeRes.status).toBe(200)
    const routeBody = (await routeRes.json()) as {
      content_label: string
      distance_nm: number
      waypoints: unknown[]
    }
    expect(routeBody.content_label).toBe('DERIVED')
    expect(routeBody.distance_nm).toBeGreaterThan(1800)
    expect(routeBody.waypoints.length).toBeGreaterThan(10)

    // Backend-only PostGIS route returns honest 503 instead of fake data
    const opsRes = await window.fetch('/ops/overview')
    expect(opsRes.status).toBe(503)
  })
})

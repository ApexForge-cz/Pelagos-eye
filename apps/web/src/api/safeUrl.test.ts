import { describe, expect, it } from 'vitest'

import { safeExternalUrl } from './safeUrl'

describe('safeExternalUrl (TEST DATA)', () => {
  it('allows standard http and https external URLs', () => {
    expect(safeExternalUrl('https://earthquake.usgs.gov/earthquakes/eventpage/test')).toBe(
      'https://earthquake.usgs.gov/earthquakes/eventpage/test',
    )
    expect(safeExternalUrl('http://example.test/docs')).toBe('http://example.test/docs')
  })

  it('blocks javascript:, data:, vbscript:, file:, and relative paths', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull()
    expect(safeExternalUrl('DATA:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeExternalUrl('vbscript:msgbox(1)')).toBeNull()
    expect(safeExternalUrl('file:///etc/passwd')).toBeNull()
    expect(safeExternalUrl('/internal/admin')).toBeNull()
    expect(safeExternalUrl('')).toBeNull()
    expect(safeExternalUrl(null)).toBeNull()
  })
})

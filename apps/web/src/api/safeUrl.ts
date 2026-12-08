/**
 * Validate external URLs before rendering them in <a href>.
 * Strictly permits only http: and https: protocols to block javascript:, data:, vbscript:,
 * and relative same-origin path injection from upstream feeds.
 */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href
    }
    return null
  } catch {
    return null
  }
}

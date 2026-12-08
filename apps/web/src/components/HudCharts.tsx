import { useId, useMemo } from 'react'

export interface DonutSegment {
  id: string
  label: string
  value: number
  color: string
  stateLabel: string
  detail: string
  onClick?: () => void
}

export function DonutBreakdownChart({
  segments,
  centerValue,
  centerLabel,
  emptyText = 'DATA UNAVAILABLE',
}: {
  segments: DonutSegment[]
  centerValue: string
  centerLabel: string
  emptyText?: string
}) {
  const total = segments.reduce((sum, item) => sum + Math.max(0, item.value), 0)
  const radius = 38
  const circumference = 2 * Math.PI * radius

  const arcs = useMemo(() => {
    if (total <= 0) return []
    const items: Array<DonutSegment & { dash: number; offset: number; share: number }> = []
    let cursor = 0
    for (const seg of segments) {
      const value = Math.max(0, seg.value)
      const share = value / total
      const dash = Math.max(share * circumference - 2, 0)
      const offset = -cursor
      cursor += share * circumference
      items.push({ ...seg, dash, offset, share })
    }
    return items
  }, [segments, total, circumference])

  return (
    <div className="donut-breakdown">
      <div className="donut-rows">
        {segments.map((seg) => {
          const share = total > 0 ? ((seg.value / total) * 100).toFixed(1) : '—'
          const content = (
            <>
              <span
                className="donut-dot"
                style={{ backgroundColor: seg.color }}
                aria-hidden="true"
              />
              <span className="donut-row-label">{seg.label}</span>
              <strong className="donut-row-value">{seg.detail}</strong>
              <span className="donut-row-share">
                {share === '—' ? seg.stateLabel : `${share}%`}
              </span>
            </>
          )
          if (seg.onClick) {
            return (
              <button
                key={seg.id}
                type="button"
                className="donut-row is-clickable"
                onClick={seg.onClick}
              >
                {content}
              </button>
            )
          }
          return (
            <div key={seg.id} className="donut-row">
              {content}
            </div>
          )
        })}
      </div>
      <div className="donut-visual" aria-label={`${centerLabel} ${centerValue}`}>
        <svg viewBox="0 0 100 100" className="donut-svg" role="img" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke="rgb(134 189 202 / 14%)"
            strokeWidth="8.5"
          />
          {arcs.map((arc) => (
            <circle
              key={arc.id}
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={arc.color}
              strokeWidth="8.5"
              strokeLinecap="butt"
              strokeDasharray={`${arc.dash} ${circumference}`}
              strokeDashoffset={arc.offset}
              transform="rotate(-90 50 50)"
            />
          ))}
        </svg>
        <div className="donut-center">
          <strong>{total > 0 ? centerValue : emptyText}</strong>
          <span>{centerLabel}</span>
        </div>
      </div>
    </div>
  )
}

export interface AreaPoint {
  label: string
  value: number
  secondary?: string
}

export function AreaTrendChart({
  points,
  unit,
  color = '#58c4dd',
  emptyText = 'DATA UNAVAILABLE',
  ariaLabel,
}: {
  points: AreaPoint[]
  unit: string
  color?: string
  emptyText?: string
  ariaLabel: string
}) {
  const width = 300
  const height = 104
  const padLeft = 32
  const padRight = 8
  const padTop = 10
  const padBottom = 20
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const gradId = `area-grad-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const geometry = useMemo(() => {
    const finitePoints = points.filter((p) => Number.isFinite(p.value))
    if (finitePoints.length === 0) return null
    const values = finitePoints.map((p) => p.value)
    const minVal = Math.min(0, ...values)
    const maxVal = Math.max(...values, minVal + 1)
    const span = Math.max(maxVal - minVal, 1e-6)
    const coords = finitePoints.map((p, idx) => {
      const x =
        finitePoints.length === 1
          ? padLeft + plotW / 2
          : padLeft + (idx / (finitePoints.length - 1)) * plotW
      const y = padTop + plotH - ((p.value - minVal) / span) * plotH
      return { x, y, point: p }
    })
    const linePath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ')
    const baselineY = padTop + plotH - ((0 - minVal) / span) * plotH
    const areaPath =
      coords.length > 0
        ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${baselineY.toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${baselineY.toFixed(1)} Z`
        : ''
    const ticks = [0, 0.5, 1].map((ratio) => ({
      y: padTop + plotH - ratio * plotH,
      label: formatCompact(minVal + span * ratio),
    }))
    return { coords, linePath, areaPath, ticks }
  }, [points, padLeft, padTop, plotH, plotW])

  if (!geometry) {
    return <p className="chart-empty">{emptyText}</p>
  }

  return (
    <div className="area-chart-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="area-chart-svg"
        role="img"
        aria-label={`${ariaLabel} (${unit})`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.42" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {geometry.ticks.map((tick) => (
          <g key={tick.label + tick.y}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={width - padRight}
              y2={tick.y}
              stroke="rgb(134 189 202 / 14%)"
              strokeDasharray="2 3"
            />
            <text x={padLeft - 5} y={tick.y + 3} textAnchor="end" fill="#7f9aa8" fontSize="8.5">
              {tick.label}
            </text>
          </g>
        ))}
        <path d={geometry.areaPath} fill={`url(#${gradId})`} />
        <path d={geometry.linePath} fill="none" stroke={color} strokeWidth="2" />
        {geometry.coords.map((c, idx) => (
          <circle
            key={`${c.point.label}-${idx}`}
            cx={c.x}
            cy={c.y}
            r="2.4"
            fill={color}
            stroke="#04111c"
            strokeWidth="1"
          >
            <title>{`${c.point.label}: ${c.point.value} ${unit}${c.point.secondary ? ` · ${c.point.secondary}` : ''}`}</title>
          </circle>
        ))}
        {geometry.coords.length > 0 && (
          <>
            <text x={padLeft} y={height - 4} fill="#7f9aa8" fontSize="8">
              {geometry.coords[0]!.point.label}
            </text>
            {geometry.coords.length > 2 && (
              <text
                x={padLeft + plotW / 2}
                y={height - 4}
                textAnchor="middle"
                fill="#7f9aa8"
                fontSize="8"
              >
                {geometry.coords[Math.floor(geometry.coords.length / 2)]!.point.label}
              </text>
            )}
            <text x={width - padRight} y={height - 4} textAnchor="end" fill="#7f9aa8" fontSize="8">
              {geometry.coords[geometry.coords.length - 1]!.point.label}
            </text>
          </>
        )}
      </svg>
    </div>
  )
}

export function MetricRingGauge({
  percent,
  label,
  detail,
  color,
}: {
  percent: number | null
  label: string
  detail: string
  color: string
}) {
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent))
  const r = 24
  const c = 2 * Math.PI * r
  const dash = (clamped / 100) * c

  return (
    <div className="ring-gauge" title={detail}>
      <svg viewBox="0 0 60 60" className="ring-gauge-svg" aria-hidden="true">
        <circle cx="30" cy="30" r={r} fill="none" stroke="rgb(134 189 202 / 14%)" strokeWidth="5" />
        <circle
          cx="30"
          cy="30"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${c}`}
          transform="rotate(-90 30 30)"
        />
      </svg>
      <div className="ring-gauge-center">
        <strong>{percent === null ? '—' : `${percent.toFixed(0)}%`}</strong>
      </div>
      <span className="ring-gauge-label">{label}</span>
    </div>
  )
}

function formatCompact(value: number) {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(1)
}

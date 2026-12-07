export function OceanScopeLogo({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className="brand-logo-svg"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id="os-logo-bg"
          x1="8"
          y1="6"
          x2="56"
          y2="58"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#162033" />
          <stop offset="100%" stopColor="#080b12" />
        </linearGradient>
        <linearGradient
          id="os-logo-ring"
          x1="10"
          y1="10"
          x2="54"
          y2="54"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="50%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#14b8a6" />
        </linearGradient>
        <linearGradient
          id="os-logo-wave"
          x1="14"
          y1="36"
          x2="50"
          y2="48"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#2dd4bf" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
        <linearGradient
          id="os-logo-needle"
          x1="32"
          y1="11"
          x2="32"
          y2="33"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <rect
        x="3"
        y="3"
        width="58"
        height="58"
        rx="15"
        fill="url(#os-logo-bg)"
        stroke="url(#os-logo-ring)"
        strokeWidth="2.4"
      />
      <circle
        cx="32"
        cy="32"
        r="21.5"
        stroke="#475569"
        strokeWidth="1.2"
        strokeDasharray="2.5 4.2"
      />
      <circle cx="32" cy="32" r="15.5" stroke="#38bdf8" strokeOpacity="0.52" strokeWidth="1.4" />
      <ellipse
        cx="32"
        cy="32"
        rx="7.6"
        ry="15.5"
        stroke="#38bdf8"
        strokeOpacity="0.34"
        strokeWidth="1.2"
      />
      <path d="M32 10.5L36.2 28.6L32 25.4L27.8 28.6L32 10.5Z" fill="url(#os-logo-needle)" />
      <path d="M32 37.8L34.4 30.8L32 32.4L29.6 30.8L32 37.8Z" fill="#64748b" />
      <path
        d="M14.5 39.5C19.5 34.2 25.5 34.4 31.8 39.2C37.6 43.6 43.8 43.2 49.5 37.4"
        stroke="url(#os-logo-wave)"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M18.5 46.2C23.4 42.5 28.4 42.7 33.4 45.8C38.1 48.6 42.8 48.2 46.8 44.6"
        stroke="#38bdf8"
        strokeOpacity="0.72"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="32" cy="29.6" r="2.6" fill="#0b111c" stroke="#fbbf24" strokeWidth="1.8" />
    </svg>
  )
}

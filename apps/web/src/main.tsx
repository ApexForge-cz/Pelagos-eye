import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { AppShell } from './AppShell'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installStaticPagesFetch } from './staticPages/installStaticPagesFetch'
import './styles.css'

if (import.meta.env.VITE_STATIC_PAGES_MODE === 'true') {
  installStaticPagesFetch()
}

const root = document.getElementById('root')

if (!root) {
  throw new Error('OceanScope root element is missing')
}

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  </StrictMode>,
)

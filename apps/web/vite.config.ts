import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const apiTarget = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react()],
  server: {
    proxy: {
      '/live-ais': { target: apiTarget, ws: true },
      '/ais': apiTarget,
      '/aviation': apiTarget,
      '/data': apiTarget,
      '/earthquakes': apiTarget,
      '/hazards': apiTarget,
      '/health': apiTarget,
      '/history': apiTarget,
      '/intelligence': apiTarget,
      '/ocean': apiTarget,
      '/ops': apiTarget,
      '/ports': apiTarget,
      '/risk': apiTarget,
      '/space': apiTarget,
      '/system': apiTarget,
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})

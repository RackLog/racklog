import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
    plugins: [react()],
    server: {
      // The dev server forwards API calls to the Go backend, so the browser
      // sees one origin and the refresh-token cookie works as in production.
      proxy: {
        '/api': env.RACKLOG_API_URL || 'http://localhost:8080',
      },
    },
  }
})

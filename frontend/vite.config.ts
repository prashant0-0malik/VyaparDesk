import { configDefaults, defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // Browser traces and screenshots are outputs, not application sources.
    // Watching trace HTML can trigger reloads while a test is still running.
    watch: { ignored: ['**/.tmp*/**', '**/test-results/**', '**/playwright-report/**'] },
    proxy: {
      '/api': process.env.VYAPARDESK_BACKEND_URL ?? 'http://127.0.0.1:8000',
      '/health': process.env.VYAPARDESK_BACKEND_URL ?? 'http://127.0.0.1:8000',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})

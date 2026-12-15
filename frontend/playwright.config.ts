import { defineConfig } from '@playwright/test'
import path from 'node:path'
import { createIsolatedE2EDatabasePath } from './e2e/databasePath.js'

const backendDir = path.resolve('../backend')
const python = path.join(backendDir, '.venv', 'Scripts', 'python.exe')
const databasePath = createIsolatedE2EDatabasePath(process.env.VYAPARDESK_E2E_DB)
const backendPort = Number(process.env.VYAPARDESK_E2E_BACKEND_PORT ?? 8000)
const frontendPort = Number(process.env.VYAPARDESK_E2E_FRONTEND_PORT ?? 5173)
const backendUrl = `http://127.0.0.1:${backendPort}`
const metadata = { e2eDatabasePath: databasePath }
const djangoEnv = {
  ...process.env,
  DJANGO_SETTINGS_MODULE: 'config.settings_e2e',
  VYAPARDESK_E2E_DB: databasePath,
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: 120_000,
  globalSetup: './e2e/globalSetup.ts',
  globalTeardown: './e2e/globalTeardown.ts',
  metadata,
  use: {
    baseURL: `http://127.0.0.1:${frontendPort}`,
    channel: 'msedge',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `"${python}" manage.py migrate --noinput --settings=config.settings_e2e && "${python}" manage.py runserver 127.0.0.1:${backendPort} --noreload --settings=config.settings_e2e`,
      cwd: backendDir,
      url: `${backendUrl}/health/`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: djangoEnv,
    },
    {
      command: `npm run dev -- --host 127.0.0.1 --port ${frontendPort} --strictPort`,
      cwd: process.cwd(),
      url: `http://127.0.0.1:${frontendPort}`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { ...process.env, VYAPARDESK_BACKEND_URL: backendUrl },
    },
  ],
})

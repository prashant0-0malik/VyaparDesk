import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { FullConfig } from '@playwright/test'
import { assertPreparedE2EDatabasePath } from './databasePath.js'

const backendDir = path.resolve('../backend')
const python = path.join(backendDir, '.venv', 'Scripts', 'python.exe')

export default async function globalSetup(config: FullConfig) {
  const database = config.metadata.e2eDatabasePath
  if (!database) throw new Error('Playwright did not provide an isolated E2E database path.')
  // Playwright starts webServer processes before globalSetup. Django's startup
  // migration creates this generated SQLite file before account seeding runs.
  const isolatedDatabase = assertPreparedE2EDatabasePath(database)
  const env = {
    ...process.env,
    DJANGO_SETTINGS_MODULE: 'config.settings_e2e',
    VYAPARDESK_E2E_DB: isolatedDatabase,
  }

  execFileSync(python, ['manage.py', 'migrate', '--noinput', '--settings=config.settings_e2e'], {
    cwd: backendDir,
    env,
    stdio: 'inherit',
  })
  const seed = `from apps.accounts.models import Shop, User
for username, name in [('phase5-e2e-owner', 'E2E Shop'), ('phase5-e2e-outsider', 'Other E2E Shop'), ('customer-e2e-owner', 'Customer E2E Shop')]:
    user = User.objects.create_user(username=username, password='phase5-e2e-password')
    Shop.objects.create(owner=user, shop_name=name, is_gst_registered=True, gstin='27AAPFU0939F1ZV')
print('Created isolated E2E accounts.')`
  execFileSync(python, ['manage.py', 'shell', '-c', seed, '--settings=config.settings_e2e'], {
    cwd: backendDir,
    env,
    stdio: 'inherit',
  })
}

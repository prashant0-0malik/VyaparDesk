import { rmSync, existsSync } from 'node:fs'
import type { FullConfig } from '@playwright/test'
import { assertE2EDatabaseLocation } from './databasePath.js'

export default async function globalTeardown(config: FullConfig) {
  const database = config.metadata.e2eDatabasePath
  if (database) {
    const resolved = assertE2EDatabaseLocation(database)
    if (process.env.VYAPARDESK_E2E_PRESERVE_DB === '1') return
    for (const suffix of ['', '-shm', '-wal']) {
      const target = `${resolved}${suffix}`
      if (existsSync(target)) rmSync(target)
    }
  }
}

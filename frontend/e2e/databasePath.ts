import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

const databasePrefix = 'vyapardesk-phase5-e2e-'
const databaseSuffix = '.sqlite3'

export function assertE2EDatabaseLocation(databasePath: string): string {
  const resolved = path.resolve(databasePath)
  const basename = path.basename(resolved)

  if (
    path.dirname(resolved) !== path.resolve(tmpdir()) ||
    !basename.startsWith(databasePrefix) ||
    !basename.endsWith(databaseSuffix)
  ) {
    throw new Error('E2E database path must use the generated temporary-file location.')
  }

  return resolved
}

export function assertFreshE2EDatabasePath(
  databasePath: string,
  pathExists: (path: string) => boolean = existsSync,
): string {
  const resolved = assertE2EDatabaseLocation(databasePath)
  const existingFiles = ['', '-shm', '-wal'].filter((suffix) =>
    pathExists(`${resolved}${suffix}`),
  )

  if (existingFiles.length > 0) {
    throw new Error('E2E database path already exists; refusing to migrate or seed it.')
  }

  return resolved
}

export function assertPreparedE2EDatabasePath(
  databasePath: string,
  pathExists: (path: string) => boolean = existsSync,
): string {
  const resolved = assertE2EDatabaseLocation(databasePath)

  if (!pathExists(resolved)) {
    throw new Error('E2E database was not initialized before test setup.')
  }

  return resolved
}

export function createIsolatedE2EDatabasePath(override?: string): string {
  if (override) {
    throw new Error(
      'VYAPARDESK_E2E_DB overrides are disabled; E2E uses a new isolated temporary database.',
    )
  }

  const generated = path.join(tmpdir(), `${databasePrefix}${randomUUID()}${databaseSuffix}`)
  return assertFreshE2EDatabasePath(generated)
}

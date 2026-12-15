import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { tmpdir } from 'node:os'

import {
  assertE2EDatabaseLocation,
  assertFreshE2EDatabasePath,
  assertPreparedE2EDatabasePath,
  createIsolatedE2EDatabasePath,
} from '../../e2e/databasePath'

describe('isolated Playwright database paths', () => {
  it('creates a fresh, unique path under the operating system temporary directory', () => {
    const first = createIsolatedE2EDatabasePath()
    const second = createIsolatedE2EDatabasePath()

    expect(path.dirname(first)).toBe(path.resolve(tmpdir()))
    expect(path.basename(first)).toMatch(/^vyapardesk-phase5-e2e-.+\.sqlite3$/)
    expect(second).not.toBe(first)
  })

  it('rejects caller-supplied database paths before setup can migrate them', () => {
    expect(() => createIsolatedE2EDatabasePath(path.join(tmpdir(), 'existing.sqlite3')))
      .toThrow('VYAPARDESK_E2E_DB overrides are disabled')
  })

  it('rejects paths outside the generated temporary-file location', () => {
    expect(() => assertE2EDatabaseLocation(path.resolve('existing.sqlite3')))
      .toThrow('E2E database path must use the generated temporary-file location')
  })

  it('refuses to migrate or seed a pre-existing generated-looking path', () => {
    const existing = path.join(tmpdir(), 'vyapardesk-phase5-e2e-existing.sqlite3')
    expect(() => assertFreshE2EDatabasePath(existing, () => true))
      .toThrow('E2E database path already exists')
  })

  it('accepts only an initialized database at the generated temporary location', () => {
    const prepared = path.join(tmpdir(), 'vyapardesk-phase5-e2e-prepared.sqlite3')
    expect(assertPreparedE2EDatabasePath(prepared, (candidate) => candidate === prepared))
      .toBe(path.resolve(prepared))
    expect(() => assertPreparedE2EDatabasePath(prepared, () => false))
      .toThrow('E2E database was not initialized')
  })
})

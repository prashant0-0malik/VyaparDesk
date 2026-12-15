import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
  document.cookie = 'csrftoken=; Max-Age=0; path=/'
  vi.unstubAllGlobals()
})

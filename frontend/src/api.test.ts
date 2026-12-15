import { expect, it, vi } from 'vitest'
import { apiRequest } from './api'

it('rejects an HTML error page returned with HTTP 200 instead of treating it as application data', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, text: async () => '<html>Proxy response</html>' })))
  await expect(apiRequest('customers/')).rejects.toThrow('The server returned an unreadable response.')
})

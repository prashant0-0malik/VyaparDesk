export type ApiPayload = Record<string, unknown>

export class ApiError extends Error {
  status: number
  payload: ApiPayload

  constructor(status: number, payload: ApiPayload) {
    super(messageFromPayload(payload, `Request failed (${status}).`))
    this.status = status
    this.payload = payload
  }
}

export function messageFromPayload(payload: ApiPayload, fallback: string): string {
  if (typeof payload.detail === 'string') return payload.detail
  for (const value of Object.values(payload)) {
    if (typeof value === 'string') return value
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  }
  return fallback
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`/api/${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })

  if (response.status === 204) return undefined as T
  const text = await response.text()
  let payload: ApiPayload = {}
  if (text) {
    try {
      payload = JSON.parse(text) as ApiPayload
    } catch {
      throw new ApiError(response.status, { detail: 'The server returned an unreadable response. Please try again.' })
    }
  }
  if (!response.ok) throw new ApiError(response.status, payload)
  return payload as T
}

export async function getCsrfToken(): Promise<string> {
  await apiRequest<{ detail: string }>('auth/csrf/')
  const cookie = document.cookie
    .split('; ')
    .find((entry) => entry.startsWith('csrftoken='))
  if (!cookie) throw new Error('Could not read the CSRF token. Refresh the page and try again.')
  return decodeURIComponent(cookie.slice('csrftoken='.length))
}

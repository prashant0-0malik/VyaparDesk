import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, apiRequest } from './api'

export type User = {
  id: number
  username: string
  email: string
  first_name: string
  last_name: string
}

type AuthContextValue = {
  user: User | null
  loading: boolean
  error: string | null
  setUser: (user: User | null) => void
  reloadUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function reloadUser() {
    setLoading(true)
    setError(null)
    try {
      const current = await apiRequest<User>('auth/me/')
      setUser(current)
    } catch (requestError) {
      if (requestError instanceof ApiError && [401, 403].includes(requestError.status)) {
        setUser(null)
      } else {
        setError(requestError instanceof Error ? requestError.message : 'Could not reach the server.')
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void reloadUser()
  }, [])

  const value = useMemo(
    () => ({ user, loading, error, setUser, reloadUser }),
    [user, loading, error],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider.')
  return context
}

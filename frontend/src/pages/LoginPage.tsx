import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { apiRequest, getCsrfToken } from '../api'
import { useAuth, type User } from '../auth'

export function LoginPage() {
  const { setUser } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const csrfToken = await getCsrfToken()
      const result = await apiRequest<{ user: User }>('auth/login/', {
        method: 'POST',
        headers: { 'X-CSRFToken': csrfToken },
        body: JSON.stringify({ username, password }),
      })
      setUser(result.user)
      navigate('/dashboard', { replace: true })
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to sign in.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="login-shell">
      <div className="login-frame">
        <section className="login-story" aria-label="VyaparDesk billing workspace">
          <Link className="brand-lockup" to="/login" aria-label="VyaparDesk" translate="no"><span className="brand-mark" aria-hidden="true"><span>V</span></span><span className="brand-copy"><strong>VyaparDesk</strong><small>Retail billing</small></span></Link>
          <div className="login-story-copy"><span className="story-rule" aria-hidden="true" /><p className="login-story-title">Invoices, in order.</p><p>Prepare invoices, keep a clear record, and track what has been collected.</p></div>
          <ol className="workflow-rail" aria-label="Invoice workflow"><li><span className="workflow-dot" aria-hidden="true" />Draft</li><li><span className="workflow-connector" aria-hidden="true" /><span className="workflow-dot" aria-hidden="true" />Finalized</li><li><span className="workflow-connector" aria-hidden="true" /><span className="workflow-dot" aria-hidden="true" />Payments</li></ol>
          <p className="login-footnote">A focused billing workspace for one shop.</p>
        </section>
        <section className="login-panel" aria-labelledby="login-title">
          <div className="login-panel-inner">
            <span className="login-kicker">Your workspace</span>
            <h1 id="login-title">Sign in to your account</h1>
            <p className="muted">Use the account created for your shop.</p>
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            <form onSubmit={submit} className="form-stack" aria-busy={loading}>
              <label className="field">
                <span>Username</span>
                <input
                  name="username"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Password</span>
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              <button className="button button-primary login-submit" type="submit" disabled={loading}>
                {loading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
            <p className="login-security-note"><span aria-hidden="true" />Your session is protected with secure sign-in.</p>
          </div>
        </section>
      </div>
    </main>
  )
}


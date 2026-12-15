import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth'
import { LoginPage } from './pages/LoginPage'
import { ShopSettingsPage } from './pages/ShopSettingsPage'
import { BillingPage, InvoiceDetailPage, InvoiceHistoryPage, QuickBillingPage } from './pages/BillingPages'
import { DashboardPage } from './pages/DashboardPage'
import { ItemCataloguePage } from './pages/ItemCataloguePage'
import { CustomersPage } from './pages/CustomersPage'

function LoadingPage({ message }: { message: string }) {
  return (
    <main className="page-shell" aria-live="polite">
      <p>{message}</p>
    </main>
  )
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, error } = useAuth()
  if (loading) return <LoadingPage message="Checking your account…" />
  if (error) {
    return (
      <main className="page-shell">
        <p className="notice notice-error" role="alert">{error}</p>
        <button className="button button-secondary" onClick={() => window.location.reload()}>
          Try again
        </button>
      </main>
    )
  }
  return user ? <>{children}</> : <Navigate to="/login" replace />
}

export function AppRoutes() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingPage message="Loading VyaparDesk…" />

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
      <Route path="/settings" element={<ProtectedRoute><ShopSettingsPage /></ProtectedRoute>} />
      <Route path="/billing" element={<ProtectedRoute><BillingPage /></ProtectedRoute>} />
      <Route path="/quick-billing" element={<ProtectedRoute><QuickBillingPage /></ProtectedRoute>} />
      <Route path="/invoices" element={<ProtectedRoute><InvoiceHistoryPage /></ProtectedRoute>} />
      <Route path="/invoices/:invoiceId" element={<ProtectedRoute><InvoiceDetailPage /></ProtectedRoute>} />
      <Route path="/dashboard" element={<ProtectedRoute><DashboardPage /></ProtectedRoute>} />
      <Route path="/items" element={<ProtectedRoute><ItemCataloguePage /></ProtectedRoute>} />
      <Route path="/customers" element={<ProtectedRoute><CustomersPage /></ProtectedRoute>} />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}

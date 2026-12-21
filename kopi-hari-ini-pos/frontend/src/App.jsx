import React, { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAuthStore } from './store/auth'
import { useNetworkStore } from './store/network'
import AppLayout from './components/layout/AppLayout'
import LoginPage from './pages/LoginPage'
import LoadingScreen from './components/ui/LoadingScreen'
import ErrorBoundary from './components/ui/ErrorBoundary'

const DashboardPage  = lazy(() => import('./pages/DashboardPage'))
const KasirPage      = lazy(() => import('./pages/KasirPage'))
// Bayar & Struk diimpor langsung (tidak lazy) agar checkout tetap bisa dibuka saat offline
import BayarPage from './pages/BayarPage'
import StrukPage from './pages/StrukPage'
const BahanPage      = lazy(() => import('./pages/BahanPage'))
const MenuPage       = lazy(() => import('./pages/MenuPage'))
const RestockPage    = lazy(() => import('./pages/RestockPage'))
const OpnamePage     = lazy(() => import('./pages/OpnamePage'))
const RiwayatPage    = lazy(() => import('./pages/RiwayatPage'))
const HppPage        = lazy(() => import('./pages/HppPage'))
const LaporanPage    = lazy(() => import('./pages/LaporanPage'))
const PenggunPage    = lazy(() => import('./pages/PenggunPage'))
const PengaturanPage = lazy(() => import('./pages/PengaturanPage'))

const queryClient = new QueryClient({
  defaultOptions: {
    // POS harus tetap jalan saat offline: default TanStack Query ('online') MENUNDA query & mutation
    // ketika navigator.onLine = false, sehingga daftar produk dari cache lokal tidak pernah dimuat.
    // 'always' membuat queryFn tetap dijalankan; queryFn sendiri yang memilih server atau cache IndexedDB.
    queries: {
      networkMode: 'always',
      staleTime: 1000 * 60 * 2,
      retry: (count, err) => {
        if (err?.response?.status >= 400 && err?.response?.status < 500) return false
        return count < 2
      },
    },
    mutations: {
      networkMode: 'always',
    },
  },
})

function getRoleHome(role) {
  if (role === 'admin') return '/menu'
  if (role === 'manajer') return '/dashboard'
  return '/kasir'
}

function RoleIndexRedirect() {
  const { user, isAuthenticated } = useAuthStore()
  if (!isAuthenticated()) return <Navigate to="/login" replace />
  return <Navigate to={getRoleHome(user?.role)} replace />
}

function ProtectedRoute({ children, requiredRoles }) {
  const { user, isAuthenticated, hasRole } = useAuthStore()
  if (!isAuthenticated()) return <Navigate to="/login" replace />
  if (requiredRoles && !hasRole(...requiredRoles)) {
    return <Navigate to={getRoleHome(user?.role)} replace />
  }
  return children
}

export default function App() {
  const initNetwork = useNetworkStore((s) => s.init)

  useEffect(() => {
    initNetwork()
  }, [initNetwork])

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary>
        <Suspense fallback={<LoadingScreen />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />

            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<RoleIndexRedirect />} />

              {/* Kasir routes */}
              <Route
                path="kasir"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'kasir']}>
                    <KasirPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="kasir/bayar"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'kasir']}>
                    <BayarPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="kasir/struk/:id"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'kasir']}>
                    <StrukPage />
                  </ProtectedRoute>
                }
              />

              {/* Stok & Gudang routes (per spec) */}
              <Route
                path="menu"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <MenuPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="stok/bahan"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <BahanPage />
                  </ProtectedRoute>
                }
              />
              <Route path="stok/produk" element={<Navigate to="/stok/bahan" replace />} />
              <Route
                path="stok/restock"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <RestockPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="stok/opname"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <OpnamePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="stok/riwayat"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'manajer']}>
                    <RiwayatPage />
                  </ProtectedRoute>
                }
              />

              {/* Keuangan & Dashboard */}
              <Route
                path="dashboard"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'manajer']}>
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="hpp"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'manajer']}>
                    <HppPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="laporan"
                element={
                  <ProtectedRoute requiredRoles={['admin', 'manajer']}>
                    <LaporanPage />
                  </ProtectedRoute>
                }
              />

              {/* Pengaturan */}
              <Route
                path="pengaturan/pengguna"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <PenggunPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="pengaturan"
                element={
                  <ProtectedRoute requiredRoles={['admin']}>
                    <PengaturanPage />
                  </ProtectedRoute>
                }
              />

              {/* Legacy short-path aliases */}
              <Route path="produk" element={<Navigate to="/menu" replace />} />
              <Route path="restock" element={<Navigate to="/stok/restock" replace />} />
              <Route path="opname" element={<Navigate to="/stok/opname" replace />} />
              <Route path="pengguna" element={<Navigate to="/pengaturan/pengguna" replace />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        </ErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

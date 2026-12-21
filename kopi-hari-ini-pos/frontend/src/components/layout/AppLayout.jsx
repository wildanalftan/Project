import React, { useState, useEffect, useRef } from 'react'
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import {
  LayoutDashboard, ShoppingCart, Package, Calculator,
  BarChart3, ClipboardList, Users, Settings, LogOut,
  Coffee, Menu, X, History, WifiOff, BookOpen
} from 'lucide-react'
import { useAuthStore } from '../../store/auth'
import { useNetworkStore } from '../../store/network'
import { ToastProvider } from '../ui/Toast'

const navGroups = [
  {
    label: 'Operasional',
    items: [
      { to: '/kasir',     icon: ShoppingCart,    label: 'Kasir',     roles: ['admin', 'kasir'] },
      { to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard', roles: ['admin', 'manajer'] },
    ],
  },
  {
    label: 'Stok & Gudang',
    items: [
      { to: '/menu',         icon: BookOpen,      label: 'Menu & Resep',  roles: ['admin'] },
      { to: '/stok/bahan',   icon: Package,       label: 'Bahan Baku',    roles: ['admin'], also: ['/stok/restock'] },
      { to: '/stok/opname',  icon: ClipboardList, label: 'Stock Opname',  roles: ['admin'] },
      { to: '/stok/riwayat', icon: History,       label: 'Riwayat Stok',  roles: ['admin', 'manajer'] },
    ],
  },
  {
    label: 'Keuangan',
    items: [
      { to: '/hpp',     icon: Calculator, label: 'HPP & Laba', roles: ['admin', 'manajer'] },
      { to: '/laporan', icon: BarChart3,  label: 'Laba Rugi',  roles: ['admin', 'manajer'] },
    ],
  },
  {
    label: 'Pengaturan',
    items: [
      { to: '/pengaturan/pengguna', icon: Users,    label: 'Pengguna',   roles: ['admin'] },
      { to: '/pengaturan',          icon: Settings, label: 'Pengaturan', roles: ['admin'] },
    ],
  },
]

const ROLE_LABELS = {
  admin: 'Admin',
  kasir: 'Kasir',
  manajer: 'Manajer Keuangan',
}

export default function AppLayout() {
  const { user, logout, hasRole } = useAuthStore()
  const { isOnline, pendingCount } = useNetworkStore()
  const navigate = useNavigate()
  const location = useLocation()
  const [mobileOpen, setMobileOpen] = useState(false)
  const triggerRef = useRef(null)

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setMobileOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <ToastProvider>
      <div className="flex min-h-screen bg-ground">
        {/* Mobile backdrop */}
        {mobileOpen && (
          <div
            className="fixed inset-0 bg-ink/50 z-30 lg:hidden"
            onClick={() => {
              setMobileOpen(false)
              triggerRef.current?.focus()
            }}
          />
        )}

        {/* Sidebar */}
        <aside
          className={`sidebar ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
          aria-label="Navigasi utama"
        >
          {/* Brand header */}
          <div className="px-5 py-5 border-b border-white/10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-control bg-kopi flex items-center justify-center flex-shrink-0">
                <Coffee size={18} className="text-white" aria-hidden="true" />
              </div>
              <div>
                <p className="font-display font-bold text-white leading-tight text-sm">Kopi Hari Ini</p>
                <p className="text-white/60 leading-tight" style={{ fontSize: 11 }}>POS & HPP Otomatis</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false)
                triggerRef.current?.focus()
              }}
              className="lg:hidden w-11 h-11 flex items-center justify-center rounded-control text-white/70 hover:text-white hover:bg-white/10"
              aria-label="Tutup menu"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {/* Role-filtered Navigation */}
          <nav className="flex-1 overflow-y-auto py-3 flex flex-col gap-0.5">
            {navGroups.map((group) => {
              const visibleItems = group.items.filter((item) =>
                item.roles.some((r) => hasRole(r))
              )
              if (!visibleItems.length) return null
              return (
                <div key={group.label} className="mb-1">
                  <p className="px-6 py-2 text-white/50 font-bold uppercase tracking-widest" style={{ fontSize: 10 }}>
                    {group.label}
                  </p>
                  {visibleItems.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/pengaturan'}
                      className={({ isActive }) => `sidebar-item ${isActive || item.also?.some((a) => location.pathname.startsWith(a)) ? 'active' : ''}`}
                    >
                      <item.icon size={18} className="flex-shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              )
            })}
          </nav>

          {/* Footer: connection + user profile */}
          <div className="px-4 py-4 border-t border-white/10 flex flex-col gap-3">
            <div className="flex items-center justify-between px-2">
              {isOnline ? (
                <span className="flex items-center gap-2 text-[#6EE7B7] text-xs font-semibold">
                  <span className="conn-dot bg-[#6EE7B7]" aria-hidden="true" />
                  Online · tersinkron
                </span>
              ) : (
                <span className="flex items-center gap-2 text-[#93C5FD] text-xs font-semibold">
                  <span className="conn-dot bg-[#93C5FD]" aria-hidden="true" />
                  Offline · {pendingCount} tertahan
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 px-2">
              <div className="w-9 h-9 rounded-full bg-kopi flex items-center justify-center flex-shrink-0">
                <span className="text-white font-bold text-sm">{user?.name?.[0]?.toUpperCase() || 'U'}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-white font-semibold text-sm truncate">{user?.name}</p>
                <p className="text-white/60" style={{ fontSize: 11 }}>
                  {ROLE_LABELS[user?.role] || user?.role}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-11 h-11 flex items-center justify-center rounded-control text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                aria-label="Keluar dari akun"
                title="Keluar"
              >
                <LogOut size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </aside>

        {/* Main content */}
        <div className="flex-1 flex flex-col min-w-0 lg:ml-[260px]">
          {/* Offline top bar */}
          {!isOnline && (
            <div className="bg-offline text-white px-4 py-2.5 flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-2">
                <WifiOff size={15} aria-hidden="true" />
                Koneksi internet terputus. Transaksi kasir tetap berjalan dan disimpan lokal.
              </span>
              <span className="tabular">{pendingCount} transaksi tertahan</span>
            </div>
          )}

          {/* Mobile / Tablet header bar */}
          <header className="lg:hidden bg-surface border-b border-line px-4 py-2.5 flex items-center justify-between sticky top-0 z-20">
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              className="btn btn-secondary btn-sm gap-2 px-3"
              aria-expanded={mobileOpen}
              aria-label="Buka menu navigasi"
            >
              <Menu size={18} aria-hidden="true" />
              <span>Menu</span>
            </button>
            <div className="flex items-center gap-2">
              <Coffee size={18} className="text-kopi" aria-hidden="true" />
              <span className="font-display font-bold text-ink text-sm">Kopi Hari Ini</span>
            </div>
            <span className={`badge ${isOnline ? 'badge-aman' : 'badge-offline'}`}>
              {isOnline ? 'Online' : `Offline (${pendingCount})`}
            </span>
          </header>

          <main className="flex-1 p-4 sm:p-6 lg:p-8">
            <Outlet />
          </main>
        </div>
      </div>
    </ToastProvider>
  )
}

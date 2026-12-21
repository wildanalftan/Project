import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  TrendingUp, TrendingDown, ShoppingCart, Package,
  AlertTriangle, DollarSign, BarChart3, RefreshCw
} from 'lucide-react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts'
import api from '../lib/api'
import { fmt, fmtShort, pct } from '../lib/fmt'
import { useAuthStore } from '../store/auth'
import { CardSkeleton, EmptyState, ErrorState } from '../components/ui/States'

const PERIODS = [
  { id: 'today', label: 'Hari ini' },
  { id: 'week',  label: 'Minggu ini' },
  { id: 'month', label: 'Bulan ini' },
]

function RupiahTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="card px-3 py-2 text-xs shadow-modal">
      <p className="font-semibold text-ink mb-1">{label}</p>
      {payload.map((p, i) => (
        <p key={i} style={{ color: p.color }} className="tabular">
          {p.name}: {fmt(p.value)}
        </p>
      ))}
    </div>
  )
}

export default function DashboardPage() {
  const navigate = useNavigate()
  const { hasRole } = useAuthStore()
  const isAdmin = hasRole('admin')
  const [period, setPeriod] = useState('today')

  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['dashboard', period],
    queryFn: () => api.get(`/dashboard?period=${period}`).then((r) => r.data.data),
    refetchInterval: period === 'today' ? 1000 * 60 : false,
  })

  const current = data?.current ?? {}
  const growth = data?.revenue_growth ?? 0
  const stockSummary = data?.stock_summary ?? {}
  const topProducts = data?.top_products ?? []
  const maxTopRevenue = topProducts.length > 0 ? Math.max(...topProducts.map((p) => p.total_revenue)) : 1

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Dashboard Keuangan</h1>
          <p className="text-sm text-ink-70 mt-0.5">Ringkasan omzet, laba kotor, dan kondisi persediaan Kopi Hari Ini</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="btn btn-secondary btn-sm gap-1.5"
            aria-label="Segarkan data dashboard"
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
            Segarkan
          </button>

          <div className="flex gap-1 p-1 bg-surface rounded-control border border-line" role="group" aria-label="Pilih periode">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-4 py-1.5 rounded-[8px] text-sm font-semibold transition-all ${
                  period === p.id ? 'bg-kopi text-white shadow-btn' : 'text-ink-70 hover:text-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isError ? (
        <div className="card p-6">
          <ErrorState message="Gagal memuat ringkasan dashboard keuangan." onRetry={() => refetch()} />
        </div>
      ) : (
        <>
          {/* 4 Stat cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)
            ) : (
              <>
                <div className="stat-card">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="stat-card-label">Omzet</p>
                      <p className="stat-card-value text-ink mt-2" title={fmt(current.revenue)}>
                        {fmt(current.revenue ?? 0)}
                      </p>
                    </div>
                    <div className="w-10 h-10 rounded-control flex items-center justify-center bg-kopi-10">
                      <DollarSign size={18} className="text-kopi" aria-hidden="true" />
                    </div>
                  </div>
                  <div className={`flex items-center gap-1 text-xs font-semibold mt-1 ${growth >= 0 ? 'text-laba' : 'text-kritis'}`}>
                    {growth >= 0 ? <TrendingUp size={13} aria-hidden="true" /> : <TrendingDown size={13} aria-hidden="true" />}
                    {growth >= 0 ? '+' : ''}{Number(growth).toFixed(1)}% vs periode sebelumnya
                  </div>
                </div>

                <div className="stat-card">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="stat-card-label">Laba Kotor</p>
                      <p className="stat-card-value text-laba mt-2">
                        +{fmt(current.gross_profit ?? 0)}
                      </p>
                    </div>
                    <div className="w-10 h-10 rounded-control flex items-center justify-center bg-laba-10">
                      <TrendingUp size={18} className="text-laba" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="text-xs text-ink-70 mt-1">
                    Margin kotor <strong className="text-laba">{pct(current.margin)}</strong>
                  </p>
                </div>

                <div className="stat-card">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="stat-card-label">Nilai Aset Persediaan</p>
                      <p className="stat-card-value text-ink mt-2">
                        {fmt(data?.inventory_value ?? 0)}
                      </p>
                    </div>
                    <div className="w-10 h-10 rounded-control flex items-center justify-center bg-perhatian-10">
                      <Package size={18} className="text-perhatian" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="text-xs text-ink-70 mt-1">
                    {stockSummary.total_sku ?? 0} bahan aktif
                  </p>
                </div>

                <div className="stat-card">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="stat-card-label">Jumlah Transaksi</p>
                      <p className="stat-card-value text-ink mt-2">
                        {(current.tx_count ?? 0).toLocaleString('id-ID')}
                      </p>
                    </div>
                    <div className="w-10 h-10 rounded-control flex items-center justify-center bg-offline-10">
                      <ShoppingCart size={18} className="text-offline" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="text-xs text-ink-70 mt-1">
                    Rata-rata {fmt(current.avg_receipt ?? 0)} / struk
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Charts & Top Products */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Side-by-side BarChart: Omzet vs HPP last 7 days */}
            <section className="lg:col-span-7 card p-5">
              <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
                Perbandingan Omzet vs HPP (7 Hari Terakhir)
              </h2>
              {isLoading ? (
                <div className="skeleton h-64 rounded" />
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={data?.last_7_days ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E6E0D8" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4A423B' }} />
                    <YAxis tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11, fill: '#4A423B' }} />
                    <Tooltip content={<RupiahTooltip />} />
                    <Legend />
                    <Bar dataKey="revenue" name="Omzet" fill="#9C4A21" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="cogs" name="HPP" fill="#1F4571" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </section>

            {/* Top Products with proportional bars */}
            <section className="lg:col-span-5 card p-5">
              <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
                Menu Terlaris
              </h2>
              {isLoading ? (
                <div className="skeleton h-64 rounded" />
              ) : topProducts.length === 0 ? (
                <EmptyState icon={BarChart3} title="Belum ada penjualan" message="Belum ada transaksi pada periode ini." />
              ) : (
                <div className="flex flex-col gap-3">
                  {topProducts.slice(0, 6).map((p, i) => {
                    const widthPct = Math.max(8, Math.round((p.total_revenue / maxTopRevenue) * 100))
                    return (
                      <div key={p.product_id || i} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium text-ink truncate pr-2">
                            {i + 1}. {p.product_name}
                          </span>
                          <span className="tabular font-semibold text-ink flex-shrink-0">
                            {fmt(p.total_revenue)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-2 bg-ground rounded-full overflow-hidden">
                            <div
                              className="h-full bg-kopi rounded-full"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                          <span className="text-xs text-ink-70 tabular w-16 text-right">
                            {p.total_qty} terjual
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Dark warning banner for out-of-stock SKUs */}
          <div className="rounded-card bg-ink text-white p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-control bg-kritis flex items-center justify-center flex-shrink-0">
                <AlertTriangle size={20} className="text-white" aria-hidden="true" />
              </div>
              <div>
                <p className="font-display font-bold text-lg text-white">
                  {stockSummary.sku_habis ?? 0} Bahan Habis · {stockSummary.sku_menipis ?? 0} Bahan Menipis
                </p>
                <p className="text-sm text-white/75">
                  {(stockSummary.sku_habis ?? 0) > 0
                    ? 'Segera restock agar menu yang memakai bahan ini kembali bisa dijual.'
                    : 'Seluruh bahan aktif masih memiliki persediaan.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate(isAdmin ? '/stok/bahan' : '/stok/riwayat')}
              className="btn btn-primary"
            >
              {isAdmin ? 'Buka Modul Stok' : 'Lihat Riwayat Stok'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

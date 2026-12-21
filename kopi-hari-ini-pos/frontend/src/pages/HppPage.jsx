import React, { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Calculator, TrendingUp, TrendingDown } from 'lucide-react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts'
import api from '../lib/api'
import { fmt, fmtCost, fmtDiff, fmtShort, pct, fmtQty, stockStatus } from '../lib/fmt'
import { useAuthStore } from '../store/auth'
import { useToast } from '../components/ui/Toast'
import { CardSkeleton, TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

export default function HppPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const { hasRole } = useAuthStore()
  const isAdmin = hasRole('admin')

  const today = new Date()
  const todayStr = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-')
  const [from, setFrom] = useState(todayStr)
  const [to, setTo] = useState(todayStr)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['hpp', from, to],
    queryFn: () => api.get(`/hpp?from=${from}&to=${to}`).then((r) => r.data.data),
    enabled: Boolean(from && to),
  })

  const methodMutation = useMutation({
    mutationFn: (hpp_method) => api.put('/settings', { hpp_method }),
    onSuccess: (res) => {
      const m = res.data.data?.hpp_method
      toast(`Metode HPP diubah ke ${m === 'fifo' ? 'FIFO' : 'Rata-rata Tertimbang'}`, 'success')
      qc.invalidateQueries({ queryKey: ['hpp'] })
      qc.invalidateQueries({ queryKey: ['settings'] })
    },
    onError: () => toast('Gagal mengubah metode HPP', 'error'),
  })

  const summary = data?.summary ?? {}
  const soldProducts = data?.products ?? []
  const activeProducts = data?.active_products ?? []
  const ingredients = data?.ingredients ?? []
  const activeMethod = data?.hpp_method ?? 'weighted_average'

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      {/* Header + HPP Method Switch */}
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">HPP & Laba Kotor</h1>
          <p className="text-sm text-ink-70 mt-0.5">Analisis harga pokok penjualan dan margin produk otomatis</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Method switch */}
          <div className="flex items-center gap-1 p-1 bg-surface rounded-control border border-line" role="group" aria-label="Metode HPP">
            {[
              { id: 'weighted_average', label: 'Rata-rata Tertimbang' },
              { id: 'fifo', label: 'FIFO' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={!isAdmin || methodMutation.isPending}
                onClick={() => methodMutation.mutate(m.id)}
                className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold transition-all ${
                  activeMethod === m.id ? 'bg-kopi text-white' : 'text-ink-70 hover:text-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Date range */}
          <div className="flex items-center gap-2">
            <label htmlFor="hpp-from" className="sr-only">Dari tanggal</label>
            <input
              id="hpp-from"
              type="date"
              className="form-input"
              style={{ width: 150 }}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span className="text-ink-70 text-xs">s/d</span>
            <label htmlFor="hpp-to" className="sr-only">Sampai tanggal</label>
            <input
              id="hpp-to"
              type="date"
              className="form-input"
              style={{ width: 150 }}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
      </div>

      {isError ? (
        <div className="card p-6">
          <ErrorState message="Gagal memuat data HPP dan laba kotor." onRetry={() => refetch()} />
        </div>
      ) : (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={i} />)
            ) : (
              <>
                <div className="stat-card">
                  <p className="stat-card-label">Omzet Periode</p>
                  <p className="stat-card-value text-ink mt-2" title={fmt(summary.total_revenue)}>
                    {fmt(summary.total_revenue ?? 0)}
                  </p>
                </div>
                <div className="stat-card">
                  <p className="stat-card-label">Total HPP</p>
                  <p className="stat-card-value text-ink-45 mt-2">
                    {fmt(summary.total_cogs ?? 0)}
                  </p>
                </div>
                <div className="stat-card bg-laba-10 border-laba/25">
                  <p className="stat-card-label text-laba">Laba Kotor</p>
                  <p className="stat-card-value text-laba mt-2">
                    +{fmt(summary.gross_profit ?? 0)}
                  </p>
                </div>
                <div className="stat-card">
                  <p className="stat-card-label">Margin Rata-rata</p>
                  <p className="stat-card-value text-ink mt-2">{pct(summary.avg_margin)}</p>
                  <div className={`flex items-center gap-1 text-xs mt-1 font-semibold ${
                    (summary.avg_margin ?? 0) >= 40 ? 'text-laba' : 'text-[#7A5304]'
                  }`}>
                    {(summary.avg_margin ?? 0) >= 40
                      ? <TrendingUp size={13} aria-hidden="true" />
                      : <TrendingDown size={13} aria-hidden="true" />}
                    {(summary.avg_margin ?? 0) >= 40 ? 'Sehat (>= 40%)' : 'Perlu evaluasi (< 40%)'}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Sold products HPP breakdown table */}
          <section className="card p-5">
            <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
              Rincian HPP & Laba Penjualan per Produk
            </h2>
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>Produk</th>
                    <th className="text-right">Terjual</th>
                    <th className="text-right">HPP / unit</th>
                    <th className="text-right">Harga Jual</th>
                    <th className="text-right">Laba / unit</th>
                    <th className="text-right">Margin</th>
                    <th className="text-right">Laba Total</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <TableSkeleton rows={6} cols={7} />
                  ) : soldProducts.length === 0 ? (
                    <tr>
                      <td colSpan={7}>
                        <EmptyState icon={Calculator} title="Belum ada penjualan pada periode ini" message="Pilih rentang tanggal lain untuk melihat realisasi HPP penjualan." />
                      </td>
                    </tr>
                  ) : (
                    soldProducts.map((p) => (
                      <tr key={`${p.product_id}-${p.item_type}`}>
                        <td className="font-medium text-ink">
                          {p.product_name}
                          {p.item_type === 'addon' && <span className="badge badge-locked ml-2">add-on</span>}
                        </td>
                        <td className="text-right tabular">{p.total_qty}</td>
                        <td className="text-right tabular text-ink-45">{fmt(p.unit_cost)}</td>
                        <td className="text-right tabular">{fmt(p.unit_price)}</td>
                        <td className={`text-right tabular font-semibold ${p.profit_per_unit < 0 ? 'text-kritis' : 'text-laba'}`}>{fmtDiff(p.profit_per_unit)}</td>
                        <td className="text-right tabular font-semibold">{pct(p.margin)}</td>
                        <td className={`text-right tabular font-bold ${p.total_profit < 0 ? 'text-kritis' : 'text-laba'}`}>{fmtDiff(p.total_profit)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Top COGS Chart */}
          {!isLoading && soldProducts.length > 0 && (
            <section className="card p-5">
              <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
                Produk dengan Beban HPP Tertinggi
              </h2>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={soldProducts.slice(0, 8)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6E0D8" horizontal={false} />
                  <XAxis type="number" tickFormatter={(v) => fmtShort(v)} tick={{ fontSize: 11, fill: '#4A423B' }} />
                  <YAxis dataKey="product_name" type="category" width={145} tick={{ fontSize: 11, fill: '#4A423B' }} />
                  <Tooltip formatter={(v) => fmt(v)} />
                  <Bar dataKey="total_cogs" name="Total HPP" fill="#9C4A21" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </section>
          )}

          {/* Margin menu & add-on dari resep aktif */}
          <section className="card p-5">
            <h2 className="font-display font-bold text-ink mb-1" style={{ fontSize: 17 }}>Margin Menu (Resep Aktif)</h2>
            <p className="text-xs text-ink-70 mb-4">HPP per porsi = Σ takaran resep × HPP bahan saat ini</p>
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>Menu / Add-on</th>
                    <th className="text-right">HPP / porsi</th>
                    <th className="text-right">Harga Jual</th>
                    <th className="text-right">Laba / porsi</th>
                    <th className="text-right">Margin</th>
                    <th>Ketersediaan</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <TableSkeleton rows={6} cols={6} />
                  ) : activeProducts.length === 0 ? (
                    <tr><td colSpan={6}><EmptyState icon={Calculator} title="Belum ada menu aktif" /></td></tr>
                  ) : (
                    activeProducts.map((p) => {
                      const status = stockStatus(p)
                      return (
                        <tr key={p.id}>
                          <td>
                            <p className="font-medium text-ink">{p.name}</p>
                            <p className="text-xs text-ink-45">
                              {p.type === 'addon' ? 'Add-on' : 'Menu'} · {p.recipe_version ? `resep v${p.recipe_version}` : 'belum ada resep'}
                            </p>
                          </td>
                          <td className="text-right tabular text-ink-45">{fmt(p.current_cost)}</td>
                          <td className="text-right tabular font-medium">{fmt(p.selling_price)}</td>
                          <td className={`text-right tabular font-semibold ${p.profit_per_unit < 0 ? 'text-kritis' : 'text-laba'}`}>{fmtDiff(p.profit_per_unit)}</td>
                          <td className={`text-right tabular font-semibold ${p.margin_percent < 40 ? 'text-perhatian' : 'text-laba'}`}>{pct(p.margin_percent)}</td>
                          <td><span className={`badge ${status.cls}`}>{status.label}</span></td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Valuasi persediaan bahan baku */}
          <section className="card p-5">
            <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>Valuasi Persediaan Bahan Baku</h2>
            <div className="table-wrapper">
              <table className="table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Bahan</th>
                    <th className="text-right">HPP / satuan</th>
                    <th className="text-right">Stok</th>
                    <th className="text-right">Nilai Persediaan</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <TableSkeleton rows={6} cols={5} />
                  ) : ingredients.length === 0 ? (
                    <tr><td colSpan={5}><EmptyState icon={Calculator} title="Belum ada bahan baku aktif" /></td></tr>
                  ) : (
                    ingredients.map((b) => {
                      const status = stockStatus(b)
                      return (
                        <tr key={b.id}>
                          <td className="font-mono text-xs text-ink-70">{b.sku}</td>
                          <td>
                            <p className="font-medium text-ink">{b.name}</p>
                            <span className={`badge ${status.cls} mt-0.5`}>{b.stock_qty < 0 ? 'Stok minus' : status.label}</span>
                          </td>
                          <td className="text-right tabular text-ink-45">{fmtCost(b.current_cost)}/{b.unit}</td>
                          <td className={`text-right tabular ${b.stock_qty < 0 ? 'text-kritis font-semibold' : 'text-ink-70'}`}>{fmtQty(b.stock_qty, b.unit)}</td>
                          <td className="text-right tabular font-semibold">{fmt(b.inventory_value)}</td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Dark Total Inventory Asset Panel */}
          <div className="rounded-card bg-ink text-white p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-white/60">
                Total Nilai Aset Persediaan
              </p>
              <p className="text-sm text-white/75 mt-1">
                Akumulasi stok bahan aktif × HPP berjalan ({activeMethod === 'fifo' ? 'FIFO' : 'Rata-rata Tertimbang'})
              </p>
            </div>
            <p className="font-display font-bold text-3xl tabular text-white">
              {fmt(data?.inventory_value ?? 0)}
            </p>
          </div>
        </>
      )}
    </div>
  )
}

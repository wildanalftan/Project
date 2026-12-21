import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, History, ShieldCheck } from 'lucide-react'
import api from '../lib/api'
import { fmtDateTime } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import { TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

const TYPE_BADGES = {
  restock:    { label: 'Restock', cls: 'badge-restock' },
  sale:       { label: 'Penjualan', cls: 'badge-sale' },
  opname:     { label: 'Opname', cls: 'badge-opname' },
  adjustment: { label: 'Penyesuaian', cls: 'badge-adjustment' },
}

export default function RiwayatPage() {
  const toast = useToast()
  const [type, setType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const { data: resData, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-movements', type, from, to, page],
    queryFn: () => {
      const params = new URLSearchParams()
      if (type) params.set('type', type)
      if (from) params.set('from', from)
      if (to) params.set('to', to)
      params.set('page', String(page))
      return api.get(`/stock-movements?${params.toString()}`).then((r) => r.data)
    },
  })

  const movements = (resData?.data ?? []).filter((m) => {
    if (!search.trim()) return true
    const q = search.trim().toLowerCase()
    return (
      m.product_name?.toLowerCase().includes(q) ||
      m.product_sku?.toLowerCase().includes(q) ||
      m.note?.toLowerCase().includes(q)
    )
  })
  const meta = resData?.meta ?? {}

  const handleExport = async () => {
    try {
      const params = new URLSearchParams()
      if (type) params.set('type', type)
      if (from) params.set('from', from)
      if (to) params.set('to', to)
      const res = await api.get(`/stock-movements/export?${params.toString()}`, {
        responseType: 'blob',
      })
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' })
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = `riwayat-stok-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch {
      toast('Gagal mengekspor CSV riwayat stok', 'error')
    }
  }

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Riwayat Perubahan Stok</h1>
          <p className="text-sm text-ink-70 mt-0.5">Buku besar pergerakan persediaan masuk, penjualan, dan opname</p>
        </div>
        <button type="button" onClick={handleExport} className="btn btn-primary gap-2">
          <Download size={16} aria-hidden="true" /> Ekspor CSV
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-end">
        <div>
          <label htmlFor="mov-type" className="form-label">Jenis</label>
          <select
            id="mov-type"
            className="form-select"
            value={type}
            onChange={(e) => {
              setType(e.target.value)
              setPage(1)
            }}
            style={{ width: 170 }}
          >
            <option value="">Semua Jenis</option>
            <option value="restock">Restock</option>
            <option value="sale">Penjualan</option>
            <option value="opname">Opname</option>
            <option value="adjustment">Penyesuaian</option>
          </select>
        </div>
        <div>
          <label htmlFor="mov-from" className="form-label">Dari Tanggal</label>
          <input
            id="mov-from"
            type="date"
            className="form-input"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value)
              setPage(1)
            }}
            style={{ width: 160 }}
          />
        </div>
        <div>
          <label htmlFor="mov-to" className="form-label">Sampai Tanggal</label>
          <input
            id="mov-to"
            type="date"
            className="form-input"
            value={to}
            onChange={(e) => {
              setTo(e.target.value)
              setPage(1)
            }}
            style={{ width: 160 }}
          />
        </div>
        <div className="flex-1 min-w-48">
          <label htmlFor="mov-search" className="form-label">Cari Produk / Struk</label>
          <input
            id="mov-search"
            type="search"
            className="form-input"
            placeholder="Nama produk, SKU, atau nomor struk…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Table */}
      <div className="table-wrapper bg-surface">
        {isError ? (
          <ErrorState message="Gagal memuat riwayat perubahan stok." onRetry={() => refetch()} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Jenis</th>
                <th>Produk</th>
                <th className="text-right">Sebelum</th>
                <th className="text-right">Sesudah</th>
                <th className="text-right">Perubahan</th>
                <th>Pengguna</th>
                <th>Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeleton rows={8} cols={8} />
              ) : movements.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <EmptyState
                      icon={History}
                      title="Belum ada pergerakan stok"
                      message="Catatan akan muncul otomatis setelah transaksi, restock, atau stock opname."
                    />
                  </td>
                </tr>
              ) : (
                movements.map((m) => {
                  const b = TYPE_BADGES[m.type] || { label: m.type, cls: 'badge-draft' }
                  const change = parseFloat(m.qty_change)
                  const sign = change > 0 ? '+' : ''
                  const changeColor = change > 0 ? 'text-laba' : change < 0 ? 'text-kritis' : 'text-ink-70'
                  return (
                    <tr key={m.id}>
                      <td className="text-xs text-ink-70 whitespace-nowrap">{fmtDateTime(m.occurred_at)}</td>
                      <td><span className={`badge ${b.cls}`}>{b.label}</span></td>
                      <td>
                        <p className="font-medium text-ink">{m.product_name}</p>
                        <p className="text-xs font-mono text-ink-45">{m.product_sku}</p>
                      </td>
                      <td className="text-right tabular text-ink-70">{parseFloat(m.qty_before)}</td>
                      <td className="text-right tabular font-medium">{parseFloat(m.qty_after)}</td>
                      <td className={`text-right tabular font-bold ${changeColor}`}>
                        {sign}{change}
                      </td>
                      <td className="text-sm text-ink-70">{m.user_name || '-'}</td>
                      <td className="text-xs text-ink-70">{m.note || '-'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {meta.last_page > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-70">
          <span>Halaman {meta.current_page} dari {meta.last_page} ({meta.total} catatan)</span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn btn-secondary btn-sm"
            >
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={page >= meta.last_page}
              onClick={() => setPage((p) => p + 1)}
              className="btn btn-secondary btn-sm"
            >
              Berikutnya
            </button>
          </div>
        </div>
      )}

      {/* Immutable audit log notice */}
      <div className="flex items-center gap-2 text-xs text-ink-70 bg-surface border border-line rounded-control px-4 py-3">
        <ShieldCheck size={16} className="text-laba flex-shrink-0" aria-hidden="true" />
        <span>
          Catatan buku besar ini bersifat permanen (append-only): setiap baris riwayat perubahan stok tidak dapat diubah atau dihapus.
        </span>
      </div>
    </div>
  )
}

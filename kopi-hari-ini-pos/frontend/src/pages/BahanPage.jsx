import React, { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Edit2, Power, Package, Upload, Truck, Download } from 'lucide-react'
import api from '../lib/api'
import { fmt, fmtCost, fmtQty, stockStatus } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import Modal from '../components/ui/Modal'
import { CardSkeleton, TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

export const UNIT_OPTIONS = ['g', 'ml', 'pcs', 'kg', 'L', 'butir', 'lembar', 'pack']

/**
 * Bahan Baku = stok gudang (kopi, susu, cup, croissant jadi, dll.).
 * Stok & HPP per satuan dasar; menu memakai bahan lewat resep.
 */
export default function BahanPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()

  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState('')
  const [page, setPage] = useState(1)
  const [modalOpen, setModalOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editItem, setEditItem] = useState(null)

  const { data: resData, isLoading, isError, refetch } = useQuery({
    queryKey: ['products', 'bahan', search, stockFilter, page],
    queryFn: () => {
      const params = new URLSearchParams({ type: 'bahan', page: String(page) })
      if (search.trim()) params.set('search', search.trim())
      if (stockFilter) params.set('status', stockFilter)
      return api.get(`/products?${params}`).then((r) => r.data)
    },
  })
  const rows = resData?.data ?? []
  const meta = resData?.meta ?? {}
  const counts = meta.counts ?? { total_sku: 0, aman: 0, menipis: 0, habis: 0 }

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }) => api.put(`/products/${id}`, { is_active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] })
      toast('Status bahan diperbarui', 'success')
    },
    onError: () => toast('Gagal memperbarui status bahan', 'error'),
  })

  const openForm = (item) => {
    setEditItem(item)
    setModalOpen(true)
  }

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Bahan Baku</h1>
          <p className="text-sm text-ink-70 mt-0.5">Stok gudang per satuan dasar. Stok menu dihitung otomatis dari resep.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setImportOpen(true)} className="btn btn-secondary gap-2">
            <Upload size={16} aria-hidden="true" /> Impor CSV
          </button>
          <button type="button" onClick={() => navigate('/stok/restock')} className="btn btn-secondary gap-2">
            <Truck size={16} aria-hidden="true" /> Restock bahan
          </button>
          <button type="button" onClick={() => openForm(null)} className="btn btn-primary gap-2">
            <Plus size={16} aria-hidden="true" /> Bahan baru
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {isLoading && !resData ? (
          Array.from({ length: 5 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <div className="stat-card"><p className="stat-card-label">Total Bahan</p><p className="stat-card-value text-ink mt-1">{counts.total_sku}</p></div>
            <div className="stat-card"><p className="stat-card-label">Stok Aman</p><p className="stat-card-value text-laba mt-1">{counts.aman}</p></div>
            <div className="stat-card"><p className="stat-card-label">Stok Menipis</p><p className="stat-card-value text-perhatian mt-1">{counts.menipis}</p></div>
            <div className="stat-card"><p className="stat-card-label">Stok Habis</p><p className="stat-card-value text-kritis mt-1">{counts.habis}</p></div>
            <div className="stat-card col-span-2 lg:col-span-1"><p className="stat-card-label">Nilai Persediaan</p><p className="stat-card-value text-ink mt-1">{fmt(meta.inventory_value ?? 0)}</p></div>
          </>
        )}
      </div>

      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-45" aria-hidden="true" />
          <label htmlFor="bahan-search" className="sr-only">Cari nama atau SKU bahan</label>
          <input
            id="bahan-search"
            type="search"
            className="form-input pl-9"
            placeholder="Cari nama bahan atau SKU…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          />
        </div>
        <label htmlFor="bahan-status" className="sr-only">Filter status stok</label>
        <select id="bahan-status" className="form-select" style={{ width: 170 }} value={stockFilter}
          onChange={(e) => { setStockFilter(e.target.value); setPage(1) }}>
          <option value="">Semua Status</option>
          <option value="aman">Stok aman</option>
          <option value="menipis">Stok menipis</option>
          <option value="habis">Habis</option>
        </select>
      </div>

      <div className="table-wrapper bg-surface">
        {isError ? (
          <ErrorState message="Gagal memuat bahan baku." onRetry={() => refetch()} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Bahan</th>
                <th>SKU</th>
                <th className="text-right">Stok</th>
                <th className="text-right">HPP / satuan</th>
                <th className="text-right">Nilai Stok</th>
                <th className="text-right">Dipakai di</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeleton rows={8} cols={8} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <EmptyState
                      icon={Package}
                      title={search || stockFilter ? 'Bahan tidak ditemukan' : 'Belum ada bahan baku'}
                      message={search || stockFilter
                        ? 'Coba ubah kata kunci atau filter status.'
                        : 'Tambahkan bahan pertama (mis. biji kopi dalam gram, susu dalam ml, cup dalam pcs), lalu susun resep di menu Menu & Resep.'}
                    />
                  </td>
                </tr>
              ) : (
                rows.map((b) => {
                  const status = stockStatus(b)
                  return (
                    <tr key={b.id}>
                      <td>
                        <p className="font-medium text-ink">{b.name}</p>
                        {!b.is_active && <span className="badge badge-draft mt-1">Nonaktif</span>}
                      </td>
                      <td><span className="text-ink-70 text-xs font-mono whitespace-nowrap">{b.sku}</span></td>
                      <td className={`text-right tabular ${b.stock_qty < 0 ? 'text-kritis font-semibold' : ''}`}>{fmtQty(b.stock_qty, b.unit)}</td>
                      <td className="text-right tabular text-ink-70">{fmtCost(b.current_cost)}<span className="text-ink-45 text-xs">/{b.unit}</span></td>
                      <td className="text-right tabular font-semibold text-ink">{fmt(b.stock_value)}</td>
                      <td className="text-right tabular text-ink-70">{b.used_in ? `${b.used_in} menu` : '-'}</td>
                      <td><span className={`badge ${status.cls}`}>{status.label}</span></td>
                      <td>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => navigate(`/stok/restock?product_id=${b.id}`)} className="btn btn-primary btn-sm gap-1.5">
                            <Truck size={14} aria-hidden="true" /> Restock
                          </button>
                          <button type="button" onClick={() => openForm(b)} className="btn btn-secondary btn-sm gap-1.5" aria-label={`Ubah ${b.name}`}>
                            <Edit2 size={14} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleMutation.mutate({ id: b.id, is_active: !b.is_active })}
                            className={`btn btn-sm ${b.is_active ? 'btn-ghost text-ink-70' : 'btn-secondary text-laba'}`}
                            aria-label={b.is_active ? `Nonaktifkan ${b.name}` : `Aktifkan ${b.name}`}
                            title={b.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          >
                            <Power size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {meta.last_page > 1 && (
        <div className="flex items-center justify-between text-sm text-ink-70">
          <span>Halaman {meta.current_page} dari {meta.last_page} ({meta.total} bahan)</span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="btn btn-secondary btn-sm">Sebelumnya</button>
            <button type="button" disabled={page >= meta.last_page} onClick={() => setPage((p) => p + 1)} className="btn btn-secondary btn-sm">Berikutnya</button>
          </div>
        </div>
      )}

      <BahanFormModal
        open={modalOpen}
        item={editItem}
        onClose={() => setModalOpen(false)}
        onSuccess={() => { setModalOpen(false); qc.invalidateQueries({ queryKey: ['products'] }) }}
      />
      <CsvImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={() => { setImportOpen(false); qc.invalidateQueries({ queryKey: ['products'] }) }}
      />
    </div>
  )
}

function BahanFormModal({ open, item, onClose, onSuccess }) {
  const toast = useToast()
  const [errorMsg, setErrorMsg] = useState('')
  const [form, setForm] = useState({})

  useEffect(() => {
    setErrorMsg('')
    setForm({
      sku: item?.sku ?? '',
      name: item?.name ?? '',
      unit: item?.unit ?? 'g',
      low_stock_threshold: item?.low_stock_threshold ?? 0,
      is_active: item?.is_active ?? true,
      pack_count: '',
      pack_size: '',
      pack_price: '',
    })
  }, [item, open])

  const packQty = parseFloat(form.pack_count) * parseFloat(form.pack_size)
  const packCost = parseFloat(form.pack_price) / parseFloat(form.pack_size)

  const mutation = useMutation({
    mutationFn: (data) => (item ? api.put(`/products/${item.id}`, data) : api.post('/products', data)),
    onSuccess: () => { toast(item ? 'Bahan diperbarui' : 'Bahan ditambahkan', 'success'); onSuccess() },
    onError: (err) => {
      const msg = err?.response?.data?.message ?? 'Gagal menyimpan bahan'
      setErrorMsg(msg)
      toast(msg, 'error')
    },
  })

  const submit = (e) => {
    e.preventDefault()
    const payload = {
      name: form.name.trim(),
      unit: form.unit,
      low_stock_threshold: parseFloat(form.low_stock_threshold || 0),
      is_active: form.is_active,
    }
    if (!item) {
      payload.type = 'bahan'
      payload.sku = form.sku.trim().toUpperCase()
      if (packQty > 0) {
        payload.initial_stock = Math.round(packQty * 1000) / 1000
        payload.initial_cost = Math.round(packCost * 10000) / 10000
      }
    }
    mutation.mutate(payload)
  }

  return (
    <Modal open={open} onClose={onClose} title={item ? 'Ubah Bahan' : 'Bahan Baru'}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="bhn-sku" className="form-label">SKU *</label>
            <input id="bhn-sku" type="text" className="form-input uppercase" required disabled={Boolean(item)} placeholder="BHN-SUSU"
              value={form.sku ?? ''} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} />
          </div>
          <div>
            <label htmlFor="bhn-unit" className="form-label">Satuan dasar *</label>
            <select id="bhn-unit" className="form-select" value={form.unit ?? 'g'} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
              {UNIT_OPTIONS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            <p className="text-xs text-ink-45 mt-1">Satuan yang dipakai di resep (mis. gram, ml).</p>
          </div>
        </div>
        <div>
          <label htmlFor="bhn-name" className="form-label">Nama Bahan *</label>
          <input id="bhn-name" type="text" className="form-input" required placeholder="Susu Segar"
            value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <label htmlFor="bhn-threshold" className="form-label">Ambang stok menipis ({form.unit})</label>
          <input id="bhn-threshold" type="number" min="0" step="0.001" className="form-input"
            value={form.low_stock_threshold ?? 0} onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })} />
        </div>

        {!item && (
          <fieldset className="border border-line rounded-control p-4 flex flex-col gap-3">
            <legend className="text-sm font-semibold text-ink px-1">Stok awal (opsional)</legend>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="bhn-pc" className="form-label">Jumlah kemasan</label>
                <input id="bhn-pc" type="number" min="0" step="0.001" className="form-input" placeholder="2"
                  value={form.pack_count} onChange={(e) => setForm({ ...form, pack_count: e.target.value })} />
              </div>
              <div>
                <label htmlFor="bhn-ps" className="form-label">Isi per kemasan ({form.unit})</label>
                <input id="bhn-ps" type="number" min="0" step="0.001" className="form-input" placeholder="1000"
                  value={form.pack_size} onChange={(e) => setForm({ ...form, pack_size: e.target.value })} />
              </div>
              <div>
                <label htmlFor="bhn-pp" className="form-label">Harga per kemasan</label>
                <input id="bhn-pp" type="number" min="0" className="form-input" placeholder="20000"
                  value={form.pack_price} onChange={(e) => setForm({ ...form, pack_price: e.target.value })} />
              </div>
            </div>
            {packQty > 0 && packCost > 0 && (
              <p className="text-xs text-ink-70">
                Tercatat <strong>{fmtQty(packQty, form.unit)}</strong> dengan HPP <strong>{fmtCost(packCost)}/{form.unit}</strong>.
              </p>
            )}
          </fieldset>
        )}

        <label className="flex items-center gap-3 p-3 bg-ground rounded-control text-sm font-medium text-ink">
          <input type="checkbox" className="w-4 h-4 accent-kopi" checked={form.is_active ?? true}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
          Bahan aktif (dapat dipakai di resep & restock)
        </label>

        {errorMsg && <div role="alert" className="bg-kritis-10 border border-kritis/30 rounded-control px-3 py-2 text-kritis text-sm">{errorMsg}</div>}

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Batal</button>
          <button type="submit" disabled={mutation.isPending} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Menyimpan…' : item ? 'Simpan Perubahan' : 'Tambah Bahan'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

const CSV_TEMPLATE =
  'tipe,sku,nama,kategori,satuan,harga_jual,stok_awal,hpp_awal\n' +
  'bahan,BHN-KOPI,Biji Kopi Espresso Blend,,g,0,1000,220\n' +
  'bahan,BHN-SUSU,Susu Segar,,ml,0,2000,18.5\n' +
  'barang_jadi,MKN-CRS,Croissant Butter,Makanan,pcs,22000,10,9000\n' +
  'menu,KS-LATTE,Caffe Latte,Espresso Based,porsi,25000,,\n' +
  'addon,ADD-SHOT,Extra Shot,,pcs,5000,,\n'

function CsvImportModal({ open, onClose, onSuccess }) {
  const toast = useToast()
  const [file, setFile] = useState(null)
  const [result, setResult] = useState(null)

  const mutation = useMutation({
    mutationFn: async (selected) => {
      const fd = new FormData()
      fd.append('file', selected)
      return (await api.post('/products/import', fd, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data
    },
    onSuccess: (res) => {
      setResult(res)
      toast(`Impor selesai: ${res.imported} masuk, ${res.skipped} dilewati, ${res.failed.length} gagal`, res.failed.length ? 'warning' : 'success')
      if (!res.failed.length) { setFile(null); onSuccess() }
    },
    onError: (err) => toast(err?.response?.data?.message ?? 'Gagal mengimpor CSV', 'error'),
  })

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CSV_TEMPLATE], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'template-impor-kopi-hari-ini.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Modal open={open} onClose={() => { setResult(null); onClose() }} title="Impor Bahan & Menu dari CSV" size="sm">
      <form onSubmit={(e) => { e.preventDefault(); if (file) mutation.mutate(file) }} className="flex flex-col gap-4">
        <div className="text-xs text-ink-70 leading-relaxed flex flex-col gap-1">
          <p>Kolom: <code>tipe, sku, nama, kategori, satuan, harga_jual, stok_awal, hpp_awal</code>.</p>
          <p><strong>tipe</strong>: <code>bahan</code> (stok gudang, HPP per satuan), <code>barang_jadi</code> (dibuat bahan + menu 1:1), <code>menu</code> / <code>addon</code> (resep diatur setelah impor).</p>
          <p>File format lama (7 kolom tanpa tipe) diperlakukan sebagai barang jadi.</p>
        </div>
        <button type="button" onClick={downloadTemplate} className="btn btn-secondary btn-sm gap-2 self-start">
          <Download size={14} aria-hidden="true" /> Unduh template CSV
        </button>
        <div>
          <label htmlFor="csv-file" className="form-label">Pilih File CSV *</label>
          <input id="csv-file" type="file" accept=".csv,text/csv" className="form-input py-2" required
            onChange={(e) => { setFile(e.target.files?.[0] || null); setResult(null) }} />
        </div>
        {result?.failed?.length > 0 && (
          <div role="alert" className="bg-kritis-10 border border-kritis/30 rounded-control px-3 py-2 text-kritis text-xs max-h-40 overflow-y-auto">
            {result.failed.map((f) => <p key={`${f.line}-${f.sku}`}>Baris {f.line} ({f.sku || '-'}): {f.reason}</p>)}
          </div>
        )}
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={() => { setResult(null); onClose() }} className="btn btn-secondary flex-1">Tutup</button>
          <button type="submit" disabled={!file || mutation.isPending} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Mengimpor…' : 'Impor Sekarang'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

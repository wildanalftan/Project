import React, { useState, useEffect } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Truck, Info, ArrowLeft } from 'lucide-react'
import api from '../lib/api'
import { fmtCost, fmtQty, fmtDate } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import { TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

export default function RestockPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const [searchParams] = useSearchParams()

  const [form, setForm] = useState({
    product_id: searchParams.get('product_id') || '',
    qty: '',
    unit_cost: '',
    pack_count: '',
    pack_size: '',
    pack_price: '',
    supplier: '',
    note: '',
  })
  // 'pack' = beli per kemasan (mis. 2 pack × 1.000 ml @ Rp20.000); 'unit' = per satuan dasar
  const [mode, setMode] = useState('pack')
  const [preview, setPreview] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const { data: products = [] } = useQuery({
    queryKey: ['products', 'bahan-aktif'],
    queryFn: () => api.get('/products?type=bahan&per_page=all&active=1').then((r) => r.data.data ?? []),
  })

  const { data: restocks = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['restocks'],
    queryFn: () => api.get('/restocks').then((r) => r.data.data ?? []),
  })

  const selectedProduct = products.find((p) => String(p.id) === String(form.product_id))

  const quantities = () => {
    if (mode === 'pack') {
      const pc = parseFloat(form.pack_count), ps = parseFloat(form.pack_size), pp = parseInt(form.pack_price, 10)
      return pc > 0 && ps > 0 && pp > 0 ? { pack_count: pc, pack_size: ps, pack_price: pp } : null
    }
    const q = parseFloat(form.qty), c = parseFloat(form.unit_cost)
    return q > 0 && c > 0 ? { qty: q, unit_cost: c } : null
  }

  // Pratinjau HPP otomatis setelah bahan & jumlah/harga terisi
  useEffect(() => {
    const q = quantities()
    if (!form.product_id || !q) {
      setPreview(null)
      return
    }

    const timer = setTimeout(async () => {
      setPreviewLoading(true)
      try {
        const res = await api.post('/restocks/preview', { product_id: parseInt(form.product_id, 10), ...q })
        setPreview(res.data.data)
      } catch {
        setPreview(null)
      } finally {
        setPreviewLoading(false)
      }
    }, 250)

    return () => clearTimeout(timer)
  }, [form.product_id, form.qty, form.unit_cost, form.pack_count, form.pack_size, form.pack_price, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  const mutation = useMutation({
    mutationFn: (payload) => api.post('/restocks', payload),
    onSuccess: (res) => {
      const r = res.data.data
      toast(
        `Restock berhasil. HPP ${r.product_name} ${fmtCost(r.cost_before)} → ${fmtCost(r.cost_after)} per ${r.unit}`,
        'success'
      )
      setForm({ product_id: '', qty: '', unit_cost: '', pack_count: '', pack_size: '', pack_price: '', supplier: '', note: '' })
      setPreview(null)
      qc.invalidateQueries({ queryKey: ['restocks'] })
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast(err?.response?.data?.message ?? 'Gagal mencatat restock', 'error'),
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    const q = quantities()
    if (!q) {
      toast('Lengkapi jumlah dan harga beli', 'warning')
      return
    }
    mutation.mutate({
      product_id: parseInt(form.product_id, 10),
      ...q,
      supplier: form.supplier.trim() || null,
      note: form.note.trim() || null,
    })
  }

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <Link to="/stok/bahan" className="inline-flex items-center gap-1 text-sm text-ink-70 hover:text-ink mb-1">
            <ArrowLeft size={14} aria-hidden="true" /> Bahan Baku
          </Link>
          <h1 className="page-title">Restock Bahan Baku</h1>
          <p className="text-sm text-ink-70 mt-0.5">
            Catat pembelian bahan baku; HPP per satuan diperbarui otomatis
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT: Restock form */}
        <section className="lg:col-span-5 card p-6">
          <h2 className="font-display font-semibold text-ink text-lg mb-4">Catat Barang Masuk</h2>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label htmlFor="restock-product" className="form-label">Bahan *</label>
              <select
                id="restock-product"
                className="form-select"
                value={form.product_id}
                onChange={(e) => setForm({ ...form, product_id: e.target.value })}
                required
              >
                <option value="">Pilih bahan</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stok: {parseFloat(p.stock_qty)} {p.unit})
                  </option>
                ))}
              </select>
              {selectedProduct && (
                <p className="text-xs text-ink-45 mt-1">
                  Stok saat ini: <strong className="text-ink">{fmtQty(selectedProduct.stock_qty, selectedProduct.unit)}</strong> · HPP sekarang:{' '}
                  <strong className="text-ink">{fmtCost(selectedProduct.current_cost)}/{selectedProduct.unit}</strong>
                </p>
              )}
            </div>

            <div className="flex gap-2" role="tablist" aria-label="Cara input jumlah">
              <button type="button" role="tab" aria-selected={mode === 'pack'} className={`chip ${mode === 'pack' ? 'active' : ''}`} onClick={() => setMode('pack')}>Per kemasan</button>
              <button type="button" role="tab" aria-selected={mode === 'unit'} className={`chip ${mode === 'unit' ? 'active' : ''}`} onClick={() => setMode('unit')}>Per satuan dasar</button>
            </div>

            {mode === 'pack' ? (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="restock-pc" className="form-label">Jumlah kemasan *</label>
                  <input id="restock-pc" type="number" className="form-input" placeholder="2" min="0.001" step="0.001" required
                    value={form.pack_count} onChange={(e) => setForm({ ...form, pack_count: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="restock-ps" className="form-label">Isi / kemasan ({selectedProduct?.unit ?? 'satuan'}) *</label>
                  <input id="restock-ps" type="number" className="form-input" placeholder="1000" min="0.001" step="0.001" required
                    value={form.pack_size} onChange={(e) => setForm({ ...form, pack_size: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="restock-pp" className="form-label">Harga / kemasan *</label>
                  <input id="restock-pp" type="number" className="form-input" placeholder="20000" min="1" required
                    value={form.pack_price} onChange={(e) => setForm({ ...form, pack_price: e.target.value })} />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="restock-qty" className="form-label">Jumlah masuk ({selectedProduct?.unit ?? 'satuan'}) *</label>
                  <input id="restock-qty" type="number" className="form-input" placeholder="0" min="0.001" step="0.001" required
                    value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="restock-cost" className="form-label">Harga beli / {selectedProduct?.unit ?? 'satuan'} (Rp) *</label>
                  <input id="restock-cost" type="number" className="form-input" placeholder="20" min="0.0001" step="0.0001" required
                    value={form.unit_cost} onChange={(e) => setForm({ ...form, unit_cost: e.target.value })} />
                </div>
              </div>
            )}

            {/* Live HPP Preview Box */}
            {previewLoading && (
              <div className="p-3 rounded-control bg-ground text-xs text-ink-70">
                Menghitung pratinjau HPP baru…
              </div>
            )}
            {preview && !previewLoading && (
              <div className="bg-kopi-10 border border-kopi/25 rounded-control p-4 flex flex-col gap-2 text-sm">
                <div className="flex items-center gap-2 font-semibold text-kopi">
                  <Info size={16} aria-hidden="true" />
                  <span>
                    HPP baru ({preview.method === 'fifo' ? 'FIFO' : 'rata-rata tertimbang'})
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 items-center text-center pt-1">
                  <div>
                    <p className="text-xs text-ink-70">HPP Sebelum</p>
                    <p className="font-bold tabular text-ink">{fmtCost(preview.cost_before)}</p>
                  </div>
                  <div className="text-kopi font-bold">→</div>
                  <div>
                    <p className="text-xs text-ink-70">HPP Sesudah</p>
                    <p className="font-bold tabular text-kopi text-base">{fmtCost(preview.cost_after)}</p>
                  </div>
                </div>
                <p className="text-xs text-ink-70 text-center">
                  Masuk {fmtCost(preview.unit_cost)}/{preview.unit} · stok baru <strong className="tabular">{fmtQty(preview.stock_after, preview.unit)}</strong>
                </p>
              </div>
            )}

            <div>
              <label htmlFor="restock-supplier" className="form-label">Pemasok</label>
              <input
                id="restock-supplier"
                type="text"
                className="form-input"
                placeholder="Nama pemasok (opsional)"
                value={form.supplier}
                onChange={(e) => setForm({ ...form, supplier: e.target.value })}
              />
            </div>

            <div>
              <label htmlFor="restock-note" className="form-label">Catatan</label>
              <input
                id="restock-note"
                type="text"
                className="form-input"
                placeholder="Catatan pembelian (opsional)"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </div>

            <button type="submit" disabled={mutation.isPending} className="btn btn-primary btn-lg w-full">
              {mutation.isPending ? 'Menyimpan…' : 'Simpan Restock'}
            </button>
          </form>
        </section>

        {/* RIGHT: Recent restock history */}
        <section className="lg:col-span-7 table-wrapper bg-surface">
          <div className="px-5 py-4 border-b border-line">
            <h2 className="font-display font-semibold text-ink text-lg">Riwayat Restock Terbaru</h2>
          </div>
          {isError ? (
            <ErrorState message="Gagal memuat riwayat restock." onRetry={() => refetch()} />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Bahan</th>
                  <th className="text-right">Qty</th>
                  <th className="text-right">Harga / satuan</th>
                  <th className="text-right">HPP Sebelum</th>
                  <th className="text-right">HPP Sesudah</th>
                  <th>Pemasok</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <TableSkeleton rows={6} cols={7} />
                ) : restocks.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <EmptyState icon={Truck} title="Belum ada riwayat restock" message="Catat barang masuk melalui formulir di sebelah kiri." />
                    </td>
                  </tr>
                ) : (
                  restocks.map((r) => (
                    <tr key={r.id}>
                      <td className="text-ink-70 text-xs">{fmtDate(r.received_at)}</td>
                      <td>
                        <p className="font-medium text-ink">{r.product_name}</p>
                        <p className="text-xs text-ink-45">Oleh {r.user_name}</p>
                      </td>
                      <td className="text-right tabular font-semibold">{fmtQty(r.qty, r.unit)}</td>
                      <td className="text-right tabular">{fmtCost(r.unit_cost)}</td>
                      <td className="text-right tabular text-ink-45">{fmtCost(r.cost_before)}</td>
                      <td className="text-right tabular font-semibold text-kopi">{fmtCost(r.cost_after)}</td>
                      <td className="text-ink-70 text-sm">{r.supplier || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </div>
  )
}

import React, { useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { Download, Plus, FileText, Trash2, Pencil } from 'lucide-react'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts'
import api from '../lib/api'
import { fmt, fmtParen, pct } from '../lib/fmt'
import Modal from '../components/ui/Modal'
import { useToast } from '../components/ui/Toast'
import { CardSkeleton, ErrorState } from '../components/ui/States'

const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

export default function LaporanPage() {
  const toast = useToast()
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [expenseModalOpen, setExpenseModalOpen] = useState(false)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['profit-loss', year, month],
    queryFn: () => api.get(`/reports/profit-loss?year=${year}&month=${month}`).then((r) => r.data.data),
  })

  const editExpense = async (exp) => {
    const input = window.prompt(`Ubah nominal beban "${exp.category}" (Rp):`, String(exp.amount))
    if (input === null) return
    const amount = parseInt(String(input).replace(/\D/g, ''), 10)
    if (!amount || amount < 1) { toast('Nominal tidak valid', 'warning'); return }
    try {
      await api.put(`/reports/expenses/${exp.id}`, { amount })
      toast('Beban operasional diperbarui', 'success')
      refetch()
    } catch (err) {
      toast(err?.response?.data?.message ?? 'Gagal memperbarui beban', 'error')
    }
  }

  const deleteExpense = async (exp) => {
    if (!window.confirm(`Hapus beban "${exp.category}" sebesar ${fmt(exp.amount)}?`)) return
    try {
      await api.delete(`/reports/expenses/${exp.id}`)
      toast('Beban operasional dihapus', 'success')
      refetch()
    } catch (err) {
      toast(err?.response?.data?.message ?? 'Gagal menghapus beban', 'error')
    }
  }

  const downloadReport = async (format) => {
    try {
      const res = await api.get(
        `/reports/profit-loss/export?year=${year}&month=${month}&format=${format}`,
        { responseType: 'blob' }
      )
      const contentType = String(res.headers?.['content-type'] || '')
      if (format === 'pdf' && !contentType.includes('application/pdf')) {
        throw new Error('Respons server bukan file PDF')
      }
      const mime = format === 'pdf' ? 'application/pdf' : 'text/csv;charset=utf-8'
      const blob = new Blob([res.data], { type: mime })
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = `laporan-laba-rugi-${year}-${String(month).padStart(2, '0')}.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch {
      toast(`Gagal mengunduh laporan ${format.toUpperCase()}`, 'error')
    }
  }

  const trendData = data?.margin_trend ?? []

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Laporan Laba Rugi</h1>
          <p className="text-sm text-ink-70 mt-0.5">Laporan laba rugi bulanan, beban operasional, dan tren margin kotor</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="pl-month" className="sr-only">Bulan</label>
          <select
            id="pl-month"
            className="form-select"
            value={month}
            onChange={(e) => setMonth(parseInt(e.target.value, 10))}
            style={{ width: 150 }}
          >
            {MONTHS.map((m, i) => (
              <option key={i + 1} value={i + 1}>{m}</option>
            ))}
          </select>

          <label htmlFor="pl-year" className="sr-only">Tahun</label>
          <select
            id="pl-year"
            className="form-select"
            value={year}
            onChange={(e) => setYear(parseInt(e.target.value, 10))}
            style={{ width: 105 }}
          >
            {[now.getFullYear() - 1, now.getFullYear()].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>

          <button type="button" onClick={() => setExpenseModalOpen(true)} className="btn btn-secondary gap-1.5">
            <Plus size={16} aria-hidden="true" /> Catat Beban
          </button>

          <button type="button" onClick={() => downloadReport('pdf')} className="btn btn-primary gap-1.5">
            <FileText size={16} aria-hidden="true" /> Unduh PDF
          </button>
        </div>
      </div>

      {isError ? (
        <div className="card p-6">
          <ErrorState message="Gagal memuat laporan laba rugi." onRetry={() => refetch()} />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Income Statement (P&L) */}
          <section className="lg:col-span-7 card p-6">
            <div className="flex items-center justify-between border-b border-line pb-3 mb-4">
              <h2 className="font-display font-bold text-ink" style={{ fontSize: 18 }}>
                Laba Rugi: {MONTHS[month - 1]} {year}
              </h2>
              <span className="badge badge-aman">Final Server</span>
            </div>

            {isLoading ? (
              <div className="flex flex-col gap-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="skeleton h-4 rounded w-full" />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <PLRow label="Omzet (tanpa pajak)" value={fmt(data?.revenue ?? 0)} bold />
                <PLRow label="Harga Pokok Penjualan (HPP)" value={fmtParen(data?.total_cogs ?? 0)} indent negative />
                <PLRow
                  label="Laba Kotor"
                  value={`+${fmt(data?.gross_profit ?? 0)}`}
                  sub={`Margin kotor ${pct(data?.gross_margin)}`}
                  total
                  positive
                />

                <div className="h-px bg-line my-3" />
                <p className="text-ink-70 font-bold uppercase text-xs tracking-widest mb-1">
                  Beban Operasional
                </p>
                {(data?.expenses ?? []).length === 0 ? (
                  <p className="text-xs text-ink-45 pl-4 py-1">Belum ada beban tercatat pada bulan ini.</p>
                ) : (
                  (data?.expenses ?? []).map((exp, idx) => (
                    <div key={exp.id ?? `${exp.category}-${idx}`} className="flex items-center gap-1">
                      <div className="flex-1">
                        <PLRow label={exp.category} value={fmtParen(exp.amount)} indent negative />
                      </div>
                      {exp.id && (
                        <>
                          <button type="button" onClick={() => editExpense(exp)} className="w-8 h-8 flex items-center justify-center rounded-control text-ink-45 hover:text-ink" aria-label={`Ubah beban ${exp.category}`}>
                            <Pencil size={14} aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => deleteExpense(exp)} className="w-8 h-8 flex items-center justify-center rounded-control text-ink-45 hover:text-kritis" aria-label={`Hapus beban ${exp.category}`}>
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </>
                      )}
                    </div>
                  ))
                )}
                <PLRow label="Total Beban Operasional" value={fmtParen(data?.total_expenses ?? 0)} total negative />

                <div className="h-px bg-line my-3" />
                <PLRow
                  label="Laba Bersih"
                  value={data?.net_profit >= 0 ? `+${fmt(data?.net_profit ?? 0)}` : fmtParen(data?.net_profit ?? 0)}
                  sub={`Margin bersih ${pct(data?.net_margin)}`}
                  total
                  large
                  positive={(data?.net_profit ?? 0) >= 0}
                  negative={(data?.net_profit ?? 0) < 0}
                />
                <p className="text-xs text-ink-45 mt-2">
                  Pajak dipungut bulan ini {fmt(data?.total_tax ?? 0)} — titipan, tidak termasuk omzet maupun laba.
                </p>
              </div>
            )}
          </section>

          {/* RIGHT: Inventory valuation, 6-month gross margin trend, export panel */}
          <div className="lg:col-span-5 flex flex-col gap-6">
            {isLoading ? (
              <CardSkeleton />
            ) : (
              <div className="stat-card">
                <p className="stat-card-label">Nilai Aset Persediaan</p>
                <p className="stat-card-value text-ink mt-2">{fmt(data?.inventory_value ?? 0)}</p>
                <p className="text-xs text-ink-70 mt-1">Nilai stok aktif saat ini berdasarkan metode HPP aktif</p>
              </div>
            )}

            <section className="card p-5">
              <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
                Tren Margin Kotor 6 Bulan
              </h2>
              {isLoading ? (
                <div className="skeleton h-48 rounded" />
              ) : (
                <ResponsiveContainer width="100%" height={210}>
                  <LineChart data={trendData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E6E0D8" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#4A423B' }} />
                    <YAxis unit="%" tick={{ fontSize: 11, fill: '#4A423B' }} domain={[0, 100]} />
                    <Tooltip formatter={(v) => [`${v}%`, 'Margin Kotor']} />
                    <Line
                      type="monotone"
                      dataKey="gross_margin"
                      name="Margin Kotor"
                      stroke="#1D6B55"
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: '#1D6B55' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </section>

            {/* Dark export panel */}
            <div className="rounded-card bg-ink text-white p-5 flex flex-col gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-white/60">Ekspor Laporan</p>
                <p className="text-sm text-white/80 mt-1">
                  Unduh laporan laba rugi periode {MONTHS[month - 1]} {year} untuk pembukuan.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 mt-1">
                <button type="button" onClick={() => downloadReport('pdf')} className="btn btn-primary flex-1 gap-2">
                  <FileText size={16} aria-hidden="true" /> Unduh PDF
                </button>
                <button
                  type="button"
                  onClick={() => downloadReport('csv')}
                  className="btn bg-white/10 text-white border border-white/20 hover:bg-white/20 flex-1 gap-2"
                >
                  <Download size={16} aria-hidden="true" /> Ekspor CSV
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ExpenseModal
        open={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        year={year}
        month={month}
        onSuccess={() => {
          setExpenseModalOpen(false)
          refetch()
        }}
      />
    </div>
  )
}

function PLRow({ label, value, indent, total, bold, large, sub, positive, negative }) {
  const valueColor = positive ? 'text-laba' : negative ? 'text-kritis' : 'text-ink'
  return (
    <div className={`flex items-center justify-between py-2 ${total ? 'border-t border-line mt-1 pt-2.5' : ''}`}>
      <div className={indent ? 'pl-4' : ''}>
        <p className={`text-sm ${total || bold ? 'font-bold text-ink' : 'text-ink-70'}`}>{label}</p>
        {sub && <p className="text-xs text-ink-70">{sub}</p>}
      </div>
      <p className={`tabular ${large ? 'font-display font-bold text-xl' : total || bold ? 'font-bold text-sm' : 'text-sm'} ${valueColor}`}>
        {value}
      </p>
    </div>
  )
}

function ExpenseModal({ open, onClose, year, month, onSuccess }) {
  const toast = useToast()
  const [form, setForm] = useState({ category: '', amount: '', note: '' })

  const categories = [
    'Gaji dan Upah',
    'Sewa Tempat',
    'Listrik, Air, Internet',
    'Hosting dan Domain',
    'Perlengkapan Operasional',
    'Bahan Habis Pakai',
    'Lain-lain',
  ]

  const mutation = useMutation({
    mutationFn: (payload) => api.post('/reports/expenses', payload),
    onSuccess: () => {
      toast('Beban operasional berhasil dicatat', 'success')
      setForm({ category: '', amount: '', note: '' })
      onSuccess()
    },
    onError: () => toast('Gagal menyimpan beban operasional', 'error'),
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    const period = `${year}-${String(month).padStart(2, '0')}-01`
    mutation.mutate({
      period,
      category: form.category,
      amount: parseInt(form.amount, 10),
      note: form.note.trim() || null,
    })
  }

  return (
    <Modal open={open} onClose={onClose} title="Tambah Beban Operasional" size="sm">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="exp-cat" className="form-label">Kategori *</label>
          <select
            id="exp-cat"
            className="form-select"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
            required
          >
            <option value="">Pilih kategori</option>
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="exp-amount" className="form-label">Jumlah (Rp) *</label>
          <input
            id="exp-amount"
            type="number"
            className="form-input"
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
            required
            min="1"
            placeholder="0"
          />
        </div>
        <div>
          <label htmlFor="exp-note" className="form-label">Catatan</label>
          <input
            id="exp-note"
            type="text"
            className="form-input"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="Opsional"
          />
        </div>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Batal</button>
          <button type="submit" disabled={mutation.isPending} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

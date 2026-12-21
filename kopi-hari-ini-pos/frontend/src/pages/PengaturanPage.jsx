import React, { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import api from '../lib/api'
import { useToast } from '../components/ui/Toast'
import { ErrorState } from '../components/ui/States'

export default function PengaturanPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const [form, setForm] = useState(null)

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get('/settings').then((r) => r.data.data),
  })

  useEffect(() => {
    if (data) {
      setForm(data)
    }
  }, [data])

  const mutation = useMutation({
    mutationFn: (payload) => api.put('/settings', payload),
    onSuccess: (res) => {
      setForm(res.data.data)
      qc.invalidateQueries({ queryKey: ['settings'] })
      qc.invalidateQueries({ queryKey: ['hpp'] })
      toast('Pengaturan toko disimpan', 'success')
    },
    onError: () => toast('Gagal menyimpan pengaturan', 'error'),
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!form) return
    mutation.mutate(form)
  }

  if (isError) {
    return (
      <div className="card p-6 max-w-2xl">
        <ErrorState message="Gagal memuat pengaturan toko." onRetry={() => refetch()} />
      </div>
    )
  }

  if (isLoading || !form) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-8 h-8 border-4 border-line border-t-kopi rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 animate-fade-in max-w-2xl">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Pengaturan Toko</h1>
          <p className="text-sm text-ink-70 mt-0.5">Konfigurasi identitas struk, tarif pajak, dan metode perhitungan HPP</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-6">
        <section className="card p-6 flex flex-col gap-4">
          <h2 className="font-display font-semibold text-ink text-lg">Informasi Toko & Struk</h2>
          <div>
            <label htmlFor="set-name" className="form-label">Nama Toko</label>
            <input
              id="set-name"
              type="text"
              className="form-input"
              value={form.store_name ?? ''}
              onChange={(e) => setForm({ ...form, store_name: e.target.value })}
              required
            />
          </div>
          <div>
            <label htmlFor="set-addr" className="form-label">Alamat</label>
            <input
              id="set-addr"
              type="text"
              className="form-input"
              value={form.store_address ?? ''}
              onChange={(e) => setForm({ ...form, store_address: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="set-phone" className="form-label">Nomor Telepon</label>
            <input
              id="set-phone"
              type="text"
              className="form-input"
              value={form.store_phone ?? ''}
              onChange={(e) => setForm({ ...form, store_phone: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="set-footer" className="form-label">Pesan Bawah Struk</label>
            <input
              id="set-footer"
              type="text"
              className="form-input"
              value={form.receipt_footer ?? ''}
              onChange={(e) => setForm({ ...form, receipt_footer: e.target.value })}
              placeholder="Terima kasih telah berbelanja!"
            />
          </div>
        </section>

        <section className="card p-6 flex flex-col gap-4">
          <h2 className="font-display font-semibold text-ink text-lg">Keuangan & Metode HPP</h2>
          <div>
            <label htmlFor="set-tax" className="form-label">Pajak (%)</label>
            <input
              id="set-tax"
              type="number"
              className="form-input"
              value={form.tax_percent ?? '10'}
              onChange={(e) => setForm({ ...form, tax_percent: e.target.value })}
              min="0"
              max="100"
              step="0.5"
              style={{ width: 130 }}
            />
            <p className="text-ink-45 text-xs mt-1">Pajak ditambahkan otomatis ke subtotal setiap transaksi kasir</p>
          </div>

          <div>
            <p className="form-label">Metode Perhitungan HPP</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1">
              {[
                {
                  value: 'weighted_average',
                  label: 'Rata-rata Tertimbang',
                  desc: 'HPP diperbarui saat restock memakai rata-rata tertimbang nilai persediaan.',
                },
                {
                  value: 'fifo',
                  label: 'FIFO (First In First Out)',
                  desc: 'Stok lot tertua dikonsumsi lebih dulu saat terjadi penjualan.',
                },
              ].map((m) => (
                <label
                  key={m.value}
                  className={`p-4 rounded-card border-2 cursor-pointer transition-all ${
                    form.hpp_method === m.value
                      ? 'border-kopi bg-kopi-10'
                      : 'border-line hover:border-kopi/40'
                  }`}
                >
                  <input
                    type="radio"
                    name="hpp_method"
                    value={m.value}
                    checked={form.hpp_method === m.value}
                    onChange={(e) => setForm({ ...form, hpp_method: e.target.value })}
                    className="sr-only"
                  />
                  <p className={`font-semibold text-sm ${form.hpp_method === m.value ? 'text-kopi' : 'text-ink'}`}>
                    {m.label}
                  </p>
                  <p className="text-ink-70 text-xs mt-1">{m.desc}</p>
                </label>
              ))}
            </div>
          </div>
        </section>

        <button type="submit" disabled={mutation.isPending} className="btn btn-primary gap-2 self-start">
          <Save size={16} aria-hidden="true" />
          {mutation.isPending ? 'Menyimpan…' : 'Simpan Pengaturan'}
        </button>
      </form>
    </div>
  )
}

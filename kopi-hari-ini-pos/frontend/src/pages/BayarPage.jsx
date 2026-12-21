import React, { useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Banknote, QrCode, CreditCard, CheckCircle } from 'lucide-react'
import { v4 as uuidv4 } from 'uuid'
import api from '../lib/api'
import { fmt } from '../lib/fmt'
import { useCartStore, unitPrice, cartSubtotal, cartUsage } from '../store/cart'
import { useNetworkStore } from '../store/network'
import { useAuthStore } from '../store/auth'
import { useToast } from '../components/ui/Toast'
import { queueOfflineTransaction, deductCachedIngredients } from '../lib/db'
import { EmptyState } from '../components/ui/States'

const PAYMENT_METHODS = [
  { id: 'tunai', label: 'Tunai', icon: Banknote },
  { id: 'qris',  label: 'QRIS', icon: QrCode },
  { id: 'kartu', label: 'Kartu/EDC', icon: CreditCard },
]

function buildQuickCashOptions(total) {
  if (total <= 0) return []
  const candidates = new Set([total])
  const steps = [10000, 20000, 50000, 100000, 120000, 150000, 200000, 250000, 500000]
  for (const val of steps) {
    if (val > total && candidates.size < 4) {
      candidates.add(val)
    }
  }
  const roundedUp = Math.ceil(total / 10000) * 10000
  if (roundedUp > total && candidates.size < 4) candidates.add(roundedUp)
  return Array.from(candidates).sort((a, b) => a - b)
}

export default function BayarPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const { user } = useAuthStore()
  const { items: cart, tableLabel, taxPercent, clearCart } = useCartStore()
  const { isOnline, refreshPendingCount } = useNetworkStore()

  const subtotal = cartSubtotal(cart)
  const taxAmount = Math.round((subtotal * taxPercent) / 100)
  const total = subtotal + taxAmount

  const [payMethod, setPayMethod] = useState('tunai')
  const [paidAmount, setPaidAmount] = useState(String(total || ''))

  const quickOptions = useMemo(() => buildQuickCashOptions(total), [total])

  const parsedPaid = payMethod === 'tunai' ? parseInt(paidAmount || '0', 10) : total
  const change = payMethod === 'tunai' ? Math.max(0, parsedPaid - total) : 0
  const paidEnough = payMethod !== 'tunai' || parsedPaid >= total

  const checkoutMutation = useMutation({
    // Wajib 'always': default TanStack Query menunda mutation saat browser offline,
    // padahal checkout offline justru harus langsung disimpan ke antrean lokal.
    networkMode: 'always',
    mutationFn: async (payload) => {
      if (!isOnline) {
        const queued = await queueOfflineTransaction({
          ...payload,
          is_offline: true,
          estimated_subtotal: subtotal,
          estimated_tax: taxAmount,
          estimated_total: total,
          change_amount: change,
          user_name: user?.name,
          // Struk sementara: baris menu diikuti baris add-on miliknya
          cart_snapshot: cart.flatMap((i) => [
            {
              product_id: i.product.id,
              item_type: 'menu',
              product_name: i.product.name,
              qty: i.qty,
              unit_price: Number(i.product.selling_price),
              line_total: Number(i.product.selling_price) * i.qty,
            },
            ...i.addons.map((a) => ({
              product_id: a.id,
              item_type: 'addon',
              product_name: a.name,
              qty: i.qty,
              unit_price: Number(a.selling_price),
              line_total: Number(a.selling_price) * i.qty,
            })),
          ]),
        })
        await deductCachedIngredients(cartUsage(cart))
        await refreshPendingCount()
        return {
          offline: true,
          tx: {
            id: queued.temp_invoice_no,
            invoice_no: queued.temp_invoice_no,
            table_label: payload.table_label,
            subtotal,
            tax_amount: taxAmount,
            total,
            payment_method: payload.payment_method,
            paid_amount: payload.paid_amount,
            change_amount: change,
            is_offline: true,
            occurred_at: payload.occurred_at,
            user_name: user?.name,
            items: queued.cart_snapshot,
          },
        }
      }

      const res = await api.post('/transactions', payload)
      return { offline: false, tx: res.data.data, warnings: res.data.warnings ?? [] }
    },
    onSuccess: ({ offline, tx, warnings = [] }) => {
      sessionStorage.setItem(`khi_receipt_${tx.id}`, JSON.stringify(tx))
      clearCart()
      qc.invalidateQueries({ queryKey: ['pos-products'] })
      if (offline) {
        toast('Transaksi disimpan offline. Akan disinkron saat online.', 'warning')
      } else {
        toast('Pembayaran berhasil dicatat.', 'success')
      }
      warnings.forEach((w) => toast(w, 'warning'))
      navigate(`/kasir/struk/${tx.id}`, { replace: true })
    },
    onError: (err) => {
      toast(err?.response?.data?.message ?? 'Gagal memproses transaksi', 'error')
    },
  })

  if (cart.length === 0) {
    return (
      <div className="card p-8 max-w-lg mx-auto mt-8">
        <EmptyState
          title="Belum ada pesanan"
          message="Pilih produk di layar kasir sebelum melanjutkan ke pembayaran."
          action={
            <button type="button" onClick={() => navigate('/kasir')} className="btn btn-primary">
              Kembali ke Kasir
            </button>
          }
        />
      </div>
    )
  }

  const handleConfirm = (e) => {
    e.preventDefault()
    if (!paidEnough) {
      toast('Uang diterima kurang dari total pembayaran', 'warning')
      return
    }
    const clientUuid = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uuidv4()
    checkoutMutation.mutate({
      client_uuid: clientUuid,
      occurred_at: new Date().toISOString(),
      table_label: tableLabel || null,
      payment_method: payMethod,
      paid_amount: parsedPaid,
      items: cart.map((i) => ({
        product_id: i.product.id,
        qty: i.qty,
        addons: i.addons.map((a) => ({ product_id: a.id, qty: 1 })),
      })),
    })
  }

  return (
    <div className="flex flex-col gap-6 max-w-5xl mx-auto">
      <div className="page-header mb-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/kasir')}
            className="btn btn-secondary btn-sm gap-2"
          >
            <ArrowLeft size={16} aria-hidden="true" /> Kembali
          </button>
          <h1 className="page-title">Pembayaran</h1>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* LEFT: Order summary */}
        <section className="card p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <h2 className="font-display font-semibold text-ink text-lg">Ringkasan Pesanan</h2>
            <span className="text-sm text-ink-70">{tableLabel || 'Tanpa meja'}</span>
          </div>

          <div className="flex flex-col gap-2">
            {cart.map((item) => (
              <div key={item.key} className="flex justify-between items-center py-2 border-b border-line/50 text-sm">
                <div>
                  <p className="font-medium text-ink">{item.product.name}</p>
                  {item.addons.length > 0 && (
                    <p className="text-xs text-kopi">+ {item.addons.map((a) => a.name).join(', ')}</p>
                  )}
                  <p className="text-xs text-ink-45 tabular">
                    {fmt(unitPrice(item))} × {item.qty}
                  </p>
                </div>
                <span className="tabular font-semibold text-ink">
                  {fmt(unitPrice(item) * item.qty)}
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-line pt-3 flex flex-col gap-1.5 text-sm mt-auto">
            <div className="flex justify-between text-ink-70">
              <span>Subtotal</span>
              <span className="tabular">{fmt(subtotal)}</span>
            </div>
            <div className="flex justify-between text-ink-70">
              <span>Pajak ({taxPercent}%)</span>
              <span className="tabular">{fmt(taxAmount)}</span>
            </div>
            <div className="flex justify-between font-bold text-ink text-lg border-t border-line pt-2 mt-1">
              <span>Total Tagihan</span>
              <span className="tabular font-display text-kopi">{fmt(total)}</span>
            </div>
          </div>
        </section>

        {/* RIGHT: Payment method & confirmation */}
        <section className="card p-6">
          <form onSubmit={handleConfirm} className="flex flex-col gap-5">
            <div>
              <p className="form-label mb-2">Metode Pembayaran</p>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPayMethod(m.id)}
                    className={`min-h-[52px] px-3 py-2 rounded-control border flex flex-col items-center justify-center gap-1 text-sm font-semibold transition-all ${
                      payMethod === m.id
                        ? 'bg-kopi text-white border-kopi'
                        : 'bg-surface border-line text-ink-70 hover:border-kopi hover:text-kopi'
                    }`}
                  >
                    <m.icon size={18} aria-hidden="true" />
                    <span>{m.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {payMethod === 'tunai' ? (
              <div className="flex flex-col gap-3">
                <div>
                  <label htmlFor="paid-amount" className="form-label">Uang Diterima (Rp)</label>
                  <input
                    id="paid-amount"
                    type="number"
                    className="form-input text-lg font-bold tabular"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    min={total}
                    required
                  />
                </div>

                <div>
                  <p className="text-xs text-ink-45 mb-2 font-semibold uppercase tracking-wider">Nominal Cepat</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {quickOptions.map((amount, idx) => (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setPaidAmount(String(amount))}
                        className={`btn btn-sm border ${
                          Number(paidAmount) === amount
                            ? 'bg-kopi-10 border-kopi text-kopi'
                            : 'bg-surface border-line text-ink-70 hover:border-kopi'
                        }`}
                      >
                        {idx === 0 ? 'Pas' : fmt(amount)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-control bg-ground border border-line flex items-center justify-between">
                  <span className="text-sm font-semibold text-ink-70">Kembalian</span>
                  <span className={`font-display font-bold text-xl tabular ${paidEnough ? 'text-laba' : 'text-kritis'}`}>
                    {paidEnough ? fmt(change) : 'Kurang bayar'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-control bg-ground border border-line text-sm text-ink-70">
                Pastikan pembayaran melalui <strong>{payMethod === 'qris' ? 'QRIS' : 'Kartu/EDC'}</strong> sebesar{' '}
                <strong className="tabular text-ink">{fmt(total)}</strong> sudah terkonfirmasi sebelum mencetak struk.
              </div>
            )}

            <button
              type="submit"
              disabled={checkoutMutation.isPending || !paidEnough}
              className="btn btn-primary btn-lg w-full gap-2"
            >
              <CheckCircle size={18} aria-hidden="true" />
              {checkoutMutation.isPending ? 'Memproses Pembayaran…' : 'Konfirmasi & Cetak Struk'}
            </button>
          </form>
        </section>
      </div>
    </div>
  )
}

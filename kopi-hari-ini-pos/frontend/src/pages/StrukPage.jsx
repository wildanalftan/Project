import React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle, Printer, MessageCircle, WifiOff } from 'lucide-react'
import api from '../lib/api'
import { fmt, fmtDateTime } from '../lib/fmt'
import { ErrorState } from '../components/ui/States'

export default function StrukPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const cachedRaw = sessionStorage.getItem(`khi_receipt_${id}`)
  const cachedTx = cachedRaw ? JSON.parse(cachedRaw) : null
  const isTempOffline = String(id).startsWith('OFF-')

  const { data: fetchedTx, isLoading, isError, refetch } = useQuery({
    queryKey: ['transaction', id],
    queryFn: () => api.get(`/transactions/${id}`).then((r) => r.data.data),
    enabled: !isTempOffline && !cachedTx,
  })

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get('/settings').then((r) => r.data.data),
    staleTime: 1000 * 60 * 5,
    retry: false,
  })

  const tx = cachedTx || fetchedTx

  if (isLoading && !tx) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="w-8 h-8 border-4 border-line border-t-kopi rounded-full animate-spin" />
      </div>
    )
  }

  if ((isError || !tx) && !isLoading) {
    return (
      <div className="card p-8 max-w-lg mx-auto mt-8">
        <ErrorState message="Struk transaksi tidak ditemukan." onRetry={() => refetch()} />
      </div>
    )
  }

  const storeName = settings?.store_name || 'Kopi Hari Ini'
  const storeAddress = settings?.store_address || 'Jl. Merdeka No. 12, Bandung'
  const storePhone = settings?.store_phone || ''
  const footer = settings?.receipt_footer || 'Terima kasih telah berbelanja!'

  const handlePrint = () => window.print()

  const handleWhatsApp = () => {
    const lines = [
      `*${storeName}*`,
      `No. Struk: ${tx.invoice_no}`,
      `Tanggal: ${fmtDateTime(tx.occurred_at)}`,
      tx.table_label ? `Meja: ${tx.table_label}` : null,
      '------------------------',
      ...(tx.items || []).map(
        (item) => item.item_type === 'addon'
          ? `  + ${item.product_name} = ${fmt(item.line_total ?? item.unit_price * item.qty)}`
          : `${item.product_name} x${item.qty} = ${fmt(item.line_total ?? item.unit_price * item.qty)}`
      ),
      '------------------------',
      `Subtotal: ${fmt(tx.subtotal)}`,
      `Pajak: ${fmt(tx.tax_amount)}`,
      `*Total: ${fmt(tx.total)}*`,
      tx.change_amount > 0 ? `Kembalian: ${fmt(tx.change_amount)}` : null,
      '',
      footer,
    ]
      .filter(Boolean)
      .join('\n')

    window.open(`https://wa.me/?text=${encodeURIComponent(lines)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6">
      {/* Success header */}
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-full bg-laba-10 flex items-center justify-center flex-shrink-0">
          <CheckCircle size={24} className="text-laba" aria-hidden="true" />
        </div>
        <div>
          <h1 className="page-title" style={{ fontSize: 24 }}>Pembayaran berhasil</h1>
          <p className="text-sm text-ink-70">
            Struk {tx.invoice_no} siap dicetak atau dibagikan.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        {/* LEFT: Thermal 58mm preview */}
        <section className="card p-6 flex justify-center bg-surface-2">
          <div
            id="receipt-print"
            className="w-full max-w-[260px] bg-white border border-line p-4 font-mono text-xs text-ink flex flex-col gap-2"
          >
            <div className="text-center border-b border-dashed border-ink/30 pb-2">
              <p className="font-bold text-sm uppercase">{storeName}</p>
              <p className="text-[11px] text-ink-70">{storeAddress}</p>
              {storePhone && <p className="text-[11px] text-ink-70">{storePhone}</p>}
            </div>

            <div className="flex flex-col gap-0.5 text-[11px] border-b border-dashed border-ink/30 pb-2">
              <div className="flex justify-between">
                <span>No:</span>
                <span>{tx.invoice_no}</span>
              </div>
              <div className="flex justify-between">
                <span>Waktu:</span>
                <span>{fmtDateTime(tx.occurred_at)}</span>
              </div>
              {tx.user_name && (
                <div className="flex justify-between">
                  <span>Kasir:</span>
                  <span>{tx.user_name}</span>
                </div>
              )}
              {tx.table_label && (
                <div className="flex justify-between">
                  <span>Meja:</span>
                  <span>{tx.table_label}</span>
                </div>
              )}
              {tx.is_offline && (
                <p className="text-offline font-bold mt-1">Belum tersinkron</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5 border-b border-dashed border-ink/30 pb-2">
              {(tx.items || []).map((item, idx) => (
                <div key={idx} className={`flex justify-between gap-2 ${item.item_type === 'addon' ? 'pl-3 text-ink-70' : ''}`}>
                  <span className="truncate">
                    {item.item_type === 'addon' ? `+ ${item.product_name}` : `${item.product_name} ×${item.qty}`}
                  </span>
                  <span className="tabular flex-shrink-0">
                    {fmt(item.line_total ?? item.unit_price * item.qty)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-1 text-[11px]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular">{fmt(tx.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Pajak</span>
                <span className="tabular">{fmt(tx.tax_amount)}</span>
              </div>
              <div className="flex justify-between font-bold text-sm border-t border-dashed border-ink/30 pt-1 mt-1">
                <span>TOTAL</span>
                <span className="tabular">{fmt(tx.total)}</span>
              </div>
              <div className="flex justify-between">
                <span>Bayar ({String(tx.payment_method || '').toUpperCase()})</span>
                <span className="tabular">{fmt(tx.paid_amount)}</span>
              </div>
              {tx.change_amount > 0 && (
                <div className="flex justify-between font-bold">
                  <span>Kembalian</span>
                  <span className="tabular">{fmt(tx.change_amount)}</span>
                </div>
              )}
            </div>

            <p className="text-center text-[11px] text-ink-70 border-t border-dashed border-ink/30 pt-2 mt-1">
              {footer}
            </p>
          </div>
        </section>

        {/* RIGHT: Printer status & actions */}
        <section className="card p-6 flex flex-col gap-4">
          <div className="p-4 rounded-control bg-ground border border-line flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-ink-45">Status Printer</p>
              <p className="text-sm font-semibold text-ink mt-0.5">Thermal 58 mm Siap (Browser Print)</p>
            </div>
            <span className="badge badge-aman">Siap</span>
          </div>

          {tx.is_offline && (
            <div className="p-3 rounded-control bg-offline-10 border border-offline/20 text-offline text-xs flex items-center gap-2">
              <WifiOff size={15} aria-hidden="true" />
              <span>Struk ini memakai nomor sementara dan ditandai belum tersinkron.</span>
            </div>
          )}

          <button type="button" onClick={handlePrint} className="btn btn-secondary w-full gap-2">
            <Printer size={16} aria-hidden="true" />
            Cetak ulang struk
          </button>

          <button type="button" onClick={handleWhatsApp} className="btn btn-secondary w-full gap-2">
            <MessageCircle size={16} aria-hidden="true" />
            Kirim struk digital (WhatsApp)
          </button>

          <button type="button" onClick={() => navigate('/kasir')} className="btn btn-primary btn-lg w-full mt-2">
            Transaksi baru →
          </button>
        </section>
      </div>
    </div>
  )
}

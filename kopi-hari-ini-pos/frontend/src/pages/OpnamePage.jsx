import React, { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Lock, ClipboardList, CheckCircle, Clock } from 'lucide-react'
import api from '../lib/api'
import { fmtDate } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import Modal from '../components/ui/Modal'
import ConfirmDialog from '../components/ui/ConfirmDialog'
import { TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

export default function OpnamePage() {
  const qc = useQueryClient()
  const toast = useToast()

  const [newModalOpen, setNewModalOpen] = useState(false)
  const [sessionDate, setSessionDate] = useState(new Date().toISOString().slice(0, 10))
  const [sessionNote, setSessionNote] = useState('')
  const [detailSession, setDetailSession] = useState(null)
  const [confirmLock, setConfirmLock] = useState(null)

  const { data: sessions = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['opname'],
    queryFn: () => api.get('/opname').then((r) => r.data.data ?? []),
  })

  const createMutation = useMutation({
    mutationFn: (payload) => api.post('/opname', payload),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['opname'] })
      setNewModalOpen(false)
      setSessionNote('')
      setDetailSession(res.data.data)
      toast('Sesi opname dibuat. Mulai isi hasil hitung fisik.', 'success')
    },
    onError: () => toast('Gagal membuat sesi opname', 'error'),
  })

  const lockMutation = useMutation({
    mutationFn: (id) => api.post(`/opname/${id}/lock`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opname'] })
      qc.invalidateQueries({ queryKey: ['products'] })
      qc.invalidateQueries({ queryKey: ['stock-movements'] })
      setConfirmLock(null)
      setDetailSession(null)
      toast('Sesi dikunci. Stok sistem telah disesuaikan.', 'success')
    },
    onError: (err) => toast(err?.response?.data?.message ?? 'Gagal mengunci sesi', 'error'),
  })

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Stock Opname</h1>
          <p className="text-sm text-ink-70 mt-0.5">Cocokkan stok sistem dengan hasil hitung fisik gudang</p>
        </div>
        <button type="button" onClick={() => setNewModalOpen(true)} className="btn btn-primary gap-2">
          <Plus size={16} aria-hidden="true" /> Sesi Opname Baru
        </button>
      </div>

      <div className="table-wrapper bg-surface">
        {isError ? (
          <ErrorState message="Gagal memuat daftar sesi opname." onRetry={() => refetch()} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Petugas</th>
                <th>Status</th>
                <th>Catatan</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeleton rows={5} cols={5} />
              ) : sessions.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <EmptyState
                      icon={ClipboardList}
                      title="Belum ada sesi stock opname"
                      message="Buat sesi baru untuk mulai mencocokkan stok fisik."
                    />
                  </td>
                </tr>
              ) : (
                sessions.map((s) => (
                  <tr key={s.id}>
                    <td className="text-ink font-medium">{fmtDate(s.session_date)}</td>
                    <td className="text-ink-70">{s.user_name}</td>
                    <td>
                      <span className={`badge ${s.status === 'locked' ? 'badge-locked' : 'badge-draft'}`}>
                        {s.status === 'locked' ? (
                          <><CheckCircle size={12} aria-hidden="true" /> Dikunci</>
                        ) : (
                          <><Clock size={12} aria-hidden="true" /> Draft opname</>
                        )}
                      </span>
                    </td>
                    <td className="text-ink-70 text-sm">{s.note || '-'}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await api.get(`/opname/${s.id}`)
                            setDetailSession(res.data.data)
                          }}
                          className="btn btn-secondary btn-sm"
                        >
                          {s.status === 'locked' ? 'Lihat Detail' : 'Hitung Stok'}
                        </button>
                        {s.status === 'draft' && (
                          <button
                            type="button"
                            onClick={() => setConfirmLock(s.id)}
                            className="btn btn-sm gap-1.5 text-kopi border border-kopi hover:bg-kopi-10"
                          >
                            <Lock size={13} aria-hidden="true" /> Kunci
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* New session modal */}
      <Modal open={newModalOpen} onClose={() => setNewModalOpen(false)} title="Buat Sesi Opname Baru" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            createMutation.mutate({ session_date: sessionDate, note: sessionNote.trim() || null })
          }}
          className="flex flex-col gap-4"
        >
          <p className="text-ink-70 text-sm leading-relaxed">
            Sesi opname akan mengambil snapshot stok seluruh bahan baku aktif saat ini untuk dicocokkan dengan stok fisik gudang.
          </p>
          <div>
            <label htmlFor="opname-date" className="form-label">Tanggal Penghitungan</label>
            <input
              id="opname-date"
              type="date"
              className="form-input"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="opname-note" className="form-label">Catatan (opsional)</label>
            <input
              id="opname-note"
              type="text"
              className="form-input"
              placeholder="Contoh: Opname akhir pekan"
              value={sessionNote}
              onChange={(e) => setSessionNote(e.target.value)}
            />
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={() => setNewModalOpen(false)} className="btn btn-secondary flex-1">
              Batal
            </button>
            <button type="submit" disabled={createMutation.isPending} className="btn btn-primary flex-1">
              {createMutation.isPending ? 'Membuat…' : 'Buat Sesi'}
            </button>
          </div>
        </form>
      </Modal>

      {detailSession && (
        <OpnameDetailModal
          session={detailSession}
          onClose={() => setDetailSession(null)}
          onLock={(id) => setConfirmLock(id)}
          onSaved={(updated) => setDetailSession(updated)}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmLock)}
        onClose={() => setConfirmLock(null)}
        onConfirm={() => lockMutation.mutate(confirmLock)}
        loading={lockMutation.isPending}
        title="Kunci & Sesuaikan Stok?"
        message="Setelah sesi dikunci, stok sistem akan disesuaikan sesuai hasil hitung fisik dan dicatat di buku besar riwayat stok. Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Kunci & sesuaikan stok"
        danger
      />
    </div>
  )
}

function OpnameDetailModal({ session, onClose, onLock, onSaved }) {
  const toast = useToast()
  const [edits, setEdits] = useState({})
  const [notes, setNotes] = useState({})
  const [saving, setSaving] = useState(false)

  const items = session.items ?? []
  const isLocked = session.status === 'locked'

  let countedCount = 0
  let deficitCount = 0
  let surplusCount = 0

  items.forEach((item) => {
    const val = edits[item.product_id] !== undefined ? edits[item.product_id] : (item.physical_qty ?? '')
    if (val !== '' && val !== null) {
      countedCount += 1
      const diff = parseFloat(val) - parseFloat(item.system_qty)
      if (diff < -0.0001) deficitCount += 1
      else if (diff > 0.0001) surplusCount += 1
    }
  })

  const buildPayload = () =>
    items.map((item) => {
      const raw = edits[item.product_id] !== undefined ? edits[item.product_id] : item.physical_qty
      const noteVal = notes[item.product_id] !== undefined ? notes[item.product_id] : item.note
      return {
        product_id: item.product_id,
        physical_qty: raw !== '' && raw !== null && raw !== undefined ? parseFloat(raw) : null,
        note: noteVal || null,
      }
    })

  const handleSaveDraft = async () => {
    setSaving(true)
    try {
      const res = await api.put(`/opname/${session.id}/items`, { items: buildPayload() })
      onSaved(res.data.data)
      toast('Draft stock opname disimpan.', 'success')
    } catch {
      toast('Gagal menyimpan draft opname', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveAndLock = async () => {
    setSaving(true)
    try {
      const res = await api.put(`/opname/${session.id}/items`, { items: buildPayload() })
      onSaved(res.data.data)
      onLock(session.id)
    } catch {
      toast('Gagal menyimpan perubahan sebelum mengunci', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Opname ${fmtDate(session.session_date)} (${isLocked ? 'Dikunci' : 'Draft'})`}
      size="full"
    >
      <div className="flex flex-col gap-4">
        <div className="table-wrapper max-h-[56vh] overflow-y-auto">
          <table className="table">
            <thead className="sticky top-0 z-10">
              <tr>
                <th>Bahan</th>
                <th className="text-right">Stok Sistem</th>
                <th className="text-right">Stok Fisik</th>
                <th className="text-right">Selisih</th>
                <th>Catatan</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const physVal =
                  edits[item.product_id] !== undefined
                    ? edits[item.product_id]
                    : item.physical_qty ?? ''
                const noteVal =
                  notes[item.product_id] !== undefined ? notes[item.product_id] : item.note ?? ''
                const physical = physVal !== '' && physVal !== null ? parseFloat(physVal) : null
                const diff = physical !== null ? physical - parseFloat(item.system_qty) : null

                let diffStyle = 'text-ink-70'
                let rowHighlight = ''
                if (diff !== null) {
                  if (diff < -0.0001) {
                    diffStyle = 'text-kritis bg-kritis-10 px-2 py-1 rounded'
                    rowHighlight = 'bg-kritis-10/30'
                  } else if (diff > 0.0001) {
                    diffStyle = 'text-laba bg-laba-10 px-2 py-1 rounded'
                    rowHighlight = 'bg-laba-10/30'
                  }
                }

                return (
                  <tr key={item.product_id} className={rowHighlight}>
                    <td>
                      <p className="font-medium text-ink">{item.product_name}</p>
                      <p className="text-ink-45 text-xs font-mono">
                        {item.product_sku} · {item.unit}
                      </p>
                    </td>
                    <td className="text-right tabular font-medium">{parseFloat(item.system_qty)}</td>
                    <td className="text-right">
                      {isLocked ? (
                        <span className="tabular font-semibold">{item.physical_qty ?? '-'}</span>
                      ) : (
                        <input
                          type="number"
                          aria-label={`Stok fisik ${item.product_name}`}
                          className="form-input text-right ml-auto"
                          style={{ width: 110, height: 40 }}
                          placeholder="-"
                          value={physVal}
                          min="0"
                          step="0.001"
                          onChange={(e) => setEdits({ ...edits, [item.product_id]: e.target.value })}
                        />
                      )}
                    </td>
                    <td className="text-right">
                      {diff !== null ? (
                        <span className={`tabular font-bold text-sm inline-block ${diffStyle}`}>
                          {diff > 0 ? '+' : ''}
                          {diff.toFixed(3).replace(/\.?0+$/, '')}
                        </span>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>
                      {isLocked ? (
                        <span className="text-sm text-ink-70">{item.note || '-'}</span>
                      ) : (
                        <input
                          type="text"
                          aria-label={`Catatan ${item.product_name}`}
                          className="form-input"
                          style={{ height: 40 }}
                          placeholder="Catatan selisih"
                          value={noteVal}
                          onChange={(e) => setNotes({ ...notes, [item.product_id]: e.target.value })}
                        />
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Footer summary */}
        <div className="p-4 bg-ground rounded-control border border-line flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <span className="font-semibold text-ink">
              Bahan diperiksa: <span className="tabular">{countedCount} / {items.length}</span>
            </span>
            <span className="badge badge-habis">Selisih kurang: {deficitCount}</span>
            <span className="badge badge-aman">Selisih lebih: {surplusCount}</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Tutup
            </button>
            {!isLocked && (
              <>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={saving}
                  className="btn btn-secondary"
                >
                  {saving ? 'Menyimpan…' : 'Simpan sebagai draft'}
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndLock}
                  disabled={saving}
                  className="btn btn-primary gap-2"
                >
                  <Lock size={15} aria-hidden="true" /> Kunci & sesuaikan stok
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}

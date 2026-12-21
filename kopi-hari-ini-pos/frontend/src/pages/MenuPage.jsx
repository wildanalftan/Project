import React, { useState, useEffect, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Edit2, Power, BookOpen, Trash2, History, Coffee } from 'lucide-react'
import api from '../lib/api'
import { fmt, fmtCost, fmtQty, fmtDateTime, pct, menuStatus } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import Modal from '../components/ui/Modal'
import { TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

const TABS = [
  { id: 'menu', label: 'Menu' },
  { id: 'addon', label: 'Add-on' },
]

/**
 * Menu & Add-on yang dijual beserta resepnya (bahan × takaran).
 * Setiap perubahan resep disimpan sebagai versi baru; transaksi lama tetap memakai HPP versinya.
 */
export default function MenuPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const [tab, setTab] = useState('menu')
  const [search, setSearch] = useState('')
  const [formItem, setFormItem] = useState(undefined)   // undefined = tertutup, null = baru
  const [recipeItem, setRecipeItem] = useState(null)

  const { data: resData, isLoading, isError, refetch } = useQuery({
    queryKey: ['products', tab, search],
    queryFn: () => {
      const params = new URLSearchParams({ type: tab, per_page: 'all' })
      if (search.trim()) params.set('search', search.trim())
      return api.get(`/products?${params}`).then((r) => r.data)
    },
  })
  const rows = resData?.data ?? []

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories').then((r) => r.data.data ?? []),
    staleTime: Infinity,
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }) => api.put(`/products/${id}`, { is_active }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); toast('Status diperbarui', 'success') },
    onError: () => toast('Gagal memperbarui status', 'error'),
  })

  const noun = tab === 'menu' ? 'menu' : 'add-on'

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Menu & Resep</h1>
          <p className="text-sm text-ink-70 mt-0.5">Harga jual, resep bahan per porsi, HPP otomatis, dan ketersediaan dari stok bahan</p>
        </div>
        <button type="button" onClick={() => setFormItem(null)} className="btn btn-primary gap-2">
          <Plus size={16} aria-hidden="true" /> {tab === 'menu' ? 'Menu baru' : 'Add-on baru'}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-2" role="tablist" aria-label="Jenis item jual">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
              className={`chip ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-48">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-45" aria-hidden="true" />
          <label htmlFor="menu-search" className="sr-only">Cari {noun}</label>
          <input id="menu-search" type="search" className="form-input pl-9" placeholder={`Cari nama ${noun} atau SKU…`}
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="table-wrapper bg-surface">
        {isError ? (
          <ErrorState message={`Gagal memuat ${noun}.`} onRetry={() => refetch()} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>{tab === 'menu' ? 'Menu' : 'Add-on'}</th>
                <th className="text-right">Harga Jual</th>
                <th className="text-right">HPP / porsi</th>
                <th className="text-right">Margin</th>
                <th>Resep</th>
                <th>Ketersediaan</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeleton rows={8} cols={7} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      icon={Coffee}
                      title={search ? `${noun} tidak ditemukan` : `Belum ada ${noun}`}
                      message={tab === 'menu'
                        ? 'Buat menu, lalu susun resepnya dari bahan baku. Untuk barang yang dibeli jadi (pastry, kue), centang "Barang jadi".'
                        : 'Add-on (mis. Extra Shot) dipilih kasir per pesanan dan memotong stok bahannya sendiri.'}
                    />
                  </td>
                </tr>
              ) : (
                rows.map((m) => {
                  const st = menuStatus(m)
                  return (
                    <tr key={m.id}>
                      <td>
                        <p className="font-medium text-ink">{m.name}</p>
                        <p className="text-xs text-ink-45">{m.category_name || '-'} · <span className="font-mono">{m.sku}</span></p>
                        {!m.is_active && <span className="badge badge-draft mt-1">Nonaktif</span>}
                      </td>
                      <td className="text-right tabular font-semibold text-ink">{fmt(m.selling_price)}</td>
                      <td className="text-right tabular text-ink-70">{m.recipe_version ? fmt(m.hpp) : '-'}</td>
                      <td className={`text-right tabular font-semibold ${m.margin_percent < 0 ? 'text-kritis' : m.margin_percent < 40 ? 'text-perhatian' : 'text-laba'}`}>
                        {m.recipe_version ? pct(m.margin_percent) : '-'}
                      </td>
                      <td className="text-xs text-ink-70">
                        {m.recipe_version ? (
                          <>
                            <span className="badge badge-locked">v{m.recipe_version}</span>{' '}
                            {m.recipe_items.map((i) => `${i.ingredient_name} ${fmtQty(i.qty, i.unit)}`).join(', ')}
                          </>
                        ) : (
                          <span className="text-kritis font-semibold">Belum ada resep</span>
                        )}
                      </td>
                      <td><span className={`badge ${st.cls}`} title={(m.warnings || []).join(' ')}>{st.label}</span></td>
                      <td>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => setRecipeItem(m)} className="btn btn-primary btn-sm gap-1.5">
                            <BookOpen size={14} aria-hidden="true" /> Resep
                          </button>
                          <button type="button" onClick={() => setFormItem(m)} className="btn btn-secondary btn-sm" aria-label={`Ubah ${m.name}`}>
                            <Edit2 size={14} aria-hidden="true" />
                          </button>
                          <button type="button" onClick={() => toggleMutation.mutate({ id: m.id, is_active: !m.is_active })}
                            className={`btn btn-sm ${m.is_active ? 'btn-ghost text-ink-70' : 'btn-secondary text-laba'}`}
                            aria-label={m.is_active ? `Nonaktifkan ${m.name}` : `Aktifkan ${m.name}`}>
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

      <SellableFormModal
        open={formItem !== undefined}
        item={formItem ?? null}
        type={tab}
        categories={categories}
        onClose={() => setFormItem(undefined)}
        onSaved={(created) => {
          setFormItem(undefined)
          qc.invalidateQueries({ queryKey: ['products'] })
          if (created && !created.recipe_version) setRecipeItem(created) // langsung susun resep
        }}
      />
      <RecipeModal item={recipeItem} onClose={() => setRecipeItem(null)} onSaved={() => qc.invalidateQueries({ queryKey: ['products'] })} />
    </div>
  )
}

function SellableFormModal({ open, item, type, categories, onClose, onSaved }) {
  const toast = useToast()
  const [form, setForm] = useState({})
  const [errorMsg, setErrorMsg] = useState('')
  const isMenu = (item?.type ?? type) === 'menu'

  useEffect(() => {
    setErrorMsg('')
    setForm({
      category_id: item?.category_id ?? '',
      sku: item?.sku ?? '',
      name: item?.name ?? '',
      selling_price: item?.selling_price ?? '',
      is_active: item?.is_active ?? true,
      ready_made: false,
      ready_made_unit: 'pcs',
      initial_stock: '',
      initial_cost: '',
    })
  }, [item, open])

  const mutation = useMutation({
    mutationFn: (payload) => (item ? api.put(`/products/${item.id}`, payload) : api.post('/products', payload)),
    onSuccess: (res) => {
      toast(item ? 'Perubahan disimpan' : `${isMenu ? 'Menu' : 'Add-on'} ditambahkan`, 'success')
      onSaved(item ? null : res.data.data)
    },
    onError: (err) => {
      const msg = err?.response?.data?.message ?? 'Gagal menyimpan'
      setErrorMsg(msg)
      toast(msg, 'error')
    },
  })

  const submit = (e) => {
    e.preventDefault()
    const payload = {
      name: form.name.trim(),
      selling_price: parseInt(form.selling_price, 10),
      category_id: form.category_id ? parseInt(form.category_id, 10) : null,
      is_active: form.is_active,
    }
    if (!item) {
      payload.type = isMenu ? 'menu' : 'addon'
      payload.sku = form.sku.trim().toUpperCase()
      if (isMenu && form.ready_made) {
        payload.ready_made = true
        payload.ready_made_unit = form.ready_made_unit
        if (form.initial_stock !== '') payload.initial_stock = parseFloat(form.initial_stock)
        if (form.initial_cost !== '') payload.initial_cost = parseFloat(form.initial_cost)
      }
    }
    mutation.mutate(payload)
  }

  return (
    <Modal open={open} onClose={onClose} title={item ? `Ubah ${item.name}` : isMenu ? 'Menu Baru' : 'Add-on Baru'}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="m-cat" className="form-label">Kategori {isMenu ? '*' : '(opsional)'}</label>
            <select id="m-cat" className="form-select" required={isMenu} value={form.category_id ?? ''}
              onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Pilih kategori</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="m-sku" className="form-label">SKU *</label>
            <input id="m-sku" type="text" className="form-input uppercase" required disabled={Boolean(item)}
              placeholder={isMenu ? 'KS-LATTE' : 'ADD-SHOT'} value={form.sku ?? ''}
              onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} />
          </div>
        </div>
        <div>
          <label htmlFor="m-name" className="form-label">Nama *</label>
          <input id="m-name" type="text" className="form-input" required placeholder={isMenu ? 'Es Kopi Susu Aren' : 'Extra Shot'}
            value={form.name ?? ''} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div>
          <label htmlFor="m-price" className="form-label">Harga Jual (Rp) *</label>
          <input id="m-price" type="number" className="form-input" required min={isMenu ? 1 : 0}
            value={form.selling_price ?? ''} onChange={(e) => setForm({ ...form, selling_price: e.target.value })} />
          {item?.recipe_version && <p className="text-xs text-ink-45 mt-1">HPP resep saat ini: {fmt(item.hpp)}</p>}
        </div>

        {!item && isMenu && (
          <fieldset className="border border-line rounded-control p-4 flex flex-col gap-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-ink">
              <input type="checkbox" className="w-4 h-4 accent-kopi" checked={form.ready_made}
                onChange={(e) => setForm({ ...form, ready_made: e.target.checked })} />
              Barang jadi (dibeli siap jual, mis. croissant, kue kemasan)
            </label>
            <p className="text-xs text-ink-70">Sistem otomatis membuat bahan dengan nama yang sama dan resep 1 : 1, sehingga stoknya tercatat di Bahan Baku.</p>
            {form.ready_made && (
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="m-unit" className="form-label">Satuan</label>
                  <input id="m-unit" type="text" className="form-input" value={form.ready_made_unit}
                    onChange={(e) => setForm({ ...form, ready_made_unit: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="m-stock" className="form-label">Stok awal</label>
                  <input id="m-stock" type="number" min="0" step="0.001" className="form-input" value={form.initial_stock}
                    onChange={(e) => setForm({ ...form, initial_stock: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="m-cost" className="form-label">HPP / satuan</label>
                  <input id="m-cost" type="number" min="0" step="0.01" className="form-input" value={form.initial_cost}
                    onChange={(e) => setForm({ ...form, initial_cost: e.target.value })} />
                </div>
              </div>
            )}
          </fieldset>
        )}

        <label className="flex items-center gap-3 p-3 bg-ground rounded-control text-sm font-medium text-ink">
          <input type="checkbox" className="w-4 h-4 accent-kopi" checked={form.is_active ?? true}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
          Aktif (tampil di kasir)
        </label>

        {errorMsg && <div role="alert" className="bg-kritis-10 border border-kritis/30 rounded-control px-3 py-2 text-kritis text-sm">{errorMsg}</div>}

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Batal</button>
          <button type="submit" disabled={mutation.isPending} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Menyimpan…' : item ? 'Simpan' : form.ready_made ? 'Simpan' : 'Simpan & susun resep'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function RecipeModal({ item, onClose, onSaved }) {
  const toast = useToast()
  const [rows, setRows] = useState([])
  const [note, setNote] = useState('')
  const [showHistory, setShowHistory] = useState(false)

  const { data: ingredients = [] } = useQuery({
    queryKey: ['products', 'bahan-aktif'],
    queryFn: () => api.get('/products?type=bahan&per_page=all&active=1').then((r) => r.data.data ?? []),
    enabled: Boolean(item),
  })
  const { data: versions = [], refetch: refetchVersions } = useQuery({
    queryKey: ['recipes', item?.id],
    queryFn: () => api.get(`/products/${item.id}/recipes`).then((r) => r.data.data ?? []),
    enabled: Boolean(item),
  })

  useEffect(() => {
    setNote('')
    setShowHistory(false)
    setRows(item?.recipe_items?.length
      ? item.recipe_items.map((i) => ({ ingredient_id: String(i.ingredient_id), qty: String(i.qty) }))
      : [{ ingredient_id: '', qty: '' }])
  }, [item])

  const byId = useMemo(() => Object.fromEntries(ingredients.map((b) => [String(b.id), b])), [ingredients])
  const hpp = rows.reduce((s, r) => s + (parseFloat(r.qty) || 0) * (byId[r.ingredient_id]?.current_cost ?? 0), 0)
  const price = Number(item?.selling_price ?? 0)
  const margin = price > 0 ? ((price - hpp) / price) * 100 : 0

  const mutation = useMutation({
    mutationFn: (payload) => api.post(`/products/${item.id}/recipes`, payload),
    onSuccess: (res) => {
      toast(`Resep versi ${res.data.data.version} disimpan`, 'success')
      ;(res.data.warnings ?? []).forEach((w) => toast(w, 'warning'))
      refetchVersions()
      onSaved()
      onClose()
    },
    onError: (err) => toast(err?.response?.data?.message ?? 'Gagal menyimpan resep', 'error'),
  })

  if (!item) return null

  const update = (i, patch) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
  const valid = rows.length > 0 && rows.every((r) => r.ingredient_id && parseFloat(r.qty) > 0)
    && new Set(rows.map((r) => r.ingredient_id)).size === rows.length

  const submit = (e) => {
    e.preventDefault()
    if (!valid) {
      toast('Lengkapi bahan & takaran; satu bahan hanya boleh muncul sekali', 'warning')
      return
    }
    mutation.mutate({
      items: rows.map((r) => ({ ingredient_id: parseInt(r.ingredient_id, 10), qty: parseFloat(r.qty) })),
      note: note.trim() || null,
    })
  }

  return (
    <Modal open={Boolean(item)} onClose={onClose} title={`Resep ${item.name}`} size="xl">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-xs text-ink-70">
          Takaran per 1 porsi dalam satuan dasar bahan. Menyimpan perubahan membuat <strong>versi baru</strong>;
          transaksi sebelumnya tetap memakai HPP versi lamanya.
        </p>

        {ingredients.length === 0 ? (
          <div className="bg-perhatian-10 border border-perhatian/30 rounded-control px-3 py-2 text-sm text-ink">
            Belum ada bahan baku aktif. Tambahkan bahan di menu <strong>Bahan Baku</strong> terlebih dahulu.
          </div>
        ) : (
          <div className="table-wrapper">
            <table className="table">
              <thead>
                <tr><th>Bahan</th><th className="text-right">Takaran / porsi</th><th className="text-right">HPP bahan</th><th className="text-right">Biaya</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const b = byId[r.ingredient_id]
                  const cost = (parseFloat(r.qty) || 0) * (b?.current_cost ?? 0)
                  return (
                    <tr key={i}>
                      <td>
                        <label htmlFor={`rcp-ing-${i}`} className="sr-only">Bahan baris {i + 1}</label>
                        <select id={`rcp-ing-${i}`} className="form-select min-w-[240px]" value={r.ingredient_id}
                          onChange={(e) => update(i, { ingredient_id: e.target.value })}>
                          <option value="">Pilih bahan</option>
                          {ingredients.map((b2) => (
                            <option key={b2.id} value={b2.id}>{b2.name} ({b2.unit}) · stok {fmtQty(b2.stock_qty, b2.unit)}</option>
                          ))}
                        </select>
                      </td>
                      <td className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <label htmlFor={`rcp-qty-${i}`} className="sr-only">Takaran baris {i + 1}</label>
                          <input id={`rcp-qty-${i}`} type="number" min="0.001" step="0.001" className="form-input text-right w-28"
                            value={r.qty} onChange={(e) => update(i, { qty: e.target.value })} placeholder="0" />
                          <span className="text-xs text-ink-45 w-8">{b?.unit ?? ''}</span>
                        </div>
                      </td>
                      <td className="text-right tabular text-ink-70 text-xs">{b ? `${fmtCost(b.current_cost)}/${b.unit}` : '-'}</td>
                      <td className="text-right tabular font-semibold">{fmt(cost)}</td>
                      <td>
                        <button type="button" onClick={() => setRows(rows.filter((_, idx) => idx !== i))} disabled={rows.length === 1}
                          className="btn btn-ghost btn-sm text-ink-45 hover:text-kritis" aria-label={`Hapus bahan baris ${i + 1}`}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <button type="button" onClick={() => setRows([...rows, { ingredient_id: '', qty: '' }])} className="btn btn-secondary btn-sm gap-2 self-start">
          <Plus size={14} aria-hidden="true" /> Tambah bahan
        </button>

        <div className="grid grid-cols-3 gap-3">
          <div className="stat-card"><p className="stat-card-label">HPP per porsi</p><p className="stat-card-value text-ink mt-1">{fmt(hpp)}</p></div>
          <div className="stat-card"><p className="stat-card-label">Harga jual</p><p className="stat-card-value text-ink mt-1">{fmt(price)}</p></div>
          <div className="stat-card"><p className="stat-card-label">Margin</p>
            <p className={`stat-card-value mt-1 ${margin < 0 ? 'text-kritis' : margin < 40 ? 'text-perhatian' : 'text-laba'}`}>{pct(margin)}</p></div>
        </div>

        <div>
          <label htmlFor="rcp-note" className="form-label">Catatan perubahan</label>
          <input id="rcp-note" type="text" className="form-input" maxLength={255} placeholder="mis. takaran kopi diturunkan 25 g → 18 g"
            value={note} onChange={(e) => setNote(e.target.value)} />
        </div>

        {versions.length > 0 && (
          <div className="border border-line rounded-control">
            <button type="button" onClick={() => setShowHistory(!showHistory)} className="w-full flex items-center gap-2 px-4 py-3 text-sm font-semibold text-ink">
              <History size={15} aria-hidden="true" /> Riwayat versi ({versions.length})
            </button>
            {showHistory && (
              <ol className="px-4 pb-4 flex flex-col gap-3">
                {versions.map((v) => (
                  <li key={v.id} className="text-xs border-l-2 border-kopi/40 pl-3">
                    <p className="font-semibold text-ink">
                      Versi {v.version} · {fmtDateTime(v.created_at)} · {v.created_by ?? 'sistem'}
                      {v.version === versions[0].version && <span className="badge badge-aman ml-2">berlaku</span>}
                    </p>
                    {v.note && <p className="text-ink-70">{v.note}</p>}
                    <p className="text-ink-70">{v.items.map((i) => `${i.ingredient_name} ${fmtQty(i.qty, i.unit)}`).join(', ')}</p>
                    <p className="text-ink-45">HPP dengan harga bahan saat ini: {fmt(v.hpp_now)}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Batal</button>
          <button type="submit" disabled={mutation.isPending || ingredients.length === 0} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Menyimpan…' : item.recipe_version ? `Simpan sebagai versi ${item.recipe_version + 1}` : 'Simpan resep'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

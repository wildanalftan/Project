import React, { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Edit2, Power, Users, Check } from 'lucide-react'
import api from '../lib/api'
import { fmtDateTime } from '../lib/fmt'
import { useToast } from '../components/ui/Toast'
import Modal from '../components/ui/Modal'
import { CardSkeleton, TableSkeleton, EmptyState, ErrorState } from '../components/ui/States'

const ROLE_LABELS = { admin: 'Admin', kasir: 'Kasir', manajer: 'Manajer Keuangan' }

const ACCESS_MATRIX = [
  { module: 'Kasir (checkout & struk)',  admin: 'Penuh', kasir: 'Penuh', manajer: '-' },
  { module: 'Manajemen stok & opname',   admin: 'Penuh', kasir: '-',     manajer: '-' },
  { module: 'HPP dan laba kotor',        admin: 'Penuh', kasir: '-',     manajer: 'Baca' },
  { module: 'Dashboard dan laporan',     admin: 'Baca',  kasir: '-',     manajer: 'Penuh' },
  { module: 'Pengguna dan hak akses',    admin: 'Penuh', kasir: '-',     manajer: '-' },
]

export default function PenggunPage() {
  const qc = useQueryClient()
  const toast = useToast()

  const [modalOpen, setModalOpen] = useState(false)
  const [editUser, setEditUser] = useState(null)

  const { data: resData, isLoading, isError, refetch } = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get('/users').then((r) => r.data),
  })

  const users = resData?.data ?? []
  const countByRole = resData?.meta?.count_by_role ?? {}

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }) => api.put(`/users/${id}`, { is_active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] })
      toast('Status akun diperbarui', 'success')
    },
    onError: () => toast('Gagal memperbarui status akun', 'error'),
  })

  const roleColors = { admin: 'badge-locked', kasir: 'badge-sale', manajer: 'badge-offline' }

  return (
    <div className="flex flex-col gap-6 animate-fade-in">
      <div className="page-header mb-0">
        <div>
          <h1 className="page-title">Pengguna & Hak Akses</h1>
          <p className="text-sm text-ink-70 mt-0.5">Kelola akun staf dan batas akses per peran</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditUser(null)
            setModalOpen(true)
          }}
          className="btn btn-primary gap-2"
        >
          <Plus size={16} aria-hidden="true" /> Tambah Pengguna
        </button>
      </div>

      {/* 3 role count cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {isLoading ? (
          Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} />)
        ) : (
          <>
            <div className="stat-card">
              <p className="stat-card-label">Admin</p>
              <p className="stat-card-value text-kopi mt-1">{countByRole.admin ?? 0}</p>
            </div>
            <div className="stat-card">
              <p className="stat-card-label">Kasir</p>
              <p className="stat-card-value text-ink mt-1">{countByRole.kasir ?? 0}</p>
            </div>
            <div className="stat-card">
              <p className="stat-card-label">Manajer Keuangan</p>
              <p className="stat-card-value text-offline mt-1">{countByRole.manajer ?? 0}</p>
            </div>
          </>
        )}
      </div>

      {/* Accounts table */}
      <div className="table-wrapper bg-surface">
        {isError ? (
          <ErrorState message="Gagal memuat daftar pengguna." onRetry={() => refetch()} />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nama</th>
                <th>Nama Pengguna</th>
                <th>Peran</th>
                <th>Status</th>
                <th>Login Terakhir</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <TableSkeleton rows={4} cols={6} />
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState icon={Users} title="Belum ada pengguna" />
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id}>
                    <td className="font-medium text-ink">{u.name}</td>
                    <td className="font-mono text-sm text-ink-70">{u.username}</td>
                    <td>
                      <span className={`badge ${roleColors[u.role]}`}>{ROLE_LABELS[u.role]}</span>
                    </td>
                    <td>
                      <span className={`badge ${u.is_active ? 'badge-aman' : 'badge-draft'}`}>
                        {u.is_active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="text-xs text-ink-70">{fmtDateTime(u.last_login_at)}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditUser(u)
                            setModalOpen(true)
                          }}
                          className="btn btn-secondary btn-sm gap-1.5"
                          aria-label={`Edit ${u.name}`}
                        >
                          <Edit2 size={14} aria-hidden="true" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleMutation.mutate({ id: u.id, is_active: !u.is_active })}
                          className={`btn btn-sm ${u.is_active ? 'btn-ghost text-ink-70' : 'btn-secondary text-laba'}`}
                          aria-label={u.is_active ? `Nonaktifkan ${u.name}` : `Aktifkan ${u.name}`}
                          title={u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        >
                          <Power size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* RBAC Matrix */}
      <section className="card p-5">
        <h2 className="font-display font-bold text-ink mb-4" style={{ fontSize: 17 }}>
          Matriks Hak Akses Modul (Diterapkan di Server)
        </h2>
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>Modul</th>
                <th className="text-center">Admin</th>
                <th className="text-center">Kasir</th>
                <th className="text-center">Manajer Keuangan</th>
              </tr>
            </thead>
            <tbody>
              {ACCESS_MATRIX.map((row) => (
                <tr key={row.module}>
                  <td className="font-medium text-ink">{row.module}</td>
                  {['admin', 'kasir', 'manajer'].map((roleKey) => {
                    const val = row[roleKey]
                    return (
                      <td key={roleKey} className="text-center">
                        {val === 'Penuh' ? (
                          <span className="inline-flex items-center gap-1 badge badge-aman">
                            <Check size={12} aria-hidden="true" /> Penuh
                          </span>
                        ) : val === 'Baca' ? (
                          <span className="badge badge-offline">Baca</span>
                        ) : (
                          <span className="text-ink-45">-</span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <UserFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        user={editUser}
        onSuccess={() => {
          setModalOpen(false)
          qc.invalidateQueries({ queryKey: ['users'] })
        }}
      />
    </div>
  )
}

function UserFormModal({ open, onClose, user, onSuccess }) {
  const toast = useToast()
  const [form, setForm] = useState({
    name: '',
    username: '',
    password: '',
    role: 'kasir',
    is_active: true,
  })

  useEffect(() => {
    setForm({
      name: user?.name ?? '',
      username: user?.username ?? '',
      password: '',
      role: user?.role ?? 'kasir',
      is_active: user?.is_active ?? true,
    })
  }, [user, open])

  const mutation = useMutation({
    mutationFn: (data) => (user ? api.put(`/users/${user.id}`, data) : api.post('/users', data)),
    onSuccess: () => {
      toast(user ? 'Pengguna diperbarui' : 'Pengguna ditambahkan', 'success')
      onSuccess()
    },
    onError: (err) => toast(err?.response?.data?.message ?? 'Gagal menyimpan pengguna', 'error'),
  })

  const handleSubmit = (e) => {
    e.preventDefault()
    const payload = { ...form }
    if (!payload.password) delete payload.password
    mutation.mutate(payload)
  }

  return (
    <Modal open={open} onClose={onClose} title={user ? 'Edit Pengguna' : 'Tambah Pengguna'} size="sm">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div>
          <label htmlFor="usr-name" className="form-label">Nama Lengkap *</label>
          <input
            id="usr-name"
            type="text"
            className="form-input"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
            placeholder="Nama staf"
          />
        </div>
        <div>
          <label htmlFor="usr-username" className="form-label">Nama Pengguna *</label>
          <input
            id="usr-username"
            type="text"
            className="form-input"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            required
            disabled={Boolean(user)}
            placeholder="kasir03"
          />
        </div>
        <div>
          <label htmlFor="usr-password" className="form-label">
            {user ? 'Password Baru (kosongkan jika tidak diubah)' : 'Password *'}
          </label>
          <input
            id="usr-password"
            type="password"
            className="form-input"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            required={!user}
            placeholder="Minimal 8 karakter"
            minLength={8}
          />
        </div>
        <div>
          <label htmlFor="usr-role" className="form-label">Peran *</label>
          <select
            id="usr-role"
            className="form-select"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            <option value="kasir">Kasir</option>
            <option value="admin">Admin</option>
            <option value="manajer">Manajer Keuangan</option>
          </select>
        </div>
        <div className="flex items-center gap-3 p-3 bg-ground rounded-control">
          <input
            type="checkbox"
            id="usr-active"
            checked={form.is_active}
            onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            className="w-4 h-4 accent-kopi"
          />
          <label htmlFor="usr-active" className="text-sm font-medium text-ink">
            Akun aktif (dapat masuk ke sistem)
          </label>
        </div>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="btn btn-secondary flex-1">Batal</button>
          <button type="submit" disabled={mutation.isPending} className="btn btn-primary flex-1">
            {mutation.isPending ? 'Menyimpan…' : user ? 'Simpan Perubahan' : 'Tambah Pengguna'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

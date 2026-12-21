import React from 'react'

/**
 * Mencegah layar putih kosong bila sebuah halaman gagal dimuat/dirender
 * (mis. modul gagal diunduh karena koneksi terputus).
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('UI error:', error, info)
  }

  render() {
    if (!this.state.error) return this.props.children
    const offline = typeof navigator !== 'undefined' && !navigator.onLine
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-ground">
        <div className="card p-8 max-w-md text-center flex flex-col gap-3">
          <h1 className="font-display font-bold text-ink text-xl">Halaman gagal dimuat</h1>
          <p className="text-sm text-ink-70">
            {offline
              ? 'Koneksi internet terputus dan halaman ini belum tersimpan di perangkat. Kembali ke layar kasir untuk melanjutkan transaksi offline.'
              : 'Terjadi kesalahan saat menampilkan halaman. Silakan muat ulang.'}
          </p>
          <div className="flex gap-2 justify-center mt-2">
            <button type="button" className="btn btn-secondary" onClick={() => { this.setState({ error: null }); window.history.back() }}>
              Kembali
            </button>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Muat ulang
            </button>
          </div>
        </div>
      </div>
    )
  }
}

import { create } from 'zustand'
import api from '../lib/api'
import {
  getPendingCount,
  getSyncableTransactions,
  removePendingTransaction,
  markQueueItemFailed,
  getMeta,
  setMeta,
} from '../lib/db'

let pingInterval = null
let failureCount = 0

export const useNetworkStore = create((set, get) => ({
  isOnline: navigator.onLine,
  pendingCount: 0,
  offlineSince: null,
  lastSyncAt: null,
  isSyncing: false,

  init: async () => {
    const savedOfflineSince = await getMeta('offline_since', null)
    const savedLastSync = await getMeta('last_sync_at', null)
    set({ offlineSince: savedOfflineSince, lastSyncAt: savedLastSync })
    await get().refreshPendingCount()
    let hasCompletedInitialHealthCheck = false

    const checkHealth = async () => {
      if (!navigator.onLine) {
        failureCount = 2
        const since = get().offlineSince || new Date().toISOString()
        await setMeta('offline_since', since)
        set({ isOnline: false, offlineSince: since })
        return
      }

      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 3000)
        const res = await fetch('/api/health', {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        })
        clearTimeout(timer)

        if (!res.ok) throw new Error('Health check failed')

        const wasOffline = !get().isOnline
        failureCount = 0
        await setMeta('offline_since', null)
        set({ isOnline: true, offlineSince: null })

        // Sync queued transactions on startup as well as when connectivity returns.
        const shouldSyncPending = !hasCompletedInitialHealthCheck || wasOffline
        hasCompletedInitialHealthCheck = true
        if (shouldSyncPending && get().pendingCount > 0) {
          get().syncQueue()
        }
      } catch {
        failureCount += 1
        // Switch to offline after 2 consecutive failures
        if (failureCount >= 2 && get().isOnline) {
          const since = new Date().toISOString()
          await setMeta('offline_since', since)
          set({ isOnline: false, offlineSince: since })
        }
      }
    }

    const handleOnline = () => checkHealth()
    const handleOffline = async () => {
      failureCount = 2
      const since = get().offlineSince || new Date().toISOString()
      await setMeta('offline_since', since)
      set({ isOnline: false, offlineSince: since })
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    if (!pingInterval) {
      checkHealth()
      pingInterval = setInterval(checkHealth, 15000)
    }
  },

  refreshPendingCount: async () => {
    const count = await getPendingCount()
    set({ pendingCount: count })
  },

  syncQueue: async ({ includeFailed = false } = {}) => {
    if (get().isSyncing) return { accepted: 0, duplicate: 0, failed: 0 }
    const token = localStorage.getItem('khi_token')
    if (!token) return { accepted: 0, duplicate: 0, failed: 0 }

    // Sinkron otomatis hanya mengirim yang belum gagal; yang gagal dikirim ulang lewat tombol manual
    const allPending = await getSyncableTransactions(includeFailed)
    if (!allPending.length) return { accepted: 0, duplicate: 0, failed: 0 }

    set({ isSyncing: true })
    let accepted = 0
    let duplicate = 0
    let failed = 0

    try {
      // Process in batches of max 20 ordered by occurred_at
      for (let i = 0; i < allPending.length; i += 20) {
        const batch = allPending.slice(i, i + 20)
        const payload = batch.map((tx) => ({
          client_uuid: tx.client_uuid,
          occurred_at: tx.occurred_at,
          table_label: tx.table_label || null,
          payment_method: tx.payment_method,
          paid_amount: tx.paid_amount,
          items: tx.items,
        }))

        const res = await api.post('/transactions/sync', { transactions: payload })
        const results = res.data.data ?? []

        for (const result of results) {
          const matched = batch.find((b) => b.client_uuid === result.client_uuid)
          if (!matched) continue

          if (result.status === 'accepted') {
            await removePendingTransaction(matched.id)
            accepted += 1
          } else if (result.status === 'duplicate') {
            await removePendingTransaction(matched.id)
            duplicate += 1
          } else {
            await markQueueItemFailed(matched.id, result.reason || 'Gagal sinkronisasi')
            failed += 1
          }
        }
      }

      const nowIso = new Date().toISOString()
      await setMeta('last_sync_at', nowIso)
      set({ lastSyncAt: nowIso })
      await get().refreshPendingCount()

      return { accepted, duplicate, failed }
    } finally {
      set({ isSyncing: false })
    }
  },
}))

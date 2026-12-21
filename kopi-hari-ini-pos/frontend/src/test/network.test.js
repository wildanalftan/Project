import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiPost: vi.fn(),
  getMeta: vi.fn(),
  setMeta: vi.fn(),
  getPendingCount: vi.fn(),
  getPendingTransactions: vi.fn(),
  removePendingTransaction: vi.fn(),
  markQueueItemFailed: vi.fn(),
}))

vi.mock('../lib/api', () => ({ default: { post: mocks.apiPost } }))
vi.mock('../lib/db', () => ({
  getMeta: mocks.getMeta,
  setMeta: mocks.setMeta,
  getPendingCount: mocks.getPendingCount,
  getPendingTransactions: mocks.getPendingTransactions,
  getSyncableTransactions: mocks.getPendingTransactions,
  removePendingTransaction: mocks.removePendingTransaction,
  markQueueItemFailed: mocks.markQueueItemFailed,
}))

describe('network store', () => {
  let useNetworkStore

  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('window', { addEventListener: vi.fn() })
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => 'token') })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))

    mocks.getMeta.mockResolvedValue(null)
    mocks.setMeta.mockResolvedValue(undefined)
    mocks.getPendingCount.mockResolvedValueOnce(1).mockResolvedValue(0)
    mocks.getPendingTransactions.mockResolvedValue([{
      id: 1,
      client_uuid: 'offline-transaction-id',
      occurred_at: '2026-12-09T00:00:00.000Z',
      payment_method: 'tunai',
      paid_amount: 10000,
      items: [{ product_id: 1, qty: 1 }],
    }])
    mocks.apiPost.mockResolvedValue({
      data: { data: [{ client_uuid: 'offline-transaction-id', status: 'accepted' }] },
    })

    ;({ useNetworkStore } = await import('../store/network'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('syncs queued transactions after the first successful health check', async () => {
    await useNetworkStore.getState().init()
    await vi.waitFor(() => expect(mocks.apiPost).toHaveBeenCalled())

    expect(mocks.apiPost).toHaveBeenCalledWith('/transactions/sync', {
      transactions: [{
        client_uuid: 'offline-transaction-id',
        occurred_at: '2026-12-09T00:00:00.000Z',
        table_label: null,
        payment_method: 'tunai',
        paid_amount: 10000,
        items: [{ product_id: 1, qty: 1 }],
      }],
    })
    expect(mocks.removePendingTransaction).toHaveBeenCalledWith(1)
  })
})
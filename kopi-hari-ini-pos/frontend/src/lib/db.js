import Dexie from 'dexie'

const db = new Dexie('KopiHariIniPOS')

// Keep schema compatible with v1 and add meta + queue stores per specification
db.version(2).stores({
  products:   'id, sku, name, is_active',
  queue:      '++id, client_uuid, occurred_at, status',
  meta:       'key',
  settings:   'key',
  pendingTx:  '++id, client_uuid, created_at',
})

// ─── Meta helpers ────────────────────────────────────────────────────────────

export async function getMeta(key, defaultValue = null) {
  const row = await db.meta.get(key)
  return row ? row.value : defaultValue
}

export async function setMeta(key, value) {
  await db.meta.put({ key, value })
}

export async function nextTempInvoiceNo() {
  const current = await getMeta('temp_seq', 0)
  const next = Number(current) + 1
  await setMeta('temp_seq', next)
  return 'OFF-' + String(next).padStart(5, '0')
}

// ─── Products cache ──────────────────────────────────────────────────────────

export async function cacheProducts(products) {
  await db.products.clear()
  if (products?.length) {
    await db.products.bulkPut(products)
  }
  await setMeta('last_products_sync', new Date().toISOString())
}

/**
 * Transaksi offline: kurangi stok bahan pada cache resep agar kasir tidak menjual
 * melebihi stok bahan sebelum tersinkron. usage = { ingredient_id: { qty } } (lihat cartUsage).
 */
export async function deductCachedIngredients(usage) {
  const ids = Object.keys(usage ?? {})
  if (!ids.length) return
  const products = await db.products.toArray()
  const updated = products.map((p) => {
    if (!p.recipe?.length) return p
    const recipe = p.recipe.map((r) => (usage[r.ingredient_id]
      ? { ...r, stock: Math.max(0, Number(r.stock) - usage[r.ingredient_id].qty) }
      : r))
    const portions = Math.max(0, Math.min(...recipe.map((r) => Math.floor((Number(r.stock) + 1e-9) / Number(r.qty)))))
    const lim = recipe.reduce((m, r) => (Math.floor(r.stock / r.qty) < Math.floor(m.stock / m.qty) ? r : m), recipe[0])
    return { ...p, recipe, portions, limiting: lim?.name ?? p.limiting,
      stock_status: portions <= 0 ? 'habis' : portions <= 5 ? 'menipis' : 'aman' }
  })
  await db.products.bulkPut(updated)
}

export async function getCachedProducts() {
  return db.products.where('is_active').equals(1).toArray()
}

// ─── Offline queue ───────────────────────────────────────────────────────────

export async function queueOfflineTransaction(txData) {
  const tempInvoiceNo = txData.temp_invoice_no || await nextTempInvoiceNo()
  const record = {
    ...txData,
    temp_invoice_no: tempInvoiceNo,
    occurred_at: txData.occurred_at || new Date().toISOString(),
    status: 'pending', // pending | failed
    error_reason: null,
  }
  const id = await db.queue.add(record)
  return { ...record, id }
}

export async function getPendingTransactions() {
  return db.queue.orderBy('occurred_at').toArray()
}

/** Transaksi yang siap dikirim. Yang berstatus failed hanya dikirim ulang bila diminta manual. */
export async function getSyncableTransactions(includeFailed = false) {
  const all = await getPendingTransactions()
  return includeFailed ? all : all.filter((tx) => tx.status !== 'failed')
}

export async function retryQueueItem(id) {
  return db.queue.update(id, { status: 'pending', error_reason: null })
}

/**
 * Batalkan transaksi offline yang tidak bisa disinkron. Data disimpan ke log lokal
 * (meta 'discarded_log') sebagai jejak audit sebelum dihapus dari antrean.
 */
export async function discardQueueItem(id, reason, userName) {
  const tx = await db.queue.get(id)
  if (!tx) return
  const log = (await getMeta('discarded_log', [])) || []
  log.push({ ...tx, discarded_reason: reason, discarded_by: userName || null, discarded_at: new Date().toISOString() })
  await setMeta('discarded_log', log)
  await db.queue.delete(id)
}

export async function markQueueItemFailed(id, reason) {
  return db.queue.update(id, { status: 'failed', error_reason: reason || 'Gagal sinkron' })
}

export async function removePendingTransaction(id) {
  return db.queue.delete(id)
}

export async function getPendingCount() {
  return db.queue.count()
}

// ─── Settings cache ──────────────────────────────────────────────────────────

export async function cacheSettings(settings) {
  const entries = Object.entries(settings || {}).map(([key, value]) => ({ key, value }))
  if (entries.length) {
    await db.settings.bulkPut(entries)
  }
}

export async function getCachedSetting(key, fallback = null) {
  const row = await db.settings.get(key)
  return row?.value ?? fallback
}

export default db

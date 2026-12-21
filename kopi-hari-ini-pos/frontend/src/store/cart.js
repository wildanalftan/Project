import { create } from 'zustand'

/**
 * Keranjang kasir berbasis menu + add-on.
 * Satu baris = satu menu dengan kombinasi add-on tertentu. Menu yang sama dengan add-on
 * berbeda menjadi baris terpisah (mis. Americano biasa dan Americano + Extra Shot).
 *
 * Stok bahan tidak boleh minus: setiap penambahan diperiksa terhadap pemakaian bahan
 * SELURUH keranjang (semua menu + add-on yang memakai bahan yang sama). Data stok & takaran
 * berasal dari product.recipe ({ ingredient_id, name, unit, qty, stock }) di /products/pos.
 */
const lineKey = (productId, addons) =>
  `${productId}|${addons.map((a) => a.id).sort((a, b) => a - b).join(',')}`

export const unitPrice = (line) =>
  Number(line.product.selling_price) + line.addons.reduce((s, a) => s + Number(a.selling_price), 0)

export const cartSubtotal = (items) => items.reduce((s, l) => s + unitPrice(l) * l.qty, 0)

const fmtQty = (v) => Number(v).toLocaleString('id-ID', { maximumFractionDigits: 3 })

/** Pemakaian bahan per porsi sebuah kombinasi menu + add-on: { id: { qty, name, unit, stock } } */
function perPortion(product, addons) {
  const use = {}
  for (const p of [product, ...addons]) {
    for (const r of p.recipe ?? []) {
      const cur = use[r.ingredient_id] ?? { qty: 0, name: r.name, unit: r.unit, stock: Number(r.stock) }
      cur.qty += Number(r.qty)
      use[r.ingredient_id] = cur
    }
  }
  return use
}

/** Total pemakaian bahan seluruh keranjang. */
export function cartUsage(items) {
  const total = {}
  for (const l of items) {
    for (const [id, u] of Object.entries(perPortion(l.product, l.addons))) {
      const cur = total[id] ?? { qty: 0, name: u.name, unit: u.unit, stock: u.stock }
      cur.qty += u.qty * l.qty
      total[id] = cur
    }
  }
  return total
}

/**
 * Berapa porsi lagi kombinasi menu + add-on ini masih bisa ditambahkan, mengingat isi keranjang.
 * null bila produk tidak membawa data resep (data cache lama) – diserahkan ke validasi server.
 */
export function remainingPortions(product, addons, items) {
  const need = perPortion(product, addons)
  const ids = Object.keys(need)
  if (!ids.length) return product.recipe ? 0 : null
  const used = cartUsage(items)
  let min = Infinity
  for (const id of ids) {
    const left = need[id].stock - (used[id]?.qty ?? 0)
    min = Math.min(min, Math.floor((left + 1e-9) / need[id].qty))
  }
  return Math.max(0, min)
}

/** Periksa keranjang hasil perubahan; kembalikan alasan pertama bila ada bahan yang terlampaui. */
function checkStock(nextItems, focusProduct) {
  for (const u of Object.values(cartUsage(nextItems))) {
    if (u.qty > u.stock + 1e-9) {
      const left = Math.max(0, u.stock)
      return {
        ok: false,
        reason: left <= 0
          ? `Stok ${u.name} habis. ${focusProduct?.name ?? 'Menu'} tidak dapat ditambahkan.`
          : `Stok ${u.name} tidak cukup: keranjang butuh ${fmtQty(u.qty)} ${u.unit}, tersisa ${fmtQty(left)} ${u.unit}.`,
      }
    }
  }
  return { ok: true }
}

function blockedByStatus(product) {
  if (product.stock_status === 'habis') {
    return { ok: false, reason: product.limiting ? `${product.name} tidak dapat dijual: stok ${product.limiting} tidak cukup` : `${product.name} belum dapat dijual` }
  }
  return null
}

export const useCartStore = create((set, get) => ({
  items: [],
  tableLabel: '',
  taxPercent: 10,

  setTaxPercent: (taxPercent) => set({ taxPercent: Number(taxPercent) || 0 }),
  setTableLabel: (tableLabel) => set({ tableLabel }),

  addItem: (product, addons = []) => {
    for (const p of [product, ...addons]) {
      const b = blockedByStatus(p)
      if (b) return b
    }
    const key = lineKey(product.id, addons)
    const items = get().items
    const existing = items.find((l) => l.key === key)
    const next = existing
      ? items.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
      : [...items, { key, product, addons, qty: 1 }]
    const check = checkStock(next, product)
    if (!check.ok) return check
    set({ items: next })
    return { ok: true }
  },

  updateQty: (key, delta) => {
    const items = get().items
    const line = items.find((l) => l.key === key)
    const next = items
      .map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l))
      .filter((l) => l.qty > 0)
    if (delta > 0) {
      const check = checkStock(next, line?.product)
      if (!check.ok) return check
    }
    set({ items: next })
    return { ok: true }
  },

  /** Ganti add-on sebuah baris; bila kombinasi baru sudah ada, kedua baris digabung. */
  setAddons: (key, addons) => {
    for (const a of addons) {
      const b = blockedByStatus(a)
      if (b) return b
    }
    const items = get().items
    const line = items.find((l) => l.key === key)
    if (!line) return { ok: true }
    const newKey = lineKey(line.product.id, addons)
    const others = items.filter((l) => l.key !== key)
    const twin = others.find((l) => l.key === newKey)
    const next = twin
      ? others.map((l) => (l.key === newKey ? { ...l, qty: l.qty + line.qty } : l))
      : items.map((l) => (l.key === key ? { ...l, key: newKey, addons } : l))
    const check = checkStock(next, line.product)
    if (!check.ok) return check
    set({ items: next })
    return { ok: true }
  },

  removeItem: (key) => set({ items: get().items.filter((l) => l.key !== key) }),

  clearCart: () => set({ items: [], tableLabel: '' }),
}))

import { describe, it, expect, beforeEach } from 'vitest'
import { useCartStore, remainingPortions, cartUsage } from '../store/cart'

const susu = (stock) => ({ ingredient_id: 2, name: 'Susu', unit: 'ml', qty: 150, stock })
const latte = { id: 1, type: 'menu', name: 'Latte', selling_price: 25000, stock_status: 'menipis', recipe: [{ ingredient_id: 1, name: 'Kopi', unit: 'g', qty: 18, stock: 1000 }, susu(300)] }
const cappu = { id: 3, type: 'menu', name: 'Cappuccino', selling_price: 25000, stock_status: 'menipis', recipe: [{ ingredient_id: 2, name: 'Susu', unit: 'ml', qty: 100, stock: 300 }] }
const extraSusu = { id: 9, type: 'addon', name: 'Extra Susu', selling_price: 3000, stock_status: 'aman', recipe: [{ ingredient_id: 2, name: 'Susu', unit: 'ml', qty: 60, stock: 300 }] }

describe('keranjang tidak melebihi stok bahan', () => {
  beforeEach(() => useCartStore.getState().clearCart())

  it('menolak porsi ke-3 bila susu hanya cukup 2 porsi', () => {
    const s = useCartStore.getState()
    expect(s.addItem(latte).ok).toBe(true)
    expect(s.addItem(latte).ok).toBe(true)
    const res = useCartStore.getState().addItem(latte)
    expect(res.ok).toBe(false)
    expect(res.reason).toMatch(/Stok Susu tidak cukup/)
    expect(useCartStore.getState().items[0].qty).toBe(2)
  })

  it('menghitung bahan bersama antar-menu dan add-on', () => {
    const s = useCartStore.getState()
    s.addItem(latte)                                   // 150 ml
    expect(remainingPortions(cappu, [], useCartStore.getState().items)).toBe(1)   // sisa 150 → 1 cappuccino
    s.addItem(cappu)                                   // 250 ml
    expect(useCartStore.getState().updateQty(useCartStore.getState().items[1].key, 1).ok).toBe(false)
    const key = useCartStore.getState().items[0].key
    expect(useCartStore.getState().setAddons(key, [extraSusu]).ok).toBe(false)   // 150+60+100 = 310 > 300
    expect(cartUsage(useCartStore.getState().items)[2].qty).toBe(250)
  })

  it('menu berstatus habis tidak bisa ditambahkan', () => {
    const res = useCartStore.getState().addItem({ ...latte, stock_status: 'habis', limiting: 'Susu', recipe: [susu(100)] })
    expect(res.ok).toBe(false)
  })
})

// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { fmt, fmtParen, fmtDiff, pct, fmtQty, stockStatus, fmtShort } from '../lib/fmt'

describe('fmt helpers', () => {
  it('formats Rupiah without decimals using dots', () => {
    expect(fmt(142500)).toBe('Rp\u00A0142.500')
    expect(fmt(0)).toBe('Rp\u00A00')
    expect(fmt(-5000)).toBe('-Rp\u00A05.000')
    expect(fmt(null)).toBe('-')
  })

  it('formats deduction values in parentheses for profit and loss', () => {
    expect(fmtParen(14500000)).toBe('(Rp\u00A014.500.000)')
    expect(fmtParen(-2150000)).toBe('(Rp\u00A02.150.000)')
  })

  it('formats positive and negative diffs', () => {
    expect(fmtDiff(1000)).toBe('+Rp\u00A01.000')
    expect(fmtDiff(-500)).toBe('-Rp\u00A0500')
  })

  it('formats percentages with Indonesian comma', () => {
    expect(pct(46.7)).toBe('46,7%')
    expect(pct(null)).toBe('-')
  })

  it('formats quantities with unit', () => {
    expect(fmtQty(10, 'pcs')).toBe('10\u00A0pcs')
    expect(fmtQty(2.5, 'kg')).toBe('2.5\u00A0kg')
  })

  it('determines stock status matching backend threshold rule', () => {
    expect(stockStatus({ stock_qty: 0, low_stock_threshold: 10 }).label).toBe('Stok habis')
    expect(stockStatus({ stock_qty: 8, low_stock_threshold: 10 }).label).toBe('Stok menipis')
    expect(stockStatus({ stock_qty: 10, low_stock_threshold: 10 }).label).toBe('Stok menipis')
    expect(stockStatus({ stock_qty: 11, low_stock_threshold: 10 }).label).toBe('Stok aman')
  })

  it('abbreviates large amounts', () => {
    expect(fmtShort(1200000)).toBe('1,2\u00A0Jt')
    expect(fmtShort(50000)).toBe('50\u00A0Rb')
  })
})

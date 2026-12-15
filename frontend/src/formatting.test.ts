import { describe, expect, it } from 'vitest'
import { formatDate, formatDecimal, formatRupees } from './formatting'

describe('display decimal formatting', () => {
  it('rounds quantities and prices to two decimal places without floating-point conversion', () => {
    expect(formatDecimal('1.000')).toBe('1.00')
    expect(formatDecimal('179000.0000')).toBe('179000.00')
    expect(formatDecimal('2.345')).toBe('2.35')
    expect(formatDecimal('2.344')).toBe('2.34')
    expect(formatDecimal('9999999999989900000.00')).toBe('9999999999989900000.00')
  })

  it('groups rupee amounts in the Indian numbering system without precision loss', () => {
    expect(formatRupees('185999.05')).toBe('₹1,85,999.05')
    expect(formatRupees('9999999999989900000.00')).toBe('₹99,99,99,99,99,98,99,00,000.00')
    expect(formatRupees('-12500.5')).toBe('-₹12,500.50')
  })

  it('formats ISO dates without shifting days across timezones', () => {
    expect(formatDate('2026-10-27')).toBe('27 Oct 2026')
    expect(formatDate('not-a-date')).toBe('not-a-date')
  })
})

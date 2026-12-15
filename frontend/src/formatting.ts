/** Format a decimal string for display without using binary floating-point. */
export function formatDecimal(value: string, places = 2): string {
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(value)
  if (!match || !Number.isInteger(places) || places < 0) return value

  const [, sign, whole, fraction = ''] = match
  const scale = 10n ** BigInt(places)
  const keptFraction = fraction.padEnd(places, '0').slice(0, places)
  let scaled = BigInt(whole) * scale + BigInt(keptFraction || '0')
  if ((fraction[places] ?? '0') >= '5') scaled += 1n

  const formattedWhole = (scaled / scale).toString()
  const formattedFraction = places > 0
    ? `.${(scaled % scale).toString().padStart(places, '0')}`
    : ''
  const formattedSign = sign && scaled > 0n ? sign : ''
  return `${formattedSign}${formattedWhole}${formattedFraction}`
}

/** Format exact decimal strings as Indian rupees without converting money to Number. */
export function formatRupees(value: string): string {
  const rounded = formatDecimal(value, 2)
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(rounded)
  if (!match) return `₹${rounded}`
  const [, sign, whole, fraction] = match
  const grouped = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
    .format(BigInt(whole))
  return `${sign ? '-' : ''}₹${grouped}.${fraction}`
}

/** Format an ISO date at noon so local timezone conversion cannot shift its day. */
export function formatDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return value
  const [, year, month, day] = match
  const date = new Date(Number(year), Number(month) - 1, Number(day), 12)
  if (Number.isNaN(date.getTime())) return value
  const parts = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ''
  return `${part('day')} ${part('month')} ${part('year')}`
}

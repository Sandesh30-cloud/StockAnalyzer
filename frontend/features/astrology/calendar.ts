const day = 86_400_000
const epoch = Date.UTC(2000, 0, 1, 12)
const radians = Math.PI / 180
const wrap = (degrees: number) => (degrees % 360 + 360) % 360
const sin = (degrees: number) => Math.sin(degrees * radians)

export const phases = [
  'New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
  'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent',
]
const signs = [
  'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
  'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces',
]

// Low-precision apparent solar longitude from https://aa.usno.navy.mil/faq/sun_approx.
function sun(time: number) {
  const d = (time - epoch) / day
  const anomaly = 357.529 + 0.98560028 * d
  return wrap(280.459 + 0.98564736 * d + 1.915 * sin(anomaly) + 0.020 * sin(2 * anomaly))
}

// Meeus, Astronomical Algorithms, ch. 47. Use the largest periodic terms
// for an approximate phase calendar, without claiming precise event times.
export function phaseAngle(time: number) {
  const t = (time - epoch) / day / 36525
  const elongation = 297.850192 + 445267.111403 * t
  const lunarAnomaly = 134.963396 + 477198.867506 * t
  const solarAnomaly = 357.529109 + 35999.050291 * t
  const latitudeArg = 93.272095 + 483202.017523 * t
  const longitude = 218.316448 + 481267.881234 * t
    + 6.288774 * sin(lunarAnomaly) + 1.274027 * sin(2 * elongation - lunarAnomaly)
    + 0.658314 * sin(2 * elongation) + 0.213618 * sin(2 * lunarAnomaly)
    - 0.185116 * sin(solarAnomaly) - 0.114332 * sin(2 * latitudeArg)
    + 0.058793 * sin(2 * elongation - 2 * lunarAnomaly)
    + 0.057066 * sin(2 * elongation - solarAnomaly - lunarAnomaly)
    + 0.053322 * sin(2 * elongation + lunarAnomaly)
    + 0.045758 * sin(2 * elongation - solarAnomaly)
  return wrap(longitude - sun(time))
}

export const phaseIndex = (angle: number) => Math.round(angle / 45) % 8
export const illumination = (angle: number) => (1 - Math.cos(angle * radians)) / 2

// Bracket one boundary at a time to avoid discontinuities at 360 degrees.
function crossing(angle: (time: number) => number, target: number, start: number, end: number) {
  while (end - start > 60_000) {
    const mid = (start + end) / 2
    if (wrap(angle(mid) - target) < 180) end = mid
    else start = mid
  }
  return (start + end) / 2
}

export function sky(time: number) {
  const angle = phaseAngle(time)
  const sign = Math.floor(sun(time) / 30)
  const signStart = crossing(sun, sign * 30, time - 35 * day, time)
  const signEnd = crossing(sun, (sign + 1) * 30, time, time + 35 * day)
  let cursor = time
  const events = Array.from({ length: 4 }, (_, i) => {
    const target = (Math.floor(angle / 90) + 1 + i) * 90 % 360
    cursor = crossing(phaseAngle, target, cursor, cursor + 11 * day)
    return { angle: target, time: cursor, name: phases[phaseIndex(target)] }
  })
  return { angle, sign: signs[sign], signStart, signEnd, events }
}

export function phaseReturns(prices: { date: string; close: number }[], asOf: number) {
  const buckets = phases.map(() => [] as number[])
  const byDay = new Map(prices.map(point => [Date.parse(point.date.slice(0, 10)), point.close]))
  const dates = [...byDay.keys()].filter(date => date + day <= asOf).sort((a, b) => a - b)
  for (let i = 1; i < dates.length; i++) {
    const start = byDay.get(dates[i - 1])!
    const end = byDay.get(dates[i])!
    if (!(start > 0 && end > 0 && Number.isFinite(start) && Number.isFinite(end))) continue
    const index = phaseIndex(phaseAngle(dates[i - 1] + day / 2))
    buckets[index].push((end / start - 1) * 100)
  }
  return buckets.map(values => ({
    count: values.length,
    mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null,
    positive: values.length ? 100 * values.filter(value => value > 0).length / values.length : null,
  }))
}

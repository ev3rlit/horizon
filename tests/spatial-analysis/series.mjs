// The order may vary within each matched pair. It never changes the input or the reduction.
export const sizes = [64 ** 2, 256 ** 2, 1024 ** 2, 257 * 256 - 1]
export function samples(n) {
  const data = new Uint32Array(n)
  for (let i = 0; i < n; i++) data[i] = i % 7 < 2 ? 1 : 0
  return data
}
export function expected(data) {
  let zeros = 0,
    ones = 0
  for (const value of data) {
    if (value === 0) zeros++
    else if (value === 1) ones++
    else if (value !== 2) throw Error('invalid test word')
  }
  return { count: zeros + ones, bins: [zeros, ones] }
}
export async function matched(routes) {
  const first = {},
    records = [],
    summary = {}
  let seed = 73
  for (const [name, call] of Object.entries(routes)) {
    first[name] = await call()
    for (let i = 0; i < 4; i++) await call()
  }
  for (let i = 0; i < 21; i++) {
    const names = Object.keys(routes)
    for (let j = names.length - 1; j > 0; j--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const k = seed % (j + 1)
      ;[names[k], names[j]] = [names[j], names[k]]
    }
    const record = {}
    for (const name of names) record[name] = await routes[name]()
    records.push(record)
  }
  for (const name of Object.keys(routes)) {
    const values = records.map((record) => record[name].totalMs).sort((a, b) => a - b)
    summary[name] = { median: values[10], p95: values[19] }
  }
  return { first, records, summary }
}

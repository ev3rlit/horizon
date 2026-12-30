// Generate the 04 job list, or draw 05 once after a real build is frozen.
// Loading the module and listing candidates never chooses held-out inputs.
import { readFileSync, writeFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const spec = JSON.parse(readFileSync(new URL('./matrix.json', import.meta.url)))

export function jobs() {
  const rows = []
  for (const host of spec.hosts) {
    for (const [id, contrasts] of Object.entries(spec.matrix)) {
      const { byInput, ...shared } = spec.inputs[id]
      for (const [input, A, B] of contrasts) {
        if (byInput && !Object.hasOwn(byInput, input)) throw Error(`unknown ${id} input ${input}`)
        const settings = { ...shared, ...byInput?.[input] }
        if (id === 'E4') settings.weights = settings.phases.map((key) => spec.weights[key])
        if (id === 'E5') settings.weights = spec.weights[input]
        for (const [i, order] of spec.orders.entries()) {
          rows.push({
            host,
            id,
            input,
            settings: structuredClone(settings),
            A,
            B,
            repeat: i + 1,
            order,
            ...(id === 'E6' ? { first: spec.jointFirst[i] } : {}),
          })
        }
      }
    }
  }
  return rows
}

const range = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => i + a)
function permutations(xs) {
  if (xs.length === 0) return [[]]
  return [...new Set(xs)]
    .sort((a, b) => a - b)
    .flatMap((n) => {
      const rest = xs.slice()
      rest.splice(rest.indexOf(n), 1)
      return permutations(rest).map((p) => [n, ...p])
    })
}
export function candidates() {
  const v = spec.verify
  const worlds = range(v.worldRange).filter((n) => !v.excludeWorld.includes(n))
  const fields = range(v.fieldRange)
    .flatMap((n) => range(v.ownersRange).map((m) => [n, m]))
    .filter(([n, m]) => !v.excludeField.some(([a, b]) => a === n && b === m))
  const skew = permutations(spec.weights.skew).filter((xs) => String(xs) !== String(spec.weights.skew))
  return { worlds, fields, skew }
}
export function decode(seed) {
  const { worlds, fields, skew } = candidates()
  const size = worlds.length * fields.length * skew.length
  if (!Number.isSafeInteger(seed) || seed < 0 || seed >= size)
    throw Error('seed outside the frozen candidate list')
  return {
    E2: worlds[seed % worlds.length],
    E3: fields[Math.floor(seed / worlds.length) % fields.length],
    E5: skew[Math.floor(seed / worlds.length / fields.length)],
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [action, build, file] = process.argv.slice(2)
  if (action === '04') console.log(JSON.stringify(jobs(), null, 2))
  else if (action === '05' && build && file) {
    const options = candidates()
    const seed = randomInt(options.worlds.length * options.fields.length * options.skew.length)
    const record = { build, at: new Date().toISOString(), seed, options, selected: decode(seed) }
    writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
  } else throw Error('04 | 05 <frozen-build-id> <new-manifest-path>')
}

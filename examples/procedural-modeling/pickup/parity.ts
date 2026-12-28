import assert from 'node:assert/strict'
import { z } from 'zod'
import { bounds, defaults, keys, presets } from './parameters'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
const record = z
  .object({
    host: z.enum(['editor', 'example']),
    api: z.enum(['webgl2', 'webgpu']),
    phase: z.literal('complete'),
    measure: z.literal(true),
    build: z.record(z.string(), hash),
    chrome: z.string().min(1),
    ready: z.object({ adapter: z.string().min(1), api: z.string() }),
    initial: z.object({ hash, digest: hash }),
    released: z.object({ handles: z.literal(0), live: z.record(z.string(), z.literal(0)) }),
    previews: z.record(z.string(), hash),
  })
  .passthrough()

// Compare the submitted geometry, including placements. Pixel parity does not
// follow from this check: the host sizes and the two rasterizers can differ.
export function parity(reports: unknown[]) {
  const pending = new Set(['editor/webgl2', 'example/webgl2', 'editor/webgpu', 'example/webgpu'])
  const builds = new Map<string, Record<string, string>>()
  let reference: Record<string, string> | undefined
  const runs = reports.map((source) => {
    const r = record.parse(source)
    const run = r.host + '/' + r.api
    assert.ok(pending.delete(run), 'Duplicate run ' + run)
    assert.equal(r.ready.api.toLowerCase().replaceAll(' ', ''), r.api)
    assert.ok(r.build['index.html'])
    if (builds.has(r.host))
      assert.deepEqual(builds.get(r.host), r.build, 'Different builds for ' + r.host)
    builds.set(r.host, r.build)
    const evidence: Record<string, string> = { environment: r.initial.digest, original: r.initial.hash }
    for (const key of keys) {
      const { min, max } = bounds(key, defaults)
      const row = z.record(z.string(), hash).parse(r[key])
      assert.equal(row[defaults[key]], r.initial.hash, key + ' reset')
      evidence[key + '/preview'] = hash.parse(r.previews[key])
      evidence[key + '/min'] = hash.parse(row[min])
      evidence[key + '/max'] = hash.parse(row[max])
      assert.equal(
        new Set([row[min], row[max], r.initial.hash, r.previews[key]]).size,
        4,
        key + ' inactive',
      )
    }
    for (const preset of presets) evidence[preset.name] = hash.parse(r[preset.name])
    assert.equal(evidence[presets[0].name], r.initial.hash)
    assert.equal(new Set(presets.map((p) => evidence[p.name])).size, presets.length)
    if (reference) assert.deepEqual(evidence, reference, 'Mismatch in ' + run)
    else reference = evidence
    return { run, adapter: r.ready.adapter, chrome: r.chrome, entry: r.build['index.html'] }
  })
  assert.equal(pending.size, 0, 'Missing ' + [...pending].join(', '))
  return {
    runs,
    controls: keys.length,
    previews: keys.length,
    detailedInputs: keys.length * 3,
    presets: presets.length,
    evidence: reference,
  }
}

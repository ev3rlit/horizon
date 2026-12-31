import { resolveSources } from './build.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { browserJob } from './device.mjs'
import { fixture, hash } from '../03/collect.mjs'
import { film } from './film.mjs'

const verified = new Map()
function maskOf(spec) {
  if (verified.has(spec.id)) return verified.get(spec.id)
  const cuts = []
  const a = film(spec, 1306),
    b = film(spec, 1879)
  const left = a.read('instance', Int32Array),
    right = b.read('instance', Int32Array)
  let visible = 0
  for (let j = 0; j < left.length; j++) {
    assert.equal(left[j], right[j])
    const hit = left[j] >= 0
    if (hit !== Boolean(cuts.length & 1)) cuts.push(j)
    visible += Number(hit)
  }
  const proof = {
    visible,
    publications: [a.publication, b.publication],
    digest: hash(JSON.stringify(cuts)),
  }
  const result = { proof, cuts }
  verified.set(spec.id, result)
  return result
}

const [
  label,
  mode = 'build',
  policyList = 'V',
  ids = 'tower-fhd,basin-fhd',
  apis = 'webgpu,webgl2',
  prefix = label,
  packet = '16',
] = process.argv.slice(2)
assert(/^(?:[0-9]|[12][0-9]|3[01])$/.test(packet))
const root = resolve('artifacts/virtualized-gi/04', label, 'lab')
const dest = join(import.meta.dirname, 'lab', prefix)
mkdirSync(dest, { recursive: true })
if (mode === 'build') {
  assert(!existsSync(join(root, 'probe.js')), 'Use a fresh build label.')
  // Capture diagnostics at the start and the final frozen table only. Production
  // passes, hit-only atlas writes and the actual foreground budget stay live.
  const snapshot = label.includes('snapshot')
  const replay = new Map()
  if (snapshot) {
    const revision = label.match(/^(V0|C[1-6])snapshot/)
    assert(revision)
    const index = revision[1] === 'V0' ? 0 : Number(revision[1][1])
    for (let n = 6; n > index; n--) {
      const log = join(import.meta.dirname, 'changes', 'C' + n, 'before.json')
      if (!existsSync(log)) continue
      const { baseline } = JSON.parse(readFileSync(log))
      for (const [file, digest] of Object.entries(baseline)) {
        if (!digest || file.includes('/tests/')) continue
        const input = readFileSync(join('artifacts/virtualized-gi/04/C' + n, 'source/before', file))
        assert.equal(hash(input), digest)
        replay.set(file, input.toString())
      }
    }
  }
  const marks = []
  await build({
    configFile: resolve('examples/rendering/spatial-scan/vite.config.ts'),
    logLevel: 'error',
    resolve: resolveSources,
    plugins: [
      {
        name: 'diagnostic-timestamps',
        enforce: 'pre',
        transform(text, path) {
          let output = replay.get(relative('.', path)) ?? text
          if (snapshot && path.endsWith('/lighting/layers.ts')) {
            assert(output.includes('function layerParts('))
            output =
              "import { input as inspectionInput } from '../ir/build'\n" +
              output.replace(
                'function layerParts(',
                `function layerParts(hybrid:boolean, virtual:boolean) {
                return diagnosticParts(hybrid,virtual).map(part=>
                  part.kind==='pass' && part.id.startsWith('lighting.layer')
                    ? {...part,when:inspectionInput('lab.readLayers')} : part)
              }
              function diagnosticParts(`,
              )
          }
          if (snapshot && path.endsWith('/lab-browser.mjs')) {
            output = output.replace('const snapshots = false', 'const snapshots = true')
            assert(output.includes('const snapshots = true'))
          }
          function before(key, needle, expression) {
            assert.equal(output.split(needle).length, 2, 'instrument ' + key)
            marks.push(key)
            output = output.replace(needle, expression + '\n' + needle)
          }
          if (path.endsWith('/lighting/receiver-read.ts')) {
            before('read', 'const hits = decodeReceivers(', 'globalThis.__trace?.input();')
            before('decode', 'stats.observed = hits.reduce', 'globalThis.__trace?.decode(hits);')
            if (label.endsWith('pairs')) {
              // A static control keeps only one native packet. It still owes a valid pin, a fresh
              // capture and the complete publication fence. No R data enters selection.
              output = output.replace(
                'const next = receive(c.world, hits, {',
                'const next = globalThis.__trace.held ?? receive(c.world, hits, {',
              )
              before(
                'freeze',
                'stats.candidates = next.length',
                'globalThis.__trace.freezePacket(next);',
              )
            }
          }
          if (path.endsWith('/lighting/receivers.ts')) {
            before('align', 'if (!receivers.length) return []', 'globalThis.__trace?.align(receivers);')
            if (label.endsWith('pairs'))
              before(
                'representatives',
                'const chosen = rankReceivers(',
                'globalThis.__trace.unique(claims,placements,prove);',
              )
            before(
              'rank',
              'const selected = chosen.picked',
              'globalThis.__trace?.rank(hits.length,candidates.size,chosen.picked,placements,claims.length,chosen.area);',
            )
          }
          if (output !== text) return { code: output, map: null }
        },
      },
    ],
    build: {
      emptyOutDir: false,
      outDir: root,
      rollupOptions: {
        input: join(import.meta.dirname, 'lab-browser.mjs'),
        output: { entryFileNames: 'probe.js' },
      },
    },
  })
  assert.deepEqual(marks.sort(), [
    'align',
    'decode',
    ...(label.endsWith('pairs') ? ['freeze'] : []),
    'rank',
    'read',
    ...(label.endsWith('pairs') ? ['representatives'] : []),
  ])
  writeFileSync(
    join(root, 'index.html'),
    '<html><head><link rel="icon" href="data:,"></head><body style="margin:0;overflow:hidden"><script type="module" src="./probe.js"></script></body></html>',
    { flag: 'wx' },
  )
  console.log(label, hash(readFileSync(join(root, 'probe.js'))))
} else {
  const bundle = hash(readFileSync(join(root, 'probe.js')))
  for (const id of ids.split(','))
    for (const api of apis.split(','))
      for (const policy of policyList.split(',')) {
        const spec = fixture.views.find((v) => v.id === id)
        const { size } = spec
        const stem = [api, id, policy, mode].join('-')
        const report = { api, id, size, mode, policy, bundle, at: new Date().toISOString(), errors: [] }
        const file = join(dest, stem + '.json.gz')
        if (existsSync(file)) continue
        console.log('start', stem)
        try {
          const paired = mode.startsWith('pair')
          assert.equal(paired, label.endsWith('pairs'))
          const mask = mode === 'curve' || paired || mode === 'union' ? maskOf(spec) : null
          if (mask) report.reference = mask.proof
          await browserJob(root, file, report, async (page, url) => {
            await page.goto(url)
            const raw = await page.evaluate(
              async (a) =>
                JSON.stringify(await (a[2] === 'A01' ? window.original(...a) : window.measure(...a))),
              [
                id,
                api,
                policy,
                mode,
                mode === 'split' ? 400 : paired ? 3600 : mask ? 1500 : 280,
                mask?.cuts,
                Number(packet),
              ],
            )
            const result = JSON.parse(raw)
            report.data = result
            assert.deepEqual(result.frame, {
              sourceKey: spec.source[0],
              viewKey: spec.stillView[0],
              time: 7.68,
              size,
            })
            if (policy === 'A01') {
              const png = await page.screenshot()
              assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], size)
              report.photo = { name: stem + '.png', sha256: hash(png) }
              writeFileSync(join(dest, stem + '.png'), png, { flag: 'wx' })
              await page.evaluate(() => window.finish())
              return
            }
            assert(result.rows[0].bound === 0 && result.rows.every((r) => r.bound <= 16))
            if (policy === 'V') assert(result.rows.some((r) => r.selection && r.accepted))
            if (paired) {
              if (mode === 'pairFirst') {
                assert(result.packets.length > 0)
                assert.equal(result.fixed.packet, result.packets.length - 1)
                assert.equal(result.batches.filter((r) => r.selected.length).length, 1)
              } else {
                assert.equal(result.fixed?.packet ?? 16, Number(packet))
                assert.equal(result.batches.length, 1)
              }
              assert(result.fixed?.keys.length)
              assert.equal(
                result.fixed.keys.length,
                result.result.bound,
                'partial bank, no paired score',
              )
            }
            if (mask)
              assert(
                result.curve.length >= 2 && result.curve.every((r) => r.visible === mask.proof.visible),
              )
            const s = result.split
            if (mode === 'split')
              assert(s && s.groups.zero[0] + s.groups.positive[0] > 0, 'no independent split signal')
          })
        } catch (e) {
          report.errors.push(String(e).slice(0, 1650))
          process.exitCode = 1
        }
        report.end = new Date().toISOString()
        writeFileSync(file, gzipSync(JSON.stringify(report)), { flag: 'wx' })
        const d = report.data
        console.log(
          stem,
          d?.rows?.length,
          d?.batches?.length,
          d?.result?.bound,
          d?.atTwo?.high,
          d?.last?.high,
          d?.split?.groups,
          report.errors,
        )
      }
}

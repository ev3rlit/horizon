import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { cpus, loadavg, arch, platform, release, availableParallelism } from 'node:os'
import { root, here, work, read, write, sha } from './build.mjs'
import { jobs } from '../02/plan.mjs'

const [op, phase = 'A', host, extra] = process.argv.slice(2)
const out = resolve(process.env.POLICY04_OUT ?? join(work, 'replay'))
const dir = join(out, phase)
const hostNames = ['node', 'chrome']
const stamp = () => ({ at: new Date().toISOString(), load: loadavg() })
const preflight = [
  ['E2', 'D', '17'],
  ['E2', 'S', '100'],
  ['E2', 'D', '100'],
  ['E2', 'L', '17'],
  ['E3', 'F2'],
  ['E3', 'F2-fresh'],
  ['E3', 'U'],
  ['E4', 'T'],
  ['E5', 'R', 'skew'],
  ['E5', 'B', 'skew'],
  ['E6', 'D+D', 'shared', 'batch'],
  ['E6', 'together'],
  ['E6', 'limit2+limit2', 'shared', 'batch'],
  ['E7', 'prepare1'],
  ['E7', 'prepare2'],
  ['E7', 'D'],
  ['E8', '4to4'],
  ['E8', '4to2'],
].map(([id, policy, input, first]) => ({
  ...jobs().find((j) => j.id === id && (!input || j.input === input) && (!first || j.first === first)),
  policy,
}))
const power = () => {
  try {
    return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' })
      .trim()
      .replace(/\(id=\d+\)/, '')
  } catch {
    return 'unavailable'
  }
}
function sourceBuild(version) {
  const versionDir = join(work, version)
  const build = read(join(versionDir, 'build.json'))
  for (const [file, expected] of Object.entries(build.sources))
    assert.equal(sha(join(root, file)), expected, file)
  for (const env of hostNames)
    for (const [name, expected] of Object.entries(build.hosts[env]))
      assert.equal(sha(join(versionDir, env, name + '.mjs')), expected)
  return build
}
async function browserSession() {
  const { chromium } = await import('playwright')
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(
        '<!doctype html><meta charset="UTF-8"><link rel="icon" href="data:,"><title>Everlight CPU</title>',
      )
    }
    if (!/^\/(v03|B1|B2)\/(main|worker)\.mjs$/.test(req.url)) return res.writeHead(404).end()
    const [, version, file] = req.url.split('/')
    res.setHeader('Content-Type', 'text/javascript')
    res.end(readFileSync(join(work, version, 'chrome', file)))
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const address = 'http://127.0.0.1:' + server.address().port
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  let browser
  const close = async () => {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  }
  try {
    browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
    })
    async function run(version, cfg, smoke) {
      const page = await browser.newPage()
      const errors = []
      let spawned = 0
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('worker', () => spawned++)
      try {
        await page.goto(address)
        await page.bringToFront()
        const payload = await page.evaluate(
          async ({ version, cfg, smoke }) => {
            if (document.hidden || crossOriginIsolated || !isSecureContext)
              throw Error('browser environment')
            let hidden = 0
            document.addEventListener('visibilitychange', () => {
              if (document.hidden) hidden++
            })
            const app = await import('/' + version + '/main.mjs')
            const result = cfg ? await app.run(cfg, smoke) : app.profile()
            return JSON.stringify({ ...result, hidden })
          },
          { version, cfg, smoke },
        )
        const data = JSON.parse(payload)
        assert.deepEqual(errors, [])
        assert.equal(data.hidden, 0)
        if (cfg) assert.equal(data.life.created, spawned)
        return { ...data, chrome: browser.version(), spawned }
      } finally {
        await page.close()
      }
    }
    return { run, close }
  } catch (e) {
    await close()
    throw e
  }
}
const launchNode = (version, cfg, smoke) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [import.meta.filename, 'worker', version, JSON.stringify(cfg ?? null), smoke ? '1' : '0'],
      { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2, timeout: 180000 },
    ),
  )
const runner = async (env) =>
  env === 'chrome' ? browserSession() : { run: launchNode, close: async () => {} }
const saveRaw = (path, obj) =>
  writeFileSync(path, gzipSync(JSON.stringify(obj), { level: 6 }), { flag: 'wx' })
const loadRaw = (path) => JSON.parse(gunzipSync(readFileSync(path)))
const countUsed = () =>
  ['A', 'B1', 'B2'].reduce((n, name) => {
    const path = join(out, name, 'ledger')
    return n + (existsSync(path) ? readdirSync(path).filter((s) => s.endsWith('.json')).length : 0)
  }, 0)
const checkVersion = (version) => assert(['v03', 'B1', 'B2'].includes(version))
function jobsFor(name) {
  if (name === 'A') return jobs().map((job) => ({ ...job, versions: { A: 'v03', B: 'v03' } }))
  const spec = read(join(out, name, 'target.json'))
  checkVersion(spec.previous)
  assert(spec.hypothesis && spec.metric && spec.preserve)
  const selected = jobs().filter((job) => [job.id, job.input, job.A, job.B].join('/') === spec.contrast)
  assert.equal(selected.length, 8)
  return selected.map((job) => ({
    ...job,
    A: spec.policy,
    B: spec.policy,
    versions: { A: spec.previous, B: name },
  }))
}
function freeze() {
  const rows = jobsFor(phase)
  assert.equal(rows.length, phase === 'A' ? 168 : 8)
  const builds = {}
  for (const v of new Set(rows.flatMap((j) => Object.values(j.versions)))) {
    const info = sourceBuild(v)
    const profile = read(join(out, 'preflight-' + v + '.json'))
    assert.equal(profile.source, info.source)
    assert.deepEqual(profile.hosts, info.hosts)
    write(join(dir, 'inputs-' + v + '.json'), info)
    builds[v] = {
      source: info.source,
      archive: info.archive,
      compiled: info.compiled,
      hosts: info.hosts,
      profile: sha(join(out, 'preflight-' + v + '.json')),
    }
  }
  const manifest = {
    phase,
    created: stamp(),
    power: power(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    environment: {
      system: [platform(), release(), arch()],
      model: cpus()[0].model,
      logical: availableParallelism(),
      node: process.version,
      chrome: read(join(out, 'preflight-v03.json')).chrome.chrome,
    },
    builds,
    commands: ['preflight', 'freeze', 'measure node', 'measure chrome'],
    limits: { baseline: 168, variants: 2, extra: 16, total: 184 },
    previous: countUsed(),
    planned: rows.length,
    target: phase === 'A' ? undefined : read(join(dir, 'target.json')),
    seeds: {
      village: 'Village(i+1) gets i+1 on first fork step after 86 ticks',
      terrain: '10000*i+2*seq+right',
      series: '2*i+right+seq',
    },
    policy: {
      rules: read(join(out, 'preflight-v03.json')).node.ir,
      algorithm: 'studio.workload@1',
      adaptive: '03 3:1 / hold 8',
      shared: 'limit 4; F2+F2 fixed 2, D+D sequential, limit2+limit2 plan caps, together openTogether',
      legacy: 'L auto; prepareN parallel prepare',
      restart: 'stay4, 4to4, 4to2 fixed; save at 60',
      lifetime: 'reuse except F2-fresh and legacy',
    },
    rows: rows.map((job, i) => ({ key: phase + '-' + String(i + 1).padStart(3, '0'), ...job })),
  }
  write(join(dir, 'manifest.json'), manifest)
  console.log('sealed', phase, sha(join(dir, 'manifest.json')), manifest.planned)
}
if (op === 'worker') {
  const app = await import(join(work, phase, 'node/main.mjs'))
  const cfg = JSON.parse(host)
  const result = cfg ? await app.run(cfg, extra === '1') : app.profile()
  process.stdout.write(JSON.stringify(result))
} else if (op === 'preflight') {
  const version = phase === 'A' ? 'v03' : phase
  const b = sourceBuild(version)
  mkdirSync(out, { recursive: true })
  const proof = { source: b.source, hosts: b.hosts, started: stamp(), power: power(), checks: [] }
  for (const env of hostNames) {
    const bridge = await runner(env)
    try {
      proof[env] = await bridge.run(version)
      for (const x of preflight) {
        const cfg = { ...x, host: env }
        const r = await bridge.run(version, cfg, true)
        proof.checks.push({
          env,
          id: x.id,
          policy: x.policy,
          input: x.input,
          created: r.life.created,
          ended: r.life.ended,
          actual: r.decisions.map((d) => d.after?.actual ?? d.initial.workers ?? 0),
          final: r.final,
          outputs: r.audit.map(({ world, batch }) => [world?.actual, batch?.actual]),
        })
        console.log('checked', env, x.id, x.policy, x.input)
      }
    } finally {
      await bridge.close()
    }
  }
  write(join(out, 'preflight-' + version + '.json'), proof)
} else if (op === 'freeze') {
  assert(['A', 'B1', 'B2'].includes(phase))
  mkdirSync(dir, { recursive: true })
  freeze()
} else if (op === 'measure') {
  assert(hostNames.includes(host) && ['A', 'B1', 'B2'].includes(phase))
  const manifestPath = join(dir, 'manifest.json')
  const manifest = read(manifestPath)
  const keyHash = sha(manifestPath)
  assert.deepEqual(
    manifest.rows.map(({ key, ...row }) => row),
    jobsFor(phase),
  )
  for (const v of Object.keys(manifest.builds)) {
    const b = sourceBuild(v)
    assert.deepEqual(b, read(join(dir, 'inputs-' + v + '.json')))
    assert.equal(manifest.builds[v].profile, sha(join(out, 'preflight-' + v + '.json')))
  }
  const ledger = join(dir, 'ledger'),
    data = join(dir, 'data')
  for (const path of [ledger, data]) mkdirSync(path, { recursive: true })
  const queue = manifest.rows.filter((j) => j.host === host)
  const bridge = await runner(host)
  try {
    const meta = await bridge.run(manifest.rows[0].versions.B)
    assert.equal(meta.environment.logical, manifest.environment.logical)
    if (host === 'chrome') assert.equal(meta.chrome, manifest.environment.chrome)
    for (const row of queue) {
      const record = join(ledger, row.key + '.json')
      const arm = (side) => join(data, row.key + '-' + side + '.json.gz')
      if (existsSync(record) && ['A', 'B'].every((s) => existsSync(arm(s)))) continue
      const used = countUsed()
      assert(used < 184)
      if (!existsSync(record))
        write(record, {
          key: row.key,
          manifest: keyHash,
          stamp: stamp(),
          power: power(),
          number: used + 1,
        })
      assert.equal(read(record).manifest, keyHash)
      for (const side of row.order) {
        if (existsSync(arm(side))) continue
        const version = row.versions[side],
          before = stamp()
        const trial = { ...row, side, version, policy: row[side] }
        for (const [entry, expected] of Object.entries(manifest.builds[version].hosts[host]))
          assert.equal(sha(join(work, version, host, entry + '.mjs')), expected)
        try {
          const r = await bridge.run(version, trial, false)
          saveRaw(arm(side), { trial, before, after: stamp(), manifest: keyHash, ...r })
          console.log(
            row.key,
            host,
            row.id,
            row.input,
            side,
            trial.policy,
            version,
            Math.round(r.finish - r.start - r.probeMs),
            'ms',
            r.life.created,
            'created',
            r.decisions
              .filter((x) => !x.probe)
              .map((d) => d.after?.actual ?? d.initial.workers ?? 0)
              .join(','),
          )
        } catch (error) {
          saveRaw(arm(side), {
            trial,
            before,
            after: stamp(),
            manifest: keyHash,
            error: String(error.stack).slice(0, 5000),
          })
          console.error('FAILED', row.key, side, String(error.stack).slice(0, 1400))
        }
      }
      const pair = ['A', 'B'].map((side) => loadRaw(arm(side)))
      const receipt = (arm) =>
        arm.audit?.map(({ world, batch }) => [
          world?.actual,
          world?.observe,
          world?.first,
          world?.last,
          batch?.actual,
        ])
      try {
        assert.deepEqual(receipt(pair[0]), receipt(pair[1]))
      } catch (e) {
        console.error('RECEIPT DIFFERENCE', row.key, e.message.slice(0, 600))
      }
    }
  } finally {
    await bridge.close()
  }
  console.log('allocated', countUsed(), 'of 184')
} else throw Error('preflight | freeze | measure A|B1|B2 node|chrome')

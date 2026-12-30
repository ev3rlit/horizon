// Only 'draw' can select inputs. The pair ledger is written before either arm starts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join, relative } from 'node:path'
import { cpus, loadavg, arch, platform, release, availableParallelism } from 'node:os'
import { root, read, write, sha } from '../04/build.mjs'
import { jobs, decode, candidates } from '../02/plan.mjs'

const [op, host, arg, short] = process.argv.slice(2)
const here = import.meta.dirname,
  work = join(root, 'dist/policy-05')
const local = (file) => join(here, file)
const output = (env, file) => join(work, 'F1', env, file + '.mjs')
const hosts = ['node', 'chrome']
const stamp = () => ({ at: new Date().toISOString(), load: loadavg() })
const power = () => {
  try {
    return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' })
      .trim()
      .replace(/\(id=\d+\)/, '')
  } catch {
    return 'unavailable'
  }
}
const loadArm = (row, side) => JSON.parse(gunzipSync(readFileSync(arm(row, side))))
const arm = (row, side) => local('data/' + row.key + '-' + side + '.json.gz')
const freeze = local('freeze.json'),
  draw = local('draw.json'),
  manifest = local('manifest.json')
const matrix = read(local('../02/matrix.json'))
const inputs = local('inputs-F1.json'),
  profile = local('preflight-F1.json')
const buildFile = join(work, 'F1/build.json')

async function bridge(env) {
  if (env === 'node')
    return {
      async run(cfg, smoke = false) {
        return JSON.parse(
          execFileSync(
            process.execPath,
            [import.meta.filename, 'worker', 'node', JSON.stringify(cfg ?? null), smoke ? '1' : '0'],
            { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2, timeout: 180000 },
          ),
        )
      },
      async close() {},
    }
  const { chromium } = await import('playwright')
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (env === 'isolated') {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    }
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      return res.end(
        '<!doctype html><meta charset="UTF-8"><link rel="icon" href="data:,"><title>Execution Policy 05</title>',
      )
    }
    if (!/^\/(main|worker|restore)\.mjs$/.test(req.url)) return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/javascript')
    res.end(readFileSync(output('chrome', req.url.slice(1, -4))))
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  let browser
  async function close() {
    await browser?.close()
    server.closeAllConnections()
    server.close()
  }
  try {
    browser = await chromium.launch({
      chromiumSandbox: true,
      executablePath: process.env.CHROMIUM_PATH ?? (existsSync(chrome) ? chrome : undefined),
    })
    async function run(cfg, smoke = false, restore = false) {
      const page = await browser.newPage()
      const errors = []
      let spawned = 0
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('worker', () => spawned++)
      try {
        await page.goto('http://127.0.0.1:' + server.address().port)
        await page.bringToFront()
        const payload = await page.evaluate(
          async ({ cfg, smoke, restore, isolated }) => {
            if (document.hidden || crossOriginIsolated !== isolated || !isSecureContext)
              throw Error('browser environment')
            let hidden = 0
            document.addEventListener('visibilitychange', () => {
              if (document.hidden) hidden++
            })
            const app = await import(restore ? '/restore.mjs' : '/main.mjs')
            const result = restore
              ? await app.restore(cfg)
              : cfg
                ? await app.run(cfg, smoke)
                : app.profile()
            return JSON.stringify({ ...result, hidden })
          },
          { cfg, smoke, restore, isolated: env === 'isolated' },
        )
        const data = JSON.parse(payload)
        assert.deepEqual(errors, [])
        assert.equal(data.hidden, 0)
        if (cfg)
          assert.equal(
            restore ? data.facts.reduce((n, d) => n + d.launched, 0) : data.life.created,
            spawned,
          )
        return { ...data, chrome: browser.version(), spawned }
      } finally {
        await page.close()
      }
    }
    return { run, close }
  } catch (error) {
    await close()
    throw error
  }
}

function verifyBuild() {
  const build = read(buildFile)
  const cwd = readFileSync(join(work, 'accept/dist/policy-03/directory'), 'utf8')
  assert.equal(build.archive, sha(join(work, 'package/artifacts/everlight-engine-0.2.0.tgz')))
  for (const [file, sum] of Object.entries(build.dependencies))
    assert.equal(sha(join(cwd, file)), sum, file)
  for (const [file, sum] of Object.entries(build.sources)) assert.equal(sha(join(root, file)), sum, file)
  for (const env of hosts)
    for (const [name, sum] of Object.entries(build.hosts[env]))
      assert.equal(sha(output(env, name)), sum, name)
  return build
}

async function preflight() {
  const build = verifyBuild()
  const previous = read(local('../04/preflight-B1.json'))
  const result = { started: stamp(), source: build.source, hosts: build.hosts, checks: [] }
  for (const env of hosts) {
    const runner = await bridge(env)
    try {
      result[env] = await runner.run()
      assert.deepEqual(result[env].ir, previous[env].ir)
      for (const { id, policy, input } of previous.checks.filter((c) => c.env === env)) {
        const first = id === 'E6' && policy !== 'together' ? 'batch' : undefined
        const cfg = jobs().find(
          (j) => j.host === env && j.id === id && j.input === input && (!first || j.first === first),
        )
        assert(cfg)
        const r = await runner.run({ ...cfg, policy }, true)
        result.checks.push({
          env,
          id,
          policy,
          input,
          created: r.life.created,
          ended: r.life.ended,
          actual: r.decisions.map((d) => d.after?.actual ?? d.initial.workers ?? 0),
          final: r.final,
          outputs: r.audit.map(({ world, batch }) => [world?.actual ?? null, batch?.actual ?? null]),
        })
      }
    } finally {
      await runner.close()
    }
    console.log(env, result.checks.length)
  }
  assert.deepEqual(result.checks, previous.checks)
  write(profile, result)
}
function seal() {
  const { source, compiled, archive, hosts: entries } = verifyBuild()
  const pre = read(profile),
    chrome = read(local('chrome.json'))
  assert.deepEqual(entries, pre.hosts)
  assert.deepEqual(pre.checks, read(local('../04/preflight-B1.json')).checks)
  assert.deepEqual(pre.node.ir, pre.chrome.ir)
  assert.equal(pre.node.environment.logical, availableParallelism())
  assert.equal(pre.chrome.environment.logical, availableParallelism())
  assert.equal(pre.chrome.chrome, chrome.version)
  assert.deepEqual(read(local('node.json')), read(local('../04/B1/node-check.json')))
  assert.deepEqual(chrome, read(local('../04/B1/chrome-check.json')))
  assert.deepEqual(
    Object.values(chrome.lab).map((x) => x.created),
    [0, 4, 9, 0],
  )
  const files = {}
  for (const name of [
    'run.mjs',
    'build.mjs',
    'restore.mjs',
    'node.json',
    'chrome.json',
    'regression.json',
    'preflight-F1.json',
    '../02/matrix.json',
    '../02/plan.mjs',
    '../04/main.mjs',
    '../04/cases.mjs',
    '../04/worker.mjs',
    '../04/oracle.mjs',
    '../04/report.mjs',
    '../04/trace.mjs',
  ]) {
    files[relative(root, local(name))] = sha(local(name))
  }
  write(inputs, read(buildFile))
  write(freeze, {
    phase: '05',
    created: stamp(),
    power: power(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    environment: {
      system: [platform(), release(), arch()],
      model: cpus()[0].model,
      logical: availableParallelism(),
      node: process.version,
      chrome: chrome.version,
    },
    inputs: sha(inputs),
    files,
    builds: { F1: { archive, source, compiled, hosts: entries, profile: sha(profile) } },
    ir: pre.node.ir,
  })
  console.log('sealed', sha(freeze))
}
function rowsFor({ E2: villages, E3: [grid, owners], E5: weights }) {
  const rows = []
  const trials = [
    ['E2', 'S', 'D', { villages }],
    ['E3', 'G', 'D', { grid, owners, units: grid * grid * owners }],
    ['E5', 'R', 'B', { weights }],
  ]
  for (const env of hosts)
    for (const [id, A, B, special] of trials) {
      const { byInput, ...shared } = matrix.inputs[id]
      for (const [n, order] of matrix.orders.entries()) {
        rows.push({
          key: '05-' + String(rows.length + 1).padStart(3, '0'),
          host: env,
          id,
          input: 'held',
          settings: { ...shared, ...special },
          A,
          B,
          repeat: n + 1,
          order,
          versions: { A: 'F1', B: 'F1' },
        })
      }
    }
  assert.equal(rows.length, matrix.verify.pairs)
  return rows
}
function locked() {
  const seal = read(freeze)
  assert.equal(sha(inputs), seal.inputs)
  assert.deepEqual(verifyBuild(), read(inputs))
  for (const [file, sum] of Object.entries(seal.files)) assert.equal(sha(join(root, file)), sum, file)
  assert.equal(process.version, seal.environment.node)
  assert.equal(availableParallelism(), seal.environment.logical)
  return seal
}
function plan() {
  const frozen = locked()
  const sample = read(draw)
  assert.equal(sample.build, sha(freeze))
  assert(frozen.created.at <= sample.at)
  assert.deepEqual(sample.options, candidates())
  assert.deepEqual(sample.selected, decode(sample.seed))
  const rows = rowsFor(sample.selected)
  return {
    phase: '05',
    build: sample.build,
    draw: sha(draw),
    environment: frozen.environment,
    builds: frozen.builds,
    previous: 0,
    planned: rows.length,
    rows,
  }
}
async function measure() {
  assert(hosts.includes(host))
  const { created, ...fixed } = read(manifest)
  assert.deepEqual(fixed, plan())
  assert(read(draw).at <= created.at)
  const keyHash = sha(manifest)
  const ledger = local('ledger')
  for (const dir of [ledger, local('data')]) mkdirSync(dir, { recursive: true })
  const runner = await bridge(host)
  try {
    const meta = await runner.run()
    assert.equal(meta.environment.logical, fixed.environment.logical)
    assert.deepEqual(meta.ir, read(freeze).ir)
    if (host === 'chrome') assert.equal(meta.chrome, fixed.environment.chrome)
    for (const [index, row] of fixed.rows.entries()) {
      const record = join(ledger, row.key + '.json')
      if (row.host !== host) {
        if (host === 'chrome') assert(['A', 'B'].every((side) => existsSync(arm(row, side))))
        continue
      }
      if (existsSync(record)) {
        // A partial pair is an interrupted observation. Never rerun it.
        assert.equal(read(record).manifest, keyHash)
        assert(['A', 'B'].every((side) => existsSync(arm(row, side))))
        continue
      }
      assert.equal(readdirSync(ledger).length, index)
      write(record, {
        key: row.key,
        manifest: keyHash,
        stamp: stamp(),
        power: power(),
        number: index + 1,
      })
      for (const side of row.order) {
        const trial = { ...row, side, version: 'F1', policy: row[side] },
          before = stamp()
        for (const [name, sum] of Object.entries(fixed.builds.F1.hosts[host]))
          assert.equal(sha(output(host, name)), sum)
        let result
        try {
          result = await runner.run(trial)
        } catch (error) {
          result = { error: String(error.stack).slice(0, 5000) }
          console.error('failed', row.key, side, result.error.slice(0, 600))
        }
        writeFileSync(
          arm(row, side),
          gzipSync(JSON.stringify({ trial, before, after: stamp(), manifest: keyHash, ...result })),
          { flag: 'wx' },
        )
        console.log(
          row.key,
          host,
          row.id,
          trial.policy,
          Math.round(result.finish - result.start - result.probeMs),
          result.life?.created,
        )
      }
    }
  } finally {
    await runner.close()
  }
}
async function restore() {
  const { created, ...fixed } = read(manifest)
  assert.deepEqual(fixed, plan())
  const rows = fixed.rows.filter((r) => r.id === 'E5')
  const arms = rows.flatMap((r) => ['A', 'B'].map((side) => loadArm(r, side).audit[0].batch))
  assert.equal(arms.length, 16)
  for (const batch of arms) assert.deepEqual(batch, arms[0])
  const { values, boundary } = arms[0]
  const payload = { values, boundary, settings: rows[0].settings }
  const node = await (await import(output('node', 'restore'))).restore(payload)
  const result = { matchingArms: arms.length, node }
  for (const env of ['chrome', 'isolated']) {
    const runner = await bridge(env)
    try {
      const { chrome, hidden, spawned, ...data } = await runner.run(payload, false, true)
      assert.equal(chrome, fixed.environment.chrome)
      assert.deepEqual(data, JSON.parse(JSON.stringify(node)))
      result[env] = data
    } finally {
      await runner.close()
    }
  }
  write(local('restore.json'), result)
  console.log(node.facts)
}

if (op === 'worker') {
  const app = await import(output('node', 'main'))
  const cfg = JSON.parse(arg)
  process.stdout.write(JSON.stringify(cfg ? await app.run(cfg, short === '1') : app.profile()))
} else if (op === 'preflight') await preflight()
else if (op === 'freeze') seal()
else if (op === 'draw' || op === 'plan') {
  if (op === 'draw') {
    assert(!existsSync(draw) && !existsSync(manifest))
    locked()
    execFileSync(process.execPath, [local('../02/plan.mjs'), '05', sha(freeze), draw])
  }
  const schedule = plan()
  write(manifest, { ...schedule, created: stamp() })
  console.log(sha(manifest), schedule.planned, read(draw).selected)
} else if (op === 'measure') await measure()
else if (op === 'restore') await restore()
else throw Error('preflight | freeze | draw | plan | measure node|chrome | restore')

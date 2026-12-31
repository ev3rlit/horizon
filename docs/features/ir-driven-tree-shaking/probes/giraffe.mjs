// In the scratch source root, pass the Git checkout as the first argument after "-".
import { execFileSync } from 'node:child_process'
import { readFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import * as composition from 'everlight-engine/composition'
import * as base from './examples/giraffe-spin/abilities.ts'

const file = 'examples/giraffe-spin/index.html'
const get = (ref) =>
  ref ? execFileSync('git', ['show', ref + ':' + file], { cwd: process.argv[2] }) : readFileSync(file)
function decode(ref) {
  const html = get(ref),
    base64 = html.toString().match(/H4sI[A-Za-z0-9+/=]+/)[0]
  const z = Buffer.from(base64, 'base64'),
    data = gunzipSync(z)
  const out = Buffer.from(data)
  let i = 0
  function plane(n) {
    for (let j = 0; j < n; j++) {
      const code = data[i + j] | (data[i + n + j] << 8)
      const value = ref === '383247ca^' ? code : (code >>> 1) ^ -(code & 1)
      out[i + j] = value
      out[i + n + j] = value >> 8
    }
    i += 2 * n
  }
  // Counts from the fixed giraffe mesh, not a general model reader.
  const v = 5658,
    b = 2789
  plane(8934 * 3)
  i += 6 * v
  for (let age = 0; age < 2; age++) {
    for (let j = 0; j < 3; j++) plane(v)
    for (let frame = 0; frame < 10; frame++) {
      plane(16)
      for (let j = 0; j < 3; j++) plane(b)
    }
    for (let j = 0; j < 9; j++) plane(v)
  }
  assert.equal(i, data.length)
  console.log(
    ref || 'work',
    html.length,
    base64.length,
    z.length,
    data.length,
    createHash('sha256').update(out).digest('hex'),
  )
  return out
}
const old = decode('383247ca^')
for (const ref of ['383247ca', null]) assert.ok(old.equals(decode(ref)))

for (const expr of [
  'wind.sway',
  '[wind.sway,wind.sway]',
  'wind.windGLSL',
  '[wind.sway, wind.windGLSL]',
  '[wind.sway,wind.gust,wind.flutter,wind.windGLSL]',
]) {
  const out = await build({
    stdin: {
      contents:
        "import * as wind from './examples/giraffe-spin/wind.generated.js';globalThis.result=" + expr,
      resolveDir: process.cwd(),
    },
    tsconfigRaw: {},
    write: false,
    minify: true,
    bundle: true,
    target: 'es2021',
    metafile: true,
  })
  const code = out.outputFiles[0].text
  console.log(
    expr,
    Buffer.byteLength(code),
    [...code.matchAll(/float (\w+)\(/g)].map((m) => m[1]),
    (code.match(/Math\.sin/g) || []).length,
  )
}

const dir = mkdtempSync('examples/giraffe-analysis-')
const read = (name) => readFileSync('examples/giraffe-spin/' + name, 'utf8')
const write = (name, content) => writeFileSync(dir + '/' + name, content)
try {
  cpSync('examples/giraffe-spin', dir, { recursive: true })
  const ability = read('abilities.ts')
  write('payload.ts', ability.replace('increment(meals, 1)', 'increment(meals, c.payload())'))
  const changed = await import('./' + dir + '/payload.ts')
  const table = changed.bakeAbilities()
  assert.deepEqual(table, base.bakeAbilities())
  const id = table.edges.bite[table.edges.graze[0]]
  const run = changed.giraffeAbilities().create()
  run.send('graze')
  run.send('bite', 2)
  const observed = run.read(composition.ref('Giraffe', 'meals'))
  console.log(table.targets[id], observed / 8)
  assert.equal(table.targets[id], 1 / 8)
  assert.equal(observed, 2)
  run.dispose()
  write('emit.ts', ability.replace('c.increment(meals, 1)', "c.increment(meals, 1), c.emit('notice')"))
  const emit = await import('./' + dir + '/emit.ts')
  assert.throws(() => emit.bakeAbilities(), /Unsupported ability effect: emit/)
  write('cos.ts', read('wind.ts').replace('sin(add(', 'operation.math.cos(add('))
  const cos = await import('./' + dir + '/cos.ts')
  assert.throws(() => cos.windSource(), /Unsupported wind expression in sway/)
  const runNode = (...args) =>
    execFileSync(process.execPath, ['--import', 'tsx', ...args], { stdio: 'inherit' })
  // Print existing outputs only. No changes to the bundle input or build options.
  write(
    'build.mjs',
    read('build.mjs').replace(
      'const runtime =',
      'console.log(JSON.stringify(metafile.outputs))\nconst runtime =',
    ),
  )
  for (const n of [8, 4, 8]) {
    const ab = base.bakeAbilities(n)
    const edges = Object.values(ab.edges).flat()
    const accepted = edges.filter((i) => i !== -1).length
    assert.deepEqual(
      [ab.targets.length, accepted, edges.length - accepted],
      n === 8 ? [51, 171, 288] : [31, 107, 172],
    )
    console.log(
      'servings, states, accepted, rejected, table bytes',
      n,
      ab.targets.length,
      accepted,
      edges.length - accepted,
      Buffer.byteLength(JSON.stringify(ab)),
    )
    write('abilities.ts', ability.replace('servingsPerAdult = 8', 'servingsPerAdult = ' + n))
    runNode(dir + '/build.mjs')
    const html = readFileSync(dir + '/index.html')
    console.log(createHash('sha256').update(html).digest('hex'))
    if (n === 8) assert.ok(html.equals(readFileSync(file)))
    else {
      write(
        'abilities.test.mjs',
        read('abilities.test.mjs').replace('targets.length, 51', 'targets.length, 31'),
      )
      write(
        'feeding.test.mjs',
        read('feeding.test.mjs').replaceAll('n < 8', 'n < 4').replaceAll('/ 8', '/ 4'),
      )
      runNode(
        '--test',
        '--test-name-pattern=Every reachable action|Each successful mouthful|Contact is counted once|jump on either side',
        dir + '/abilities.test.mjs',
        dir + '/feeding.test.mjs',
      )
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

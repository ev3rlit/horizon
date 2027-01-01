// A11 / PH04 concrete debris / remove reference, analysis, host state and network.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { bakeMaterial, packMaterialGraph, restoreMaterialGraph } from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from '../../examples/rendering/materials/catalog/index.ts'
import { referenceFixture, id } from './reference.mjs'

const { bytes: sourceBytes } = referenceFixture()
const bundle = packMaterialGraph(openCatalogEntry(id), catalogHost)
const render = { width: 128, height: 128, extentM: bundle.graph.catalog.extentM }
const document = { bundle, render }
const bytes = (o) => Buffer.from(JSON.stringify(o))
const approved = bytes(document)
assert.equal(
  createHash('sha256').update(approved).digest('hex'),
  '22436697eddc791284e635176d1ff36ecfad88a48e15c0e54bfcc52a02225b48',
  'The reviewed IR, dependencies or render settings changed',
)
// This is an allowlist of one reviewed graph, including its calibrated scalar controls.
// No input, including a newly packed graph with a valid digest, may enlarge that list.
function approve(value) {
  if (!approved.equals(bytes(value))) throw Error('unapproved declaration')
  const { graph } = value.bundle
  assert.equal(graph.source.bindings.length, 0)
  assert.equal(
    graph.source.program.compose.find((s) => s.use === 'finish@1').options.body.compose[0].options.seed,
    7,
  )
  const { plan } = restoreMaterialGraph(value.bundle, catalogHost, bundle.digest).read()
  assert.ok(plan.steps.every((s) => s.reads.length === 0 && s.op !== 'imageMask'))
  return plan
}
for (const payload of ['reference/example/height.png', Array(128 ** 2).fill(1)]) {
  const altered = structuredClone(document)
  altered.bundle.graph.source.program.compose[1].options.body.compose[0].options.data = payload
  assert.throws(() => approve(altered), /unapproved declaration/)
}
const expected = bakeMaterial(approve(document).surface, render)

// Browser-target CPU kernel, statically bundled. No resolver or filesystem API is shipped.
const buildResult = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
    import {restoreMaterialGraph} from './packages/rendering/src/features/material/bundle.ts'
    import {bakeMaterial} from './packages/rendering/src/features/material/bake.ts'
    import {materialPrimitives} from './packages/rendering/src/features/material/primitives.ts'
    export function replay({bundle,render},pin){
      const functions=Object.fromEntries(bundle.host.filter(h=>Object.hasOwn(materialPrimitives,h.use)).map(h=>[h.use,materialPrimitives[h.use]]))
      const host={functions,environment:{'room@1':'1','finish@1':'1'}}
      const {plan}=restoreMaterialGraph(bundle,host,pin).read()
      if(!plan||plan.steps.some(s=>s.reads.length||s.op==='imageMask'))throw Error('external read')
      return bakeMaterial(plan.surface,render).planes
    }`,
  },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'kernel',
  minify: true,
  write: false,
  metafile: true,
  logLevel: 'error',
})
const [output] = Object.values(buildResult.metafile.outputs)
assert.deepEqual(output.imports, [])
for (const input of Object.keys(output.inputs))
  assert.doesNotMatch(input, /^(docs|examples|tests|artifacts)\//)
const runtime = buildResult.outputFiles[0].contents
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-spatial-')))
try {
  const inputs = ['declaration.json', 'cpu.js']
  writeFileSync(join(dir, inputs[0]), approved)
  writeFileSync(join(dir, inputs[1]), runtime)
  assert.deepEqual(readdirSync(dir).sort(), [...inputs].sort())
  // The child can read these exact files only. Network is disabled independently of JS.
  // Fail closed if nested/unsupported Seatbelt prevents the OS from enforcing that policy.
  const profile = '(version 1)(allow default)(deny network*)(deny file-write*)'
  function isolate(source, params = []) {
    const child = spawnSync(
      '/usr/bin/sandbox-exec',
      [
        '-p',
        profile,
        process.execPath,
        '--permission',
        ...inputs.map((name) => '--allow-fs-read=' + join(dir, name)),
        '--input-type=module',
        '-e',
        source,
        ...params,
      ],
      {
        cwd: dir,
        env: {},
        maxBuffer: 8 * 1024 * 1024,
        timeout: 60000,
      },
    )
    if (child.error) throw child.error
    assert.equal(child.status, 0, String(child.stderr))
    return child
  }
  // A separate process proves the policy is active. It never receives a reference path.
  isolate(`
    import assert from 'node:assert/strict'
    import {createServer} from 'node:net'
    import {readFileSync} from 'node:fs'
    assert.throws(()=>readFileSync('../unlisted'),{code:'ERR_ACCESS_DENIED'})
    assert.equal(process.permission.has('fs.write'),false)
    const server=createServer()
    await new Promise((ok,fail)=>{
      server.on('error',e=>e.code==='EPERM'||e.code==='EACCES'?ok():fail(e))
      server.listen(0,'127.0.0.1',()=>{server.close();fail(Error('network available'))})
    })
  `)
  const outcome = isolate(
    `
    import {readFileSync} from 'node:fs'
    import {runInThisContext} from 'node:vm'
    const reads=[]
    function read(file){
      reads.push(file)
      return readFileSync(file,'utf8')
    }
    const input=JSON.parse(read('declaration.json'))
    const render=runInThisContext(read('cpu.js')+';kernel.replay')
    const planes=render(input,process.argv[1])
    console.error(JSON.stringify({reads,lengths:planes.map(p=>p.byteLength)}))
    for(const p of planes)process.stdout.write(Buffer.from(p.buffer,p.byteOffset,p.byteLength))
  `,
    [bundle.digest],
  )
  const report = JSON.parse(String(outcome.stderr))
  assert.deepEqual(report.reads, inputs)
  assert.deepEqual(
    report.lengths,
    expected.planes.map((p) => p.byteLength),
  )
  let offset = 0
  for (const plane of expected.planes) {
    const next = offset + plane.byteLength
    assert.ok(
      outcome.stdout
        .subarray(offset, next)
        .equals(Buffer.from(plane.buffer, plane.byteOffset, plane.byteLength)),
    )
    offset = next
  }
  assert.equal(outcome.stdout.length, offset)
  const { definitions, ...root } = bundle.graph
  console.log(
    JSON.stringify({
      test: 'A11',
      status: 'pass',
      engine: process.version,
      platform: process.platform,
      policy: 'seatbelt-no-network + node-permission',
      negativeControls: ['path', 'per-position', 'unlisted-file', 'listen'],
      bundle: bundle.digest,
      required: bundle.host,
      definitions: definitions.map((d) => d.use),
      ...report,
      bytes: {
        root: bytes(root).length,
        graph: bytes(bundle.graph).length,
        closureAndSettings: approved.length,
        runtime: runtime.length,
        source: sourceBytes,
      },
      comparedBytes: offset,
      expectedMismatch: 0,
      actualMismatch: 0,
    }),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}

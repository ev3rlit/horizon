// Reuse the A11 network and file policy for one frozen 04 declaration per process.
// The unprivileged kernel receives neither the study receipts nor the authoring adapter.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'

import { readFileSync, mkdirSync, existsSync } from 'node:fs'
const root = 'docs/features/spatial-analysis/evidence-04'
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const hash = (b) => createHash('sha256').update(b).digest('hex')
const cases = read('summary.json')
assert.equal(hash(readFileSync(join(root, 'ledger.jsonl'))), cases.ledgerSHA)
assert.equal(cases.runs, 18)
const scratch = 'artifacts/spatial-dev04/replay'
mkdirSync(scratch, { recursive: true })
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

const passes = []
for (const { run, arm, decision, choice } of cases.summary) {
  assert.match(run, /^d[01][0-9]$/)
  const receipt = read('results/' + run + '/' + choice + '.json')
  const doc = read('ir/' + run + '.json')
  const approved = Buffer.from(JSON.stringify(doc))
  const { bundle } = doc
  assert.equal(hash(approved), receipt.evaluation.document)
  assert.equal(bundle.digest, receipt.evaluation.digest)
  assert.deepEqual(bundle.graph.source.bindings, [])
  assert.deepEqual(bundle.graph.definitions, [])
  for (const { use } of bundle.host)
    assert.ok(
      [
        'room@1',
        'finish@1',
        'transform@1',
        'noise@1',
        'smooth@1',
        'pigment@1',
        'brickPattern@1',
        'combine@1',
        'surface@1',
      ].includes(use),
    )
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

    assert.deepEqual(report.lengths, [262144, 262144, 262144, 262144])
    assert.equal(outcome.stdout.length, receipt.evaluation.bytes)
    const sha256 = hash(outcome.stdout)
    assert.equal(sha256, receipt.evaluation.sha256)
    writeFileSync(join(scratch, run + '.f32'), outcome.stdout)
    passes.push({
      run,
      arm,
      decision,
      choice,
      digest: bundle.digest,
      documentBytes: approved.length,
      sourceBytes: receipt.sourceBytes,
      sha256,
      planeBytes: outcome.stdout.length,
      ...report,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const result = {
  status: 'pass',
  version: 1,
  node: process.version,
  policy: 'macOS Seatbelt deny network and writes + Node read allowlist, empty environment',
  negativeControls: ['read outside list', 'write permission', 'bind 127.0.0.1'],
  runtimeBytes: runtime.length,
  runtimeSHA256: hash(runtime),
  passes,
}
const saved = join(root, 'replay.json')
if (process.argv.includes('--record') && !existsSync(saved))
  writeFileSync(saved, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
assert.deepEqual(read('replay.json').passes, passes)
console.log({
  replayed: passes.length,
  sha256Matches: passes.length,
  planes: passes.length * 4,
  checkedBytes: passes.reduce((total, r) => total + r.planeBytes, 0),
  runtimeBytes: runtime.length,
})

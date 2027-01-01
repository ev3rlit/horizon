// Offline verification of the terminal graphs only. The child receives a self-contained CPU
// kernel and one declaration. Reference files, other runs and the catalogue cannot be read.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { read, root, sha, ledger, scratch } from './plan.mjs'
import { save } from './audit.mjs'
import { hash } from '../dev04/surface.mjs'
import { discover } from '../../../scripts/composable-learning/material.mjs'
const cases = read(join(root, 'summary.json'))
assert.equal(cases.ledgerSHA, sha(ledger))
assert.equal(cases.summary.length, 6)
const built = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
    import {restoreMaterialGraph} from './packages/rendering/src/features/material/bundle.ts'
    import {bakeMaterial} from './packages/rendering/src/features/material/bake.ts'
    import {materialPrimitives as primitives} from './packages/rendering/src/features/material/primitives.ts'
    export function run({bundle,render},digest){
      const functions=Object.fromEntries(bundle.host.filter(e=>Object.hasOwn(primitives,e.use)).map(e=>[e.use,primitives[e.use]]))
      const host={functions,environment:{'room@1':'1','finish@1':'1'}}
      const {plan,valid}=restoreMaterialGraph(bundle,host,digest).read()
      if(!valid||!plan||plan.steps.some(n=>n.reads.length||n.op==='imageMask'))throw Error('External read')
      return bakeMaterial(plan.surface,render).planes
    }`,
  },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'cpu',
  minify: true,
  write: false,
  metafile: true,
  logLevel: 'error',
})
const [out] = Object.values(built.metafile.outputs)
assert.deepEqual(out.imports, [])
for (const name of Object.keys(out.inputs))
  assert.doesNotMatch(name, /^(docs|scripts|tests|examples|artifacts)\//)
const runtime = built.outputFiles[0].contents
const policy = '(version 1)(allow default)(deny network*)(deny file-write*)'
const script = `
  import assert from 'node:assert/strict'
  import {readFileSync} from 'node:fs'
  import {runInThisContext} from 'node:vm'
  import {createServer} from 'node:net'
  assert.equal(process.permission.has('fs.write'),false)
  assert.throws(()=>readFileSync('../outside'),{code:'ERR_ACCESS_DENIED'})
  const server=createServer()
  await new Promise((ok,fail)=>{
    server.on('error',e=>['EPERM','EACCES'].includes(e.code)?ok():fail(e))
    server.listen(0,'127.0.0.1',()=>{server.close();fail(Error('network available'))})
  })
  const doc=JSON.parse(readFileSync('declaration.json','utf8'))
  const render=runInThisContext(readFileSync('cpu.js','utf8')+';cpu.run')
  const planes=render(doc,process.argv[1])
  assert.deepEqual(planes.map(x=>x.byteLength),[262144,262144,262144,262144])
  for(const p of planes)process.stdout.write(Buffer.from(p.buffer,p.byteOffset,p.byteLength))
`
const passes = []
const folder = join(scratch, 'replay')
mkdirSync(folder, { recursive: true })
const allow = new Set(['room@1', 'finish@1', 'surface@1', ...Object.keys(discover())])
for (const { run, choice, decision } of cases.summary) {
  assert.match(run, /^s0[1-6]$/)
  const data = read(join(root, 'ir', run + '.json')),
    doc = Buffer.from(JSON.stringify(data))
  const receipt = read(join(root, 'results', run, choice + '.json')).evaluation
  assert.equal(hash(doc), receipt.document)
  assert.equal(data.bundle.digest, receipt.digest)
  assert.deepEqual(data.bundle.graph.definitions, [])
  assert.deepEqual(data.bundle.graph.source.bindings, [])
  assert.ok(data.bundle.host.every((n) => allow.has(n.use)))
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-structure-')))
  try {
    const inputs = ['cpu.js', 'declaration.json']
    writeFileSync(join(dir, inputs[0]), runtime)
    writeFileSync(join(dir, inputs[1]), doc)
    const r = spawnSync(
      '/usr/bin/sandbox-exec',
      [
        '-p',
        policy,
        process.execPath,
        '--permission',
        ...inputs.map((k) => '--allow-fs-read=' + join(dir, k)),
        '--input-type=module',
        '-e',
        script,
        receipt.digest,
      ],
      { cwd: dir, env: {}, maxBuffer: 2 * 1024 * 1024, timeout: 60000 },
    )
    if (r.error) throw r.error
    assert.equal(r.status, 0, String(r.stderr))
    assert.equal(hash(r.stdout), receipt.sha256)
    assert.equal(r.stdout.length, receipt.bytes)
    writeFileSync(join(folder, run + '.f32'), r.stdout)
    passes.push({
      run,
      choice,
      decision,
      inputs,
      digest: receipt.digest,
      bytes: r.stdout.length,
      documentBytes: doc.length,
      sha256: hash(r.stdout),
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const e = {
  policy,
  node: process.version,
  kernel: hash(runtime),
  runtimeBytes: runtime.length,
  checks: [
    'unlisted read denied',
    'no write permission',
    'socket blocked',
    '4 x 262144 bytes',
    'exact digest',
  ],
  passes,
}
if (process.argv.includes('--record')) save('replay', e)
else assert.deepEqual(read(join(root, 'replay.json')).passes, passes)
console.log({ replayed: passes.length, bytes: passes.reduce((x, r) => x + r.bytes, 0) })

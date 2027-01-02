// No PH04, source adapter, authoring host or analysis cache is needed to replay the frozen bundles.
import { asset } from './assets.mjs'
import { build } from 'esbuild'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const dir = 'docs/features/spatial-analysis/evidence-reconstruction'
const read = (name) => JSON.parse(readFileSync(dir + '/' + name + '.json'))
const hash = (v) => createHash('sha256').update(v).digest('hex')
const built = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
 import {restoreMaterialGraph} from './packages/rendering/src/features/material/bundle.ts'
 import {bakeMaterial} from './packages/rendering/src/features/material/bake.ts'
 import {materialPrimitives} from './packages/rendering/src/features/material/primitives.ts'
 export function render({bundle,render}){
  const {plan,valid}=restoreMaterialGraph(bundle,{functions:materialPrimitives,environment:{'room@1':'1','finish@1':'1'}},bundle.digest).read()
  if(!valid||!plan||plan.steps.some(s=>s.reads.length||s.op==='imageMask'))throw Error('external dependency')
  return bakeMaterial(plan.surface,render).planes
 }`,
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  globalName: 'cpu',
  metafile: true,
  minify: true,
  logLevel: 'error',
})
const [out] = Object.values(built.metafile.outputs)
assert.deepEqual(out.imports, [])
for (const f of Object.keys(out.inputs))
  assert.doesNotMatch(f, /^(tests|scripts|docs|artifacts|examples)\//)
const code = built.outputFiles[0].text
const runner = `
 import {readFileSync} from 'node:fs'
 import {runInThisContext} from 'node:vm'
 import assert from 'node:assert/strict'
 assert.ok(!process.permission.has('fs.read') && !process.permission.has('fs.write'))
 assert.throws(()=>readFileSync('package.json'),{code:'ERR_ACCESS_DENIED'})
 const {code,doc}=JSON.parse(readFileSync(0,'utf8'))
 const kernel=runInThisContext(code+';cpu',{timeout:30000})
 const planes=kernel.render(JSON.parse(doc))
 for (const p of planes)process.stdout.write(Buffer.from(p.buffer,p.byteOffset,p.byteLength))
`
const replay = []
for (const { id } of read('selection')) {
  const doc = asset('base', id),
    claim = read(id + '-101')
  assert.deepEqual(doc.bundle.graph.source.bindings, [])
  assert.deepEqual(doc.bundle.graph.definitions, [])
  assert.equal(hash(JSON.stringify(doc)), claim.document)
  const planes = execFileSync(process.execPath, ['--permission', '--input-type=module', '-e', runner], {
    env: {},
    input: JSON.stringify({ code, doc: JSON.stringify(doc) }),
    maxBuffer: 2 ** 21,
  })
  assert.equal(planes.length, 1048576)
  assert.equal(hash(planes), claim.new.sha256)
  replay.push({
    id,
    bytes: claim.size,
    digest: doc.bundle.digest,
    document: claim.document,
    planes: hash(planes),
  })
}
const result = { runtimeBytes: Buffer.byteLength(code), runtimeSHA: hash(code), replay }
if (process.argv.includes('--record') && !existsSync(dir + '/replay.json'))
  writeFileSync(dir + '/replay.json', JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
assert.deepEqual(read('replay').replay, replay)
console.log('Source-free replay', replay.length)

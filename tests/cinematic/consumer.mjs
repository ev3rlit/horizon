/** Install only published files outside the checkout. No aliases, workspaces or runtime loader. */
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, cpSync, writeFileSync, readFileSync, rmSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const root = resolve(import.meta.dirname, '../..')
const pkg = join(root, 'packages/cinematic-production')
const sandbox = mkdtempSync(join(tmpdir(), 'everlight-public-'))
const run = (cwd, program, ...args) =>
  execFileSync(program, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
  })
const save = (name, value) => writeFileSync(join(sandbox, name), JSON.stringify(value))
// Compile the published examples against installed declarations at the stage where they apply.
function examples(file, name, expected) {
  const text = readFileSync(join(root, file), 'utf8')
  const blocks = [...text.matchAll(/^```ts\n([\s\S]*?)^```$/gm)]
  assert.equal(blocks.length, expected)
  for (const [i, [, code]] of blocks.entries()) writeFileSync(join(sandbox, name + i + '.ts'), code)
}
const pack = (cwd) =>
  join(
    sandbox,
    run(
      cwd,
      'npm',
      'pack',
      '--offline',
      '--silent',
      '--ignore-scripts',
      '--pack-destination',
      sandbox,
    ).trim(),
  )
try {
  const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const core = join(root, 'artifacts', name + '-' + version + '.tgz')
  const production = pack(pkg)
  let cliArchive
  const cli = process.argv.includes('--cli')
  if (cli) {
    const folder = join(root, 'artifacts/cli')
    const built = JSON.parse(readFileSync(join(folder, 'build.json'), 'utf8'))
    cliArchive = join(folder, built.tarball)
  }
  save('package.json', { name: 'local-consumer', version: '1.0.0', type: 'module', private: true })
  const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
  const install = (...archives) =>
    run(
      sandbox,
      'npm',
      'install',
      '--offline',
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      ...archives,
    )
  install(core)
  assert(!lstatSync(join(sandbox, 'node_modules', name)).isSymbolicLink())
  assert.equal(
    lstatSync(join(sandbox, 'node_modules', manifest.name), { throwIfNoEntry: false }),
    undefined,
  )
  save('tsconfig.json', {
    compilerOptions: { target: 'ES2023', strict: true, module: 'NodeNext', skipLibCheck: true },
  })
  cpSync(
    join(root, 'docs/features/cinematic-engine/fixtures/02/scene.json'),
    join(sandbox, 'scene.json'),
  )
  const imports = Object.keys(manifest.exports)
    .map((k, i) => 'import * as m' + i + " from '" + manifest.name + k.slice(1) + "'\n")
    .join('')
  const checks = Object.keys(manifest.exports)
    .map((_, i) => 'Object.keys(m' + i + ').length')
    .join(',')
  writeFileSync(
    join(sandbox, 'index.ts'),
    String.raw`
import {read,compile,derive,type Result} from 'everlight-engine/cinematic'
import {enter} from 'everlight-engine/cinematic/director'
import {lookup} from 'everlight-engine/cinematic/host'
import {digest} from 'everlight-engine/cinematic/data'
if (![enter, lookup, digest].every(fn => typeof fn === 'function')) throw Error('engine entry')
import {defineRig as rig,library,evaluate, perspective} from 'everlight-engine/camera'
import {clip,place,lane,sequence,compile as prepareTracks,sample} from 'everlight-engine/sequence'
import {authorize} from 'everlight-engine/observation'
import {presentation} from 'everlight-engine/cinematic/render'
import input from './scene.json' with { type:'json' }
function get<T>(r:Result<T>):T {if(!r.ok)throw Error(r.error.code); return r.value}
const scene=get(read(input)).scene
const presets=library(...scene.rigs.map(({call})=>rig(call,{mode:'follow',offset:[0,0,6],damping:0,verticalRad:1})))
const alternate=rig('alternate',{mode:'follow',offset:[-.28,.12,6],damping:0,verticalRad:.9})
const next=get(compile(get(derive(scene,'return',alternate)),presets))
if(get(next.inspect(2592)).definition.body.offset[0]!==-.28||get(next.inspect(0)).definition.body.offset[0]!==0)throw Error('rig override')
const moving=get(evaluate({mode:'rail',lens:perspective(1),rail:[[0,0,8],[4,0,8]],pathSpace:'target',pathEase:'smoothstep'},
 {target:[2,1,0],generation:3},{seq:1,dt:0,progress:.25,aspect:2})).display
if(moving.position[0]!==2.625)throw Error('independent camera')
const lighting=lane({id:'light',type:'scalar',port:'light',unit:'intensity',gap:0,mix:'exclusive',
 placements:[place('lamp',clip({id:'rise',length:48,keys:[{at:0,value:0},{at:48,value:1}]}),0)]})
const words=lane({id:'caption',type:'caption',port:'subtitle',unit:'text',gap:'',mix:'exclusive',
 placements:[place('text',clip({id:'line',length:48,keys:[{at:0,value:'start'},{at:24,value:'next'}]}),0)]})
const channels=get(sample(get(prepareTracks(sequence({id:'cut',length:48,lanes:[lighting,words]}))),24))
if(channels.light!==.5||channels.subtitle!=='next')throw Error('independent sequence')
const grant=authorize({id:'p',scope:'testWorld',generation:3,fields:Object.keys(scene.roles),span:[0,7801]})
const view=get(presentation(next,{scope:{id:'edit',generation:1},view:'edit',use:'preview',source:'take7',
 contracts:scene.roles,grant,producerRate:[60,1]},{
 historyStep(){return {cut:true,delta:0,storage:'reset'}},
 async submit({candidate,history}){return {ok:true,value:{...history,view:'edit',submission:1,sequence:candidate.trace.seq,deviceGeneration:1}}}
}))
const shot=get(await view.present({intent:'seek',seq:1,frame:2592,aspect:2,observation:{
 scope:'testWorld',generation:3,revision:7,source:'take',at:6480,committedThrough:6480,
 values:{actor:{shoulder:[0,1,0]},stage:{boxes:[]},panel:{},cart:{}}
}}))
if(shot.trace.rig!=='return'||shot.pose.position[0]!==-.28)throw Error('derived pose')
view.dispose()
grant.revoke()
console.log(JSON.stringify({camera:moving.position,channels,accepted:shot.trace.frame}))
`,
  )
  const check = () => {
    run(sandbox, join(root, 'node_modules/.bin/tsc'), '-p', '.', '--resolveJsonModule')
    console.log(run(sandbox, process.execPath, 'index.js'))
  }
  examples('packages/engine/src/cinematic/README.md', 'engine', 2)
  check()
  console.log('Engine only: 8 entry points passed without production or CLI')
  const browser = await build({
    absWorkingDir: sandbox,
    entryPoints: ['index.js'],
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'esm',
    metafile: true,
  })
  assert(
    !Object.keys(browser.metafile.inputs).some((path) =>
      /cinematic-production|node_modules\/three\//.test(path),
    ),
  )
  if (cliArchive) {
    install(cliArchive)
    const program = join(sandbox, 'node_modules/.bin/everlight')
    assert.throws(
      () => run(sandbox, program, 'cinematic', 'inspect', '--input', 'missing'),
      (error) => {
        const report = JSON.parse(error.stdout)
        return (
          error.status === 1 &&
          report.error.code === 'cine.missing' &&
          report.error.context.package === manifest.name
        )
      },
    )
    console.log('CLI without production identified the missing optional peer')
  }
  install(production)
  examples('packages/cinematic-production/README.md', 'production', 1)
  assert(!lstatSync(join(sandbox, 'node_modules', manifest.name)).isSymbolicLink())
  writeFileSync(
    join(sandbox, 'index.ts'),
    imports +
      'if(![' +
      checks +
      '].every(Boolean))throw Error("Missing exports")\n' +
      String.raw`
import {edit,exchange} from '@everlight/cinematic-production'
import type {Result} from 'everlight-engine/result'
function get<T>(r:Result<T>):T {if(!r.ok)throw Error(r.error.code); return r.value}
const custom=edit.define('early',1,(key:string)=>edit.group(edit.roll(key,-2), edit.slip(key,2)))
if(custom('A').op!=='group')throw Error('edit')
const cue={id:'line',startUs:1000,endUs:2000,text:'Hi'}
const restored=get(exchange.readVtt(get(exchange.writeVtt([cue]))))
if(restored[0].startUs!==1000)throw Error('WebVTT')
const cameras=get(exchange.readGltf({asset:{version:'2.0'},nodes:[{camera:0}],cameras:[{type:'perspective',perspective:{znear:.1,zfar:50,yfov:1,aspectRatio:2}}]}))
if(get(exchange.readGltf(get(exchange.writeGltf(cameras)))).length!==1)throw Error('glTF')
console.log(JSON.stringify({edit:custom.id,cues:restored.length,cameras:cameras.length}))
`,
  )
  check()
  if (cli) {
    const script = `import {createEdits,edit} from '@everlight/cinematic-production'
   import {writeFileSync} from 'node:fs'
   const result=createEdits({id:'cuts',revision:7,media:[{id:'take7',revision:7,role:'actor',space:'stage',contact:'same',handles:[0,96],dependencies:['actor']}],placements:[{id:'first',track:'actors',parent:[0,48],source:[0,48],bindings:{actor:'take7'}}]})
   if(!result.ok)throw Error(JSON.stringify(result.error))
   const split=edit.define('splitAt',1,(target)=>edit.split(target,24,'next'))
   writeFileSync('edits.json',JSON.stringify(result.value))
   writeFileSync('patch.json',JSON.stringify({id:'split',base:result.value.stamp,change:split('first')}))`
    writeFileSync(join(sandbox, 'edit.mjs'), script)
    run(sandbox, process.execPath, 'edit.mjs')
    const cmd = (...args) =>
      JSON.parse(run(sandbox, join(sandbox, 'node_modules/.bin/everlight'), 'cinematic', ...args))
    assert(
      cmd('edit', '--input', 'edits.json', '--patch', 'patch.json', '--apply', '--out', 'next.json').ok,
    )
    const value = cmd('inspect', '--input', 'next.json', '--frame', '25').value
    assert.equal(value.placements[0].id, 'next')
    assert.equal(value.placements[0].frame, 25)
    console.log('Installed CLI applied the public split command and read the resulting frame 25')
  }
  console.log(
    'Installed and executed all ' +
      Object.keys(manifest.exports).length +
      ' production exports. Node ' +
      process.version,
  )
} finally {
  rmSync(sandbox, { recursive: true, force: true })
}

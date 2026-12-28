// Run after build:ui and scripts/core-package.mjs. No workspace paths are provided to the consumer.
import { buildSync } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const temp = mkdtempSync(join(tmpdir(), 'everlight-ui-'))
const out = resolve('artifacts/semantic-spatial-interface/v3/consumer')
mkdirSync(out, { recursive: true })
const npm = (cwd, args) =>
  execFileSync('npm', [...args, '--ignore-scripts', '--offline', '--silent'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: join(temp, 'cache') },
  }).trim()
function pack(path) {
  return join(temp, npm(temp, ['pack', resolve(path)]))
}
const receipts = []
try {
  const root = JSON.parse(readFileSync('package.json', 'utf8'))
  const engine = resolve('artifacts', root.name + '-' + root.version + '.tgz')
  const deps = [
    engine,
    ...[
      '@noble/hashes',
      'zod',
      'yaml',
      'jsonc-parser',
      'temporal-spec',
      'temporal-utils',
      'temporal-polyfill',
    ].map((n) => pack('node_modules/' + n)),
    pack('packages/game-ui'),
  ]
  const foundation = pack('packages/foundation')
  const project = join(temp, 'independent')
  mkdirSync(project)
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      type: 'module',
      name: 'relay-kit',
      version: '1.0.0',
      exports: './relay.js',
      files: ['relay.js', 'relay.d.ts'],
    }),
  )
  const relay = resolve('examples/interface-v3/relay.ts')
  copyFileSync(relay, join(project, 'relay.ts'))
  function install(path, files) {
    npm(path, ['install', '--no-audit', '--no-fund', '--legacy-peer-deps', ...files])
  }
  function compile(path, ...files) {
    execFileSync(
      process.execPath,
      [
        resolve('node_modules/typescript/bin/tsc'),
        '--strict',
        '--declaration',
        '--target',
        'es2023',
        '--module',
        'nodenext',
        '--skipLibCheck',
        '--jsx',
        'react-jsx',
        '--jsxImportSource',
        'everlight-engine/ui',
        ...files,
      ],
      { cwd: path, stdio: 'inherit' },
    )
  }
  install(project, deps)
  compile(project, 'relay.ts')
  const relayKit = pack(project)
  let publication
  for (const mode of ['default', 'relay', 'mixed', 'restored']) {
    const path = join(temp, mode)
    mkdirSync(path)
    writeFileSync(join(path, 'package.json'), '{"type":"module","private":true}')
    install(path, [
      ...deps,
      ...(mode === 'relay' ? [] : [foundation]),
      ...(mode === 'default' ? [] : [relayKit]),
    ])
    const parent = mode === 'default' ? 'tools' : mode === 'relay' ? 'relay' : '{...tools,...relay}'
    const id = mode === 'default' ? 'valueInspector' : mode === 'relay' ? 'replay' : 'derived'
    const input =
      mode === 'default'
        ? "{label:'n',confirmed:40}"
        : mode === 'relay'
          ? "{record:'a',revision:1,start:0,end:2}"
          : "{title:'A',amount:{current:75,max:100}}"
    copyFileSync(resolve('examples/interface-v3/purchase.tsx'), join(path, 'purchase.tsx'))
    const header = [
      "import {testPurchase} from './purchase.js'",
      'export const comparison=testPurchase()',
      "import {ui,type Definition} from 'everlight-engine/ui'",
      "import {restore} from 'everlight-engine/ui/authoring'",
      "import {layoutFrame} from '@everlight/game-ui/portable'",
      ...(mode === 'relay' ? [] : ["import {tools} from '@everlight/foundation/tools'"]),
      ...(mode === 'default' ? [] : ["import {relay} from 'relay-kit'"]),
      'const catalog=' + parent,
      "const ref=ui.ref('everlight','meter',1)",
      'const doc=' +
        (mode === 'default'
          ? "tools.everlight.find(d=>d.id==='valueInspector')!"
          : mode === 'relay'
            ? "relay.relay.find(d=>d.id==='replay')!"
            : "ui.derive(ref,{id:'derived',kind:'widget',version:1},ui.replace(['body','fill'],ui.ref('relay','ticks',1)))"),
      "const instance=<ui.Use key='status' refId={ui.ref('consumer',doc.id,1)} inputs={{}}/>",
      "if (instance.key!=='status') throw Error('jsx')",
      "const lock={catalog:{...catalog,consumer:[doc]},releases:{consumer:'1',relay:'1',everlight:'1'}}",
      "const bundle=ui.pack([ui.ref('consumer',doc.id,1)],lock)",
      'if(!bundle.ok)throw Error(bundle.error.code)',
      'export const saved=JSON.stringify(bundle.value)',
      'const loaded=restore(' +
        (mode === 'restored'
          ? 'JSON.parse(' + JSON.stringify(readFileSync(join(temp, 'saved.json'), 'utf8')) + ')'
          : 'JSON.parse(saved)') +
        ',lock)',
      'if(!loaded.ok)throw Error(loaded.error.code)',
      'const source:Definition=loaded.value.catalog.consumer[0]',
      'const plan=ui.compile(source,loaded.value.catalog)',
      'if(!plan.ok)throw Error(plan.error.code)',
      'const p=plan.value.prepare({inputs:' + input + '})',
      'if(!p.ok)throw Error(p.error.code)',
      'const s=p.value.commit();if(!s.ok)throw Error(s.error.code)',
      'const frame=layoutFrame(s.value.read(),400,200);s.value.dispose()',
      "export const result={id:doc.id,actions:frame.items.filter(x=>x.action).length,segments:frame.items.filter(x=>x.key.endsWith('/mark')).length}",
      ...(mode === 'restored'
        ? [
            "import {publish} from './publish.js'",
            'export const next=publish({...catalog,consumer:loaded.value.catalog.consumer},source)',
          ]
        : ['export const next=null']),
    ].join('\n')
    if (mode === 'restored')
      copyFileSync(resolve('examples/interface-v3/publish.ts'), join(path, 'publish.ts'))
    writeFileSync(join(path, 'main.tsx'), header)
    compile(path, 'main.tsx')
    const script =
      "import {saved,result,next,comparison} from './main.js';for (const pkg of " +
      JSON.stringify([
        'react',
        '@everlight/editor',
        ...(mode === 'relay' ? ['@everlight/foundation'] : []),
      ]) +
      "){try{import.meta.resolve(pkg);throw Error('unexpected module '+pkg)}catch(e){if(e.code!=='ERR_MODULE_NOT_FOUND')throw e}}; console.log(JSON.stringify({result,saved,next,comparison}))"
    const { result, saved, next, comparison } = JSON.parse(
      execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: path,
        encoding: 'utf8',
      }),
    )
    assert.deepEqual(comparison, [
      { count: 2, price: 4 },
      { count: 2, price: 4 },
    ])
    if (next) publication = next
    assert.equal(result.id, id)
    if (mode === 'mixed') writeFileSync(join(temp, 'saved.json'), saved)
    if (['mixed', 'restored'].includes(mode)) assert.equal(result.segments, 10)
    else assert.ok(result.actions > 0)
    const build = buildSync({
      entryPoints: [join(path, 'main.js')],
      platform: 'browser',
      format: 'esm',
      bundle: true,
      write: false,
      metafile: true,
      absWorkingDir: path,
    })
    const imports = Object.keys(build.metafile.inputs)
    assert.ok(
      imports.every(
        (k) =>
          !k.includes('packages/editor') &&
          !k.includes('node_modules/react') &&
          !k.includes('@everlight/editor') &&
          !k.includes('packages/engine/src'),
      ),
    )
    receipts.push({
      mode,
      result,
      comparison,
      modules: imports.length,
      bytes: build.outputFiles[0].contents.length,
    })
    console.log(mode, result)
  }
  assert.ok(publication)
  const publisher = join(temp, 'publisher')
  mkdirSync(publisher)
  writeFileSync(
    join(publisher, 'package.json'),
    JSON.stringify({
      name: 'garage-ui',
      version: '1.0.0',
      type: 'module',
      exports: './garage.json',
      files: ['garage.json'],
    }),
  )
  writeFileSync(join(publisher, 'garage.json'), JSON.stringify(publication))
  const archive = pack(publisher)
  copyFileSync(archive, join(out, 'garage-ui-1.0.0.tgz'))
  const receiver = join(temp, 'receiver')
  mkdirSync(receiver)
  writeFileSync(join(receiver, 'package.json'), '{"type":"module","private":true}')
  install(receiver, [...deps, archive])
  copyFileSync(resolve('examples/interface-v3/publish.ts'), join(receiver, 'publish.ts'))
  compile(receiver, 'publish.ts')
  // The separately approved lock must not come from the installed package.
  writeFileSync(join(receiver, 'approved.json'), JSON.stringify(publication.catalog))
  const output = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        [
          "import approved from './approved.json' with {type:'json'}",
          "import bundle from 'garage-ui' with {type:'json'}",
          "import {receive} from './publish.js'",
          "import {restore} from 'everlight-engine/ui/authoring'",
          "const opened=restore(bundle,{catalog:approved,releases:{consumer:'1',relay:'1',everlight:'1',garage:'1.0.0'}})",
          'if(!opened.ok)throw Error(opened.error.code)',
          'console.log(JSON.stringify(receive(opened.value.catalog)))',
        ].join(';'),
      ],
      { cwd: receiver, encoding: 'utf8' },
    ),
  )
  assert.deepEqual(output, {
    before: [75, 75, 40],
    after: [75, 75, 60],
    requests: 0,
    events: 1,
    control: 'slider',
  })
  receipts.push({ mode: 'republished', result: output })
  console.log('republished', output)
  writeFileSync(join(out, 'report.json'), JSON.stringify(receipts, null, 2))
} finally {
  rmSync(temp, { recursive: true, force: true })
}

// Exercise the actual npm payload from outside the repository. Missing
// entry points or accidental imports of source files must fail here.
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const cwd = await mkdtemp(join(tmpdir(), 'everlight-compose-'))
const modules = join(cwd, 'node_modules')
const target = join(modules, '@everlight/compose')
try {
  const [pack] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', cwd], {
      encoding: 'utf8',
    }),
  )
  assert.ok(pack.files.every(({ path }) => /^(dist\/|package\.json$|README\.md$|LICENSE)/.test(path)))
  const payload = pack.files
    .map((file) => file.path)
    .filter((path) => path.startsWith('dist/'))
    .sort()
  assert.deepEqual(
    payload,
    ['gameplay', 'index', 'module', 'path', 'session'].flatMap((name) => [
      'dist/' + name + '.d.ts',
      'dist/' + name + '.js',
    ]),
  )
  await mkdir(target, { recursive: true })
  execFileSync('tar', ['-xf', join(cwd, pack.filename), '-C', target, '--strip-components=1'])
  const manifest = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'))
  assert.deepEqual(Object.keys(manifest.exports), ['.'])
  await cp('node_modules/everlight-engine', join(modules, 'everlight-engine'), {
    recursive: true,
    dereference: true,
  })
  for (const name of ['zod', 'jsonc-parser', 'yaml'])
    await symlink(resolve('../../node_modules', name), join(modules, name), 'dir')
  await writeFile(
    join(cwd, 'usage.mts'),
    `
 import {compose, query, lower, path, type Module, series, attributes, refs, bindings, sender} from '@everlight/compose'
 import {z} from 'zod'
 const methods=bindings({state:{},events:[],read(){},step(){},command:()=>true},{
   start:sender('start'), pay:sender<number>('pay')
 })
 methods.start()
 methods.pay(7)
 // @ts-expect-error amount required
 methods.pay()
 const wallet=attributes('Wallet',{Money:0})
 wallet.write(1,{Money:2})
 // @ts-expect-error missing attribute
 wallet.at(1).Monney
 const lot=refs(z.object({weight:z.number()}),'lot')
 // @ts-expect-error missing record field
 lot.mass
 const kit:Module=compose(query('answer',42))
 const delivery=series(2,3,10,{amount:7})[1]
 const total:number=delivery.at+delivery.amount
 if(total!==20 || lower(kit).views.answer!==42 || path([[0,0],[1,0]]).length!==1) throw Error('Invalid payload')
 `,
  )
  execFileSync(
    process.execPath,
    [
      resolve('../../node_modules/typescript/bin/tsc'),
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'ES2023',
      'usage.mts',
    ],
    { cwd, stdio: 'inherit' },
  )
  execFileSync(process.execPath, ['usage.mjs'], { cwd, stdio: 'inherit' })
  // Repeat the actual scenarios using only the published entry points.
  await cp('tests', join(cwd, 'tests'), { recursive: true })
  execFileSync(
    process.execPath,
    [
      '--test',
      'tests/compose.test.mjs',
      'tests/schedule.test.mjs',
      'tests/credit.test.mjs',
      'tests/gameplay.test.mjs',
    ],
    {
      cwd,
      stdio: 'inherit',
    },
  )
} finally {
  await rm(cwd, { recursive: true, force: true })
}

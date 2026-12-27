/** Verify both package surfaces without enumerating unrelated scenes. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit, type Surface } from '../../packages/capability/src/surface.js'
import { resolve } from 'node:path'
import { API } from '../../packages/capability/src/typescript.js'
import { discoverPackages } from '../../packages/capability/src/workspace.js'
import { extractPackage } from '../../packages/capability/src/extract.js'

const root = resolve(import.meta.dirname, '../..')
const api = new API({ cwd: root })
const inventory: Surface = JSON.parse(
  readFileSync(resolve(root, 'docs/features/declaration-api/public-api.json'), 'utf8'),
)
const targets = {
  'everlight-engine': [
    '/camera#evaluate',
    '/camera#defineRig',
    '/camera#fromWorldPose',
    '/observation#pin',
    '/sequence#crossings',
    '/cinematic#compile',
    '/cinematic/director#enter',
    '/cinematic/host#lookup',
    '/cinematic/render#presentation',
    '/cinematic/data#digest',
  ],
  '@everlight/editor': ['/cinematic#CinematicEditor'],
  '@everlight/rendering': [
    '/integration#cinematicOutput',
    '/host#orthographicMatrix',
    '/host#pixelHeight',
  ],
  '@everlight/cinematic-production': ['#render', '#canUndo', '/node#resume'],
}
try {
  const packages = discoverPackages(api, root)
  for (const [name, names] of Object.entries(targets)) {
    const pkg = packages.find((p) => p.name === name)
    assert(pkg, name)
    const entries = new Set(names.map((s) => name + s.split('#')[0]))
    const selected = pkg.entries.filter((e) => entries.has(e.path))
    assert.equal(selected.length, entries.size)
    assert(selected.every((e) => e.source))
    const snapshot = api.updateSnapshot({ openProjects: [pkg.config] })
    try {
      const project = snapshot.getProject(pkg.config)
      assert(project)
      const part = extractPackage(root, { ...pkg, entries: selected }, project.program, project.checker)
      assert.deepEqual(
        part.diagnostics.filter((d) => d.severity === 'error'),
        [],
      )
      for (const m of part.modules) {
        assert(inventory[m.path], m.path)
        assert.deepEqual(
          audit({ [m.path]: inventory[m.path] }, { [m.path]: { type: m.types, value: m.values } }),
          [],
        )
      }
      const functions = part.functions.flatMap((x) => [x.id, ...x.aliases])
      for (const suffix of names) assert(functions.includes(name + suffix), name + suffix)
      console.log(
        JSON.stringify({
          package: name,
          modules: part.modules.length,
          functions: part.functions.length,
          types: part.types.length,
          diagnostics: part.diagnostics.slice(0, 5),
        }),
      )
    } finally {
      snapshot.dispose()
    }
  }
} finally {
  api.close()
}

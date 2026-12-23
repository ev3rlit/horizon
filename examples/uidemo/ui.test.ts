import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { parseSync } from 'rolldown/utils'
import { createHost } from './ui/app/host'
import { create, go, assignLead } from './model'
import { composeDesign, coast } from './ui/entities/design'
import { DeparturesBoard } from './ui/entities/signage'
import { resolveDesign, customization } from './ui/app/project'

test('preview sessions never read or write the game save, including reset and load', () => {
  const browser = {
    get localStorage() {
      throw Error('storage accessed')
    },
  } as unknown as Window
  const a = createHost(browser, create(undefined, 2)),
    b = createHost(browser, create(undefined, 2))
  a.act(() => go(a.s, 7, { hero: 1 }))
  a.act(() => assignLead(a.s))
  assert.equal(a.s.g.profile.lead, 1)
  assert.equal(a.s.error, '')
  assert.equal(b.s.g.profile.lead, 0)
  a.load()
  assert.equal(a.s.h.windows.length, 0)
  a.fresh()
  assert.equal(a.s.g.profile.lead, 0)
  assert.equal(a.saved, false)
})

test('demo UI imports flow downwards and pages never import other pages', async () => {
  const layers = ['shared', 'entities', 'features', 'widgets', 'pages', 'app', 'canvas']
  const dir = new URL('./ui/', import.meta.url)
  for (const path of await readdir(dir, { recursive: true })) {
    if (!/\.tsx?$/.test(path)) continue
    const layer = path.split('/')[0]
    const { module, errors } = parseSync(path, await readFile(new URL(path, dir), 'utf8'))
    assert.deepEqual(errors, [])
    const links = [...module.staticImports, ...module.staticExports.flatMap((x) => x.entries)]
    for (const { moduleRequest } of links) {
      const ref = moduleRequest?.value
      if (!ref?.startsWith('.')) continue
      const target = posix.normalize(posix.join(posix.dirname(path), ref)).split('/')[0]
      const valid =
        target === '..'
          ? layer !== 'shared'
          : layers.includes(target) &&
            layers.indexOf(target) <= layers.indexOf(layer) &&
            !(target === 'pages' && layer === 'pages')
      assert.ok(valid, path + ' → ' + ref)
    }
  }
})

test('a project can add arbitrary CSS variables and mix isolated component overrides', () => {
  const project = composeDesign(
    coast,
    { tokens: { '--stamp-foil': 'gold', '--signal': '#ffcc88' } },
    { components: { Departure: DeparturesBoard } },
  )
  const variant = resolveDesign({ strip: true, radius: 10 }, project)
  assert.equal(variant.tokens['--stamp-foil'], 'gold')
  assert.equal(variant.tokens['--corner'], '10px')
  assert.equal(variant.tokens['--signal'], '#ffcc88')
  assert.equal(variant.components.Departure, DeparturesBoard)
  assert.notEqual(variant.components.Stats, project.components.Stats)
  assert.equal(variant.components.Button, coast.components.Button)
  assert.equal(coast.tokens['--signal'], '#ffe337')
  assert.equal(coast.tokens['--stamp-foil'], undefined)
  assert.ok(!customization.safeParse({ signal: 'url(https://invalid)' }).success)
})

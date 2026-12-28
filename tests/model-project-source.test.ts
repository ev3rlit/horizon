import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  readModelProject,
  readModelProjectSync,
  packModelProject,
  setProjectValues,
  projectDigest,
  readProjectImports,
  type ProjectFile,
} from '../packages/engine/src/authoring.js'
import { languageTools } from '../packages/engine/src/language/index.js'
import { standardSchemas } from '../packages/engine/src/schemas/index.js'
import { conversion } from '../packages/engine/src/units/catalog.js'
import { problem, value } from './support/operation.js'

const text = (file: string) =>
  readFileSync(
    new URL('../docs/features/procedural-modeling/verification/v5/' + file, import.meta.url),
    'utf8',
  )
const entry = 'project.yaml'
const files = [entry, 'layout.yaml'].map((path) => ({ path, text: text('axles/' + path) }))
const packageText = text('axles.model.json')
const expected = JSON.parse(text('expected.json'))

test('folder and package open the same verified sources and location table', async () => {
  const input = structuredClone(files)
  const pending = readModelProject({ entry, files: input })
  input[0].text = ''
  const src = value(await pending)
  assert.equal(src.digest, expected.packageHash)
  assert.equal(value(packModelProject(src)), packageText)
  const unpacked = value(readModelProjectSync({ packageText }))
  assert.equal(unpacked.digest, src.digest)
  assert.deepEqual(unpacked.files, [files[1], files[0]])
  assert.equal(unpacked.resolve(entry, 'layout'), 'layout.yaml')
  assert.deepEqual(value(unpacked.span('layout.yaml', expected.where.source)), expected.where)
  assert.deepEqual(value(unpacked.span(entry, expected.caller.source)), expected.caller)
  assert.deepEqual(value(readProjectImports(files[0])), { layout: 'layout.yaml' })
  assert.equal(problem(packModelProject({ ...src })).code, 'model.project.lock')
})
test('change scalars in original text and preserve the installation and unaffected module', () => {
  const src = value(readModelProjectSync({ entry, files }))
  const next = value(setProjectValues(src, { bedLength: 2080 }))
  assert.equal(next.root.values.bedLength, 2080)
  assert.equal(src.root.values.bedLength, 1580)
  assert.equal(src.contentId, next.contentId)
  assert.notEqual(src.digest, next.digest)
  assert.equal(src.modules, next.modules)
  assert.equal(next.files[1].text, files[0].text.replace('bedLength: 1580', 'bedLength: 2080'))
  assert.equal(value(setProjectValues(next, { bedLength: 1580 })).digest, src.digest)
  for (const changes of [{ bedLength: 1581 }, { bedLength: 2140 }, { nope: 1 }] as Record<
    string,
    number
  >[])
    assert.equal(problem(setProjectValues(src, changes)).code, 'schema.invalid')
})
test('reject unresolved, extra, malformed, cyclic, duplicate and escaping files', () => {
  const [p, m] = files
  const error = (files: ProjectFile[]) => problem(readModelProjectSync({ entry, files })).code
  assert.equal(error([p]), 'model.project.missing')
  assert.equal(error([p, m, { path: 'extra.yaml', text: m.text }]), 'model.project.lock')
  assert.equal(error([p, { ...m, text: m.text + '# changed' }]), 'model.project.lock')
  assert.equal(error([m, p, m]), 'model.project.path')
  assert.equal(error([p, m, { path: 'LAYOUT.yaml', text: m.text }]), 'model.project.path')
  for (const path of ['../layout.yaml', 'a//b.yaml', '/layout.yaml', 'https://x/y.yaml', 'C:\\x.yaml'])
    assert.equal(error([{ ...p, text: p.text.replace('./layout.yaml', path) }, m]), 'model.project.path')
  const cycle = { ...m, text: m.text + '\nimports: { root: ./project.yaml }\n' }
  assert.equal(
    error([{ ...p, text: p.text.replace(projectDigest(m.text), projectDigest(cycle.text)) }, cycle]),
    'model.project.cycle',
  )
  assert.equal(error([{ ...p, text: p.text + '\nkind: modeling.project\n' }, m]), 'declaration.invalid')
  assert.equal(
    error([
      {
        ...p,
        text: p.text.replace('seed: 42', 'seed: &old 42').replace('bedLength: 1580', 'bedLength: *old'),
      },
      m,
    ]),
    'declaration.invalid',
  )
  assert.equal(
    error([{ ...p, text: p.text.replace('version: 1', 'version: 2') }, m]),
    'model.project.version',
  )
  assert.equal(
    problem(
      readModelProjectSync({ packageText: packageText.replace('{"entry":', '{"entry":"x","entry":') }),
    ).code,
    'declaration.invalid',
  )
})
test('UTF-8 byte and graph ceilings include their boundary and cannot be raised', () => {
  const utf = files.map((f) => ({ ...f, text: f.path === entry ? f.text + '# 트럭\n' : f.text }))
  const limit = Buffer.byteLength(utf[0].text)
  const src = value(
    readModelProjectSync({ entry, files: utf }, { fileBytes: limit, files: 2, moduleDepth: 1 }),
  )
  for (const limits of [
    { files: 1 },
    { moduleDepth: 0 },
    { moduleDepth: 33 },
    { fileBytes: limit - 1 },
    { packageBytes: Buffer.byteLength(value(packModelProject(src))) - 1 },
    { nodes: 2 },
    { depth: 1 },
  ])
    assert.match(problem(readModelProjectSync({ entry, files: utf }, limits)).code, /limit/)
})
test('language services resolve local authoring names and share the length catalog', () => {
  const tools = languageTools()
  for (const [kind, type] of [
    ['project', 'modelProject'],
    ['module', 'modelModule'],
    ['package', 'modelPackage'],
  ])
    assert.equal(standardSchemas.match('modeling.' + kind, 'file.json')?.id, type)
  const doc = { name: entry, format: 'yaml' as const, text: files[0].text }
  assert.deepEqual(tools.diagnostics(doc), [])
  const refs = value(tools.definitions(doc, doc.text.indexOf('input: bedLength') + 8))
  assert.deepEqual(
    refs.map((r) => r.path),
    [['inputs', 'bedLength']],
  )
  assert.equal(conversion('mm', 'm', []).apply(2130), 2.13)
  assert.equal(conversion('in', 'mm', []).apply(19), 482.59999999999997)
})

test('a plan can tighten the host policy only on verified immutable snapshots', async () => {
  const { isProjectSource, limitProjectSource } =
    await import('../packages/engine/src/modeling/project-source.js')
  const src = value(readModelProjectSync({ packageText }, { rows: 10 }))
  assert.ok(isProjectSource(src))
  assert.equal(isProjectSource({ ...src }), false)
  assert.equal(problem(limitProjectSource({ ...src }, {})).code, 'model.project.lock')
  assert.equal(problem(limitProjectSource(src, { rows: 11 })).code, 'model.project.limit')
  assert.equal(problem(limitProjectSource(src, { files: 1 })).code, 'model.project.limit')
  const next = value(limitProjectSource(src, { rows: 9 }))
  assert.equal(next.limits.rows, 9)
  assert.equal(next.digest, src.digest)
  assert.equal(value(limitProjectSource(next, {})), next)
  const bounded = value(limitProjectSource(src, { packageBytes: Buffer.byteLength(packageText) }))
  assert.equal(problem(setProjectValues(bounded, { bedLength: 10000 })).code, 'schema.invalid')
})

// Audit the library entry points without evaluating arbitrary module initializers.
// Follow re-exports, including export * and type-only aliases, with the same TS
// version as the build. A new export requires a deliberate migration decision.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { SyntaxKind } from 'typescript/unstable/ast'
import { API, SignatureKind, SymbolFlags } from 'typescript/unstable/sync'
import { coreEntries } from './core-entries.mjs'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const entries = {}
const categories = ['alias', 'analyze', 'compile', 'declare', 'execute', 'host', 'schema']
// Count callable public members too. Type-only exports such as WorldPlan
// frequently describe a value returned by another public entry point.
function methods(checker, symbol) {
  if (!(symbol.flags & (SymbolFlags.Class | SymbolFlags.Interface | SymbolFlags.TypeAlias))) return []
  const type = checker.getDeclaredTypeOfSymbol(symbol)
  if (type.isIntrinsicType() || checker.isArrayType(type) || type.isTupleType()) return []
  const members = []
  for (const prop of checker.getPropertiesOfType(type)) {
    if (prop.name.startsWith('__') || !prop.declarations?.length) continue
    const file = prop.declarations[0].path
    if (!file || file.includes('node_modules') || file.endsWith('.d.ts')) continue
    const node = prop.declarations[0].resolve()
    if (
      node?.modifiers?.some((m) =>
        [SyntaxKind.PrivateKeyword, SyntaxKind.ProtectedKeyword].includes(m.kind),
      )
    )
      continue
    // Only audit domain-owned contracts, not Array/Object's prototype or
    // third-party APIs inherited through a type alias.
    const fn = checker.getTypeOfSymbol(prop)
    if (
      !(prop.flags & SymbolFlags.Method) &&
      !(fn.isUnionType() ? fn.getTypes() : [fn]).some(
        (t) => checker.getSignaturesOfType(t, SignatureKind.Call).length,
      )
    )
      continue
    members.push(prop.name)
  }
  return members
}
const api = new API()
try {
  for (const dir of [
    '.',
    ...readdirSync('packages')
      .sort()
      .map((name) => join('packages', name))
      .filter((dir) => existsSync(join(dir, 'package.json'))),
  ]) {
    const manifest = read(join(dir, 'package.json'))
    const surface = dir === '.' ? coreEntries(manifest) : manifest
    for (const [name, path] of Object.entries(surface.bin ?? {}))
      entries[manifest.name + '#bin/' + name] = { bin: [path] }
    const config = resolve(dir, dir === '.' ? 'tsconfig.core.json' : 'tsconfig.json')
    const snapshot = api.updateSnapshot({ openProjects: [config] })
    const { program, checker } = snapshot.getProject(config)
    for (const [key, spec] of Object.entries(surface.exports ?? {})) {
      const entry = manifest.name + key.slice(1)
      const source =
        typeof spec === 'string'
          ? spec
          : spec.types
              .replace('./dist/core/', './src/engine/')
              .replace(/^\.\/(dist|types)\//, './src/')
              .replace(/\.d\.ts$/, '.ts')
      if (!/\.tsx?$/.test(source)) {
        entries[entry] = { asset: [source] }
        continue
      }
      const file = program.getSourceFile(resolve(dir, source))
      assert.ok(file, source)
      const names = { value: [], type: [] }
      for (const symbol of checker.getExportsOfModule(checker.getSymbolAtLocation(file))) {
        const alias = symbol.flags & SymbolFlags.Alias
        const original = alias ? checker.getAliasedSymbol(symbol) : symbol
        for (const name of methods(checker, original)) names.value.push(symbol.name + '.' + name)
        const decl = alias && symbol.declarations[0].resolve()
        const isType = decl && (decl.isTypeOnly || decl.parent?.parent?.isTypeOnly)
        names[!isType && original.flags & SymbolFlags.Value ? 'value' : 'type'].push(symbol.name)
      }
      for (const list of Object.values(names)) list.sort()
      entries[entry] = names
    }
    snapshot.dispose()
  }
} finally {
  api.close()
}
if (process.argv.includes('--list')) console.log(JSON.stringify(entries, null, 2))
else {
  const inventory = read('docs/features/declaration-api/public-api.json')
  assert.deepEqual(Object.keys(inventory).sort(), Object.keys(entries).sort())
  for (const [entry, actual] of Object.entries(entries)) {
    const { type = [], asset, bin, ...groups } = inventory[entry]
    if (asset || bin) assert.deepEqual(inventory[entry], actual, entry)
    else {
      for (const group of Object.keys(groups)) assert.ok(categories.includes(group), entry + ' ' + group)
      assert.deepEqual(type, actual.type, entry + ' types')
      assert.deepEqual(Object.values(groups).flat().sort(), actual.value, entry + ' values')
    }
  }
  console.log('Checked', Object.keys(entries).length, 'public entry points')
}

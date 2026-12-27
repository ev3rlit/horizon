import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, cpSync } from 'node:fs'
import { join } from 'node:path'

/** Execute the same TS consumers once against repository sources and once using
 * only installed JS exports. Neither a callable name nor a test declaration counts as a pass. */
export function verifyCases(temp, rows) {
  const integrations = [
    'source-revisions',
    'extended-sampling',
    'mesh-collision',
    'contact-journey',
    'policy-world',
  ].map((name) => 'tests/motion-' + name + '.test.ts')
  writeFileSync(join(temp, 'package.json'), JSON.stringify({ type: 'module', private: true }))
  for (const file of [
    'tests/motion-acceptance.test.ts',
    'tests/motion-acceptance',
    ...integrations,
    'tests/support/operation.ts',
    'examples/motion/reed.ts',
    'docs/features/character-animation/reed.source.json',
    ...new Set(rows.map((r) => 'docs/features/motion-deformation/' + r.file)),
  ]) {
    cpSync(file, join(temp, file), { recursive: true })
  }
  const run = (cwd, context) => {
    const file = join(temp, context + '.json')
    const args = [
      '--import',
      import.meta.resolve('tsx'),
      '--test',
      '--test-reporter=tap',
      'tests/motion-acceptance.test.ts',
      ...integrations,
    ]
    const result = spawnSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, TSX_TSCONFIG_PATH: undefined, MOTION_CASE_FILE: file },
    })
    if (result.status !== 0) {
      const log = 'dist/motion/' + context + '-failure.tap'
      writeFileSync(log, (result.stdout ?? '') + (result.stderr ?? ''))
      throw Error('Motion acceptance failed. See ' + log, { cause: result.error })
    }
    const cases = JSON.parse(readFileSync(file, 'utf8'))
    const names = result.stdout
      .split('\n')
      .filter((line) => /^ok \d+ - /.test(line))
      .map((line) => line.replace(/^ok \d+ - /, ''))
    const passed = new Set(names)
    assert.equal(passed.size, names.length, 'Duplicate acceptance test name')
    for (const key of ['skipped', 'cancelled', 'todo', 'fail'])
      assert.match(result.stdout, new RegExp('^# ' + key + ' 0$', 'm'))
    const locations = new Map()
    for (const file of new Set(Object.values(cases).map((c) => c.file))) {
      const spec = 'tests/motion-acceptance/' + file
      const source = readFileSync(spec, 'utf8')
      for (const m of source.matchAll(/^check\(\s*(\d+),/gm))
        locations.set(+m[1], spec + '#L' + source.slice(0, m.index).split('\n').length)
    }
    const receipts = rows.map(({ line, name, owner, member, canonical, condition }) => {
      const { invalid, rejection } = cases[line]
      assert(locations.has(line), 'Missing test location for B' + line)
      const tests = ['normal', 'boundary']
      const rejects = ['result', 'throws'].includes(invalid)
      if (rejects) tests.push('rejection')
      for (const kind of tests)
        assert(passed.delete('B' + line + ' ' + name + ' ' + kind), name + ' ' + kind)
      return {
        line,
        name,
        entry: owner + '#' + member,
        canonical,
        condition,
        file: locations.get(line),
        tests,
        rejection,
        invalid: rejects ? invalid : { total: invalid },
      }
    })
    // The coverage test also writes the case file. It is not an extra API case.
    assert(
      passed.delete(
        'Every source row has its own normal and boundary case plus a rejection or a totality reason',
      ),
    )
    // Only the independent integration probes should remain after the B rows.
    const probes = integrations.flatMap((path) => {
      const source = readFileSync(path, 'utf8')
      const titles = [...source.matchAll(/^test\('([^']+)'/gm)].map((m) => m[1])
      assert(titles.length > 0, path)
      return titles.map((name) => {
        assert(passed.delete(name), name)
        return { path, name }
      })
    })
    assert.deepEqual([...passed], [])
    console.log(
      context,
      receipts.length,
      'rows,',
      receipts.reduce((n, row) => n + row.tests.length, 0),
      'verified cases',
      probes.length,
      'integration probes',
    )
    return { rows: receipts, probes }
  }
  const source = run(process.cwd(), 'source')
  const installed = run(temp, 'installed')
  assert.deepEqual(source, installed)
  writeFileSync(
    'dist/motion/acceptance.json',
    JSON.stringify({ environments: ['source', 'installed'], ...installed }, null, 2) + '\n',
  )
}

// Supply two copies of the same baseline tree with one isolated change on B.
// Never interleave builds or other suites with the two timed child processes.
import assert from 'node:assert/strict'
import { existsSync, appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cpus, release, totalmem } from 'node:os'
import { readRows, report, summarize } from './report.mjs'
import { sample } from './run.mjs'
import plan from './plan.json' with { type: 'json' }

export function verdict(group, baseline, a, b) {
  assert.equal(baseline.pass, false)
  const changes = baseline.missed
    .filter((key) => key !== 'peakMiB')
    .map((key) => {
      const control = a.metrics[key].median,
        candidate = b.metrics[key].median
      const range = baseline.metrics[key].range
      const gain = (group === 'h6' && key === 'decisionsPerSecond' ? 1 : -1) * (candidate - control)
      return { key, control, candidate, range, gain, clear: gain > range }
    })
  return {
    changes,
    missed: b.missed,
    peakMiB: [a.peakMiB, b.peakMiB],
    adopt: b.pass && changes.length > 0 && changes.every((row) => row.clear),
  }
}

export function compare(dir, group, number, roots = []) {
  const env = JSON.parse(readFileSync(join(dir, 'environment.json'), 'utf8'))
  assert.deepEqual(env.plan, plan)
  assert.ok(Object.hasOwn(plan.groups, group))
  assert.ok(roots.length === 0 || roots.length === 2)
  if (roots.length) {
    assert.notEqual(roots[0], roots[1])
    assert.deepEqual(
      [env.node, env.cpu, env.os, env.arch, env.sqlite, env.memory],
      [process.version, cpus()[0].model, release(), process.arch, process.versions.sqlite, totalmem()],
    )
    for (const root of roots) {
      assert.equal(
        JSON.parse(readFileSync(join(root, 'node_modules/tsx/package.json'), 'utf8')).version,
        env.tsx,
      )
      assert.deepEqual(
        JSON.parse(readFileSync(join(root, 'tests/world-hosting/measure/plan.json'), 'utf8')),
        plan,
      )
    }
  }
  assert.ok(Number.isSafeInteger(number) && number >= 1 && number <= plan.groups[group].limit)
  if (number > 1)
    assert.equal(compare(dir, group, number - 1, []).adopt, false, 'a prior candidate was accepted')
  const series = group + '-' + number,
    file = join(dir, series + '.jsonl')
  const recorded = existsSync(file) ? readRows(dir, series) : []
  const baselines = report(dir, group),
    outcomes = []
  for (const [index, baseline] of baselines.entries()) {
    if (!baseline || baseline.pass) continue
    const expected = readRows(dir, group).find((r) => r.index === index).data
    const pairs = [[], []]
    for (let round = 0; round < plan.repeats; round++) {
      for (const side of round % 2 ? [1, 0] : [0, 1]) {
        const id = { index, repeat: round + 1, side: side ? 'B' : 'A' }
        let row = recorded.shift()
        if (!row) {
          assert.equal(roots.length, 2, 'missing paired observation')
          row = { ...id, ...sample(group, index, roots[side]) }
          appendFileSync(file, JSON.stringify(row) + '\n')
        }
        assert.deepEqual([row.index, row.repeat, row.side], [id.index, id.repeat, id.side])
        assert.deepEqual(row.data.verified ?? row.data.expected, expected.verified ?? expected.expected)
        pairs[side].push(row.data)
      }
    }
    const [a, b] = pairs.map((rows) => summarize(group, index, rows))
    outcomes.push({ args: baseline.args, ...verdict(group, baseline, a, b) })
  }
  assert.ok(outcomes.length > 0)
  assert.equal(recorded.length, 0)
  return { series, adopt: outcomes.every((c) => c.adopt), outcomes }
}

if (import.meta.main) {
  const [dir, group, iteration, ...roots] = process.argv.slice(2)
  console.log(JSON.stringify(compare(dir, group, Number(iteration), roots), null, 2))
}

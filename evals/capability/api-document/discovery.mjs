/** Inspect the sealed 04A decisions and separately probe the archived read-only CLIs.
 * No model, submission execution or changes to the original measurement. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse as yaml } from 'yaml'
import { cli, parse } from './live/actions.mts'
import { inventory } from './public.ts'

const root = resolve(import.meta.dirname, '../../..')
const archive = join(root, 'artifacts/api-document/v2')
const dir = join(archive, 'measurements')
const read = (path) => readFileSync(path, 'utf8')
const sha = (text) => createHash('sha256').update(text).digest('hex')
const review = JSON.parse(read(join(root, 'docs/features/api-document/v2/review.json')))
const recount = JSON.parse(
  execFileSync(process.execPath, [join(import.meta.dirname, 'recount.mjs'), dir]),
)
assert.deepEqual(recount, review.frozen.recount)
const plan = JSON.parse(read(join(dir, 'plan.json')))
assert.equal(process.version, plan.runner.node)
for (const file of ['live/actions.mts', 'public.ts']) {
  const path = 'evals/capability/api-document/' + file
  assert.equal(sha(read(join(root, path))), plan.runner.source[path], path)
}

const guide = 'packages/cli/guides/commands.ko.md'
const count = (items, test) => items.filter(test).length
const attempts = readdirSync(dir)
  .filter((f) => f.endsWith('.jsonl'))
  .sort()
  .map((file) => {
    const events = read(join(dir, file)).trimEnd().split('\n').map(JSON.parse)
    const { trial } = events[0]
    const requests = events.filter((e) => e.kind === 'request')
    const prompts = requests.map((e) => read(join(dir, 'objects', e.prompt.slice(7))))
    const replies = events
      .filter((e) => e.kind === 'reply')
      .map((e) => {
        const batch = parse(e.text)
        if (!batch.length) assert.doesNotMatch(e.text ?? '', /"cli"/)
        return batch
      })
    const observations = events.filter((e) => e.kind === 'observation').map((e) => e.detail)
    const calls = observations.filter((o) => o.action.op === 'cli')
    // An action in the same reply cannot depend on the result of --help.
    const first = replies[0]
    assert.deepEqual(
      replies.flat().filter((a) => a.op === 'cli'),
      calls.map((c) => c.action),
    )
    assert.deepEqual(
      first.filter((a) => a.op === 'cli'),
      calls.map((c) => c.action),
    )
    const [help] = calls
    let hit = null
    if (help) {
      assert.equal(calls.length, 1)
      assert.deepEqual(help.action.args, ['--help'])
      assert.equal(help.status, 0)
      assert.equal(help.rawBytes, help.bytes)
      const pair = JSON.stringify({ action: help.action, response: help.response })
      assert.ok(prompts.length > 1 && prompts.slice(1).every((p) => p.includes(pair)))
      const next = replies[1][0]
      const batch = events.slice(0, events.indexOf(requests[1])).filter((e) => e.kind === 'observation')
      const search = batch.find(
        ({ detail: d }) =>
          d.action.op === 'search' &&
          next.op === 'read' &&
          d.response.split('\n').some((line) => line.startsWith(next.path + ':')),
      )
      if (search) {
        const { action, response } = search.detail
        assert.ok(prompts[1].includes(JSON.stringify({ action, response })))
        hit = { query: action.query, opened: next.path }
      }
    }
    return {
      ...trial,
      finished: events.at(-1).reason === 'finished',
      help: help?.response,
      requests: prompts.length,
      first: first.map((a) => a.op),
      hit,
      instructions: prompts[0].split('\n{"request":')[0],
      syntax: count(prompts, (p) => /\b(?:find|get|describe) +examples?\b|--api\b/.test(p)),
      sawGuidePath: prompts.some((p) => p.includes(guide)),
      readGuide: observations.some((o) => o.accessed === guide),
      readCatalog: observations.some((o) => o.accessed === 'examples/catalog.json'),
    }
  })
const manual = attempts[0].instructions
assert.ok(attempts.every((a) => a.instructions === manual))
assert.equal(
  count(manual.split('\n'), (line) => line.includes('"op":"cli"')),
  1,
)
assert.ok(manual.includes('{"op":"cli","args":["--help"]}'))

// Always use the condition's actual distribution and the recorded host's CLI port.
// Replay commands below are controls, never counted as agent decisions.
const counts = {}
const probes = []
const help = {}
const exampleList = {}
for (const lane of ['A', 'B', 'C']) {
  const group = attempts.filter((a) => a.condition === lane)
  const copyRoot = join(archive, 'public', lane)
  const files = inventory(copyRoot, lane)
  const digest = 'sha256:' + sha(JSON.stringify(files))
  assert.ok(group.length && group.every((a) => a.inputs === digest))
  assert.ok(Object.hasOwn(files, guide))
  const run = (args) => cli({ root: copyRoot, files }, args, 25000)
  const page = run(['--help'])
  assert.equal(page.status, 0)
  help[lane] = page.text
  assert.ok(group.every((a) => !a.help || a.help === page.text))
  const list = run(['get', 'example'])
  if (lane === 'C') {
    assert.equal(list.status, 0)
    exampleList[lane] = yaml(list.text).total
    assert.equal(exampleList[lane], 8)
  } else {
    assert.equal(list.status, 1)
    assert.match(list.text, /resource\.unknown/)
    exampleList[lane] = 'resource.unknown'
  }
  counts[lane] = {
    attempts: group.length,
    finished: count(group, (a) => a.finished),
    helpByTask: Object.fromEntries(
      ['T1', 'T2', 'T3'].map((t) => [t, count(group, (a) => a.task === t && a.help)]),
    ),
    finishedWithHelp: count(group, (a) => a.help && a.finished),
    helpBytes: page.bytes,
    requests: group.reduce((n, a) => n + a.requests, 0),
    followupPromptsWithHelp: group.reduce((n, a) => n + (a.help ? a.requests - 1 : 0), 0),
    sameReplyList: count(group, (a) => a.help && a.first.includes('list')),
    sameReplySearch: count(group, (a) => a.help && a.first.includes('search')),
    nextReadInSearch: count(group, (a) => a.hit),
    promptsWithExampleSyntax: group.reduce((n, a) => n + a.syntax, 0),
    sawCommandGuidePath: count(group, (a) => a.sawGuidePath),
    readCommandGuide: count(group, (a) => a.readGuide),
    readCatalog: count(group, (a) => a.readCatalog),
    projectInstructions: Object.keys(files).filter((f) => /(^|\/)(SKILL|AGENTS)\.md$|^rules\//.test(f)),
  }
  if (lane !== 'C') continue
  for (const args of [
    ['help', 'find', 'example'],
    ['help', 'describe', 'example'],
    ['find', 'example', 'black sand'],
    ['find', 'example', 'scene.resolved'],
    ['find', 'example', 'RenderScene'],
    ['find', 'example', '--api', '@everlight/rendering/features#temporalResolve'],
    ['find', 'guide', 'scene.resolved', '--limit', '3'],
    ['find', 'guide', '검은 모래', '--limit', '3'],
    ['describe', 'guide', 'rendering/shore#resolve'],
    ['describe', 'example', 'shore@base,shore@default'],
    ['describe', 'example', 'shore@base,shore@default', '--json'],
  ]) {
    const { status, text } = run(args)
    assert.equal(status, 0, args.join(' '))
    const result = { args, length: text.length }
    if (args[0] === 'find') result.ids = yaml(text).items.map((x) => x.id)
    if (args[0] === 'describe' && args[1] === 'example') {
      result.checksOffset = text.indexOf(args.includes('--json') ? '"checks":' : 'checks:')
      assert.ok(result.checksOffset >= 0)
      result.pages = Math.ceil(text.length / 14000)
    }
    probes.push(result)
  }
}
assert.equal(help.A, help.B)
assert.equal(help.C.replace(/  example\b/g, ''), help.B)
const verbs = help.C.split('\n')
  .filter((line) => /^  \S/.test(line))
  .map((line) => line.trim().split(/\s+/))
const c = attempts
  .filter((a) => a.condition === 'C')
  .map((a) => ({
    id: a.attemptId.slice(plan.schedule.runId.length + 1),
    finished: a.finished,
    firstBatch: a.first,
    nextReadFromSearch: a.hit,
  }))
console.log(
  JSON.stringify(
    {
      recorded: { digest: recount.digest, helpOnly: recount.helpOnly, counts, c },
      replay: {
        node: process.version,
        exampleList,
        verbs: verbs.length,
        pairs: verbs.reduce((n, row) => n + row.length - 1, 0),
        exampleVerbs: verbs.filter((row) => row.includes('example')).map((row) => row[0]),
        probes,
      },
    },
    null,
    2,
  ),
)

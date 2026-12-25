import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { z } from 'zod'
import { createRegistry, execute, operation } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'
import { entry, expedition, processRun, root } from './process.js'

function complete(...words: string[]) {
  const result = processRun(['complete', '--', ...words])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout.trim().split('\n').filter(Boolean)
}
test('completion follows the executable registry and never runs extensions', async () => {
  const registry = createRegistry()
  let called = false
  const ids = ['Snow', 'Sun', 'Bad\nLine', '$(touch bad)']
  const suggestions = { station: () => ids }
  const remove = registry.register({
    kind: 'forecast',
    aliases: ['forecasts'],
    summary: 'Forecast',
    identifiers: () => ids,
    suggestions,
    operations: [
      operation({
        verb: 'predict',
        id: 'required',
        summary: 'Predict',
        permissions: ['read'],
        effect: 'read',
        args: z.strictObject({ period: z.enum(['day', 'week']), station: z.string().optional() }),
        result: z.string(),
        run() {
          called = true
          return 'not requested'
        },
      }),
    ],
  })
  const env = localEnvironment(root)
  const direct = async (...words: string[]) => {
    const cmd = parseArgv(['complete', '--', ...words], registry, 'tab', root).command
    const result = await execute(cmd, env, registry)
    assert.ok(result.ok, JSON.stringify(result))
    return result.value
  }
  assert.deepEqual(await direct('pre'), ['predict', 'preview'])
  const previews = await direct('preview', '')
  assert.ok(Array.isArray(previews))
  // Resolving a name must preserve the distinction between running a source
  // preview and reading an isolated context, without invoking either handler.
  const byEffect = (effect: string) =>
    previews.filter((name) => registry.resolve('preview', name).op.effect === effect)
  const simulations = byEffect('preview')
  const documents = byEffect('read')
  assert.deepEqual(simulations, ['declaration', 'source'])
  assert.deepEqual(documents, ['context', 'contexts'])
  assert.deepEqual(previews, [...documents, ...simulations].sort())
  assert.deepEqual(await direct('run', 'test'), ['test', 'tests'])
  const broken = 'docs/features/testing-framework/examples/wrong-hit.tests.yaml'
  assert.deepEqual(await direct('run', 'tests', '-f', broken, ''), ['hit', 'rest'])
  assert.deepEqual(await direct('predict', ''), ['forecast', 'forecasts'])
  assert.deepEqual(await direct('predict', 'forecasts', ''), ['Snow', 'Sun'])
  assert.deepEqual(await direct('predict', 'forecast', 'S', '--pe'), ['--period'])
  assert.deepEqual(await direct('predict', 'forecast', 'S', '--period', 'w'), ['week'])
  suggestions.station = () => ['mutated']
  assert.deepEqual(await direct('predict', 'forecasts', 'S', '--station', 'S'), ['Snow', 'Sun'])
  assert.throws(
    () =>
      registry.register({
        ...registry.list().find((r) => r.kind === 'forecast')!,
        kind: 'climate',
        aliases: [],
        suggestions: { typo: () => ids },
      }),
    /declared argument/,
  )
  assert.equal(called, false)
  remove()
  assert.deepEqual(await direct('predict', ''), [])
  assert.deepEqual(await direct('pre'), ['preview'])
})
test('the command being completed stays opaque, including help, format and file flags', () => {
  assert.deepEqual(complete('ins'), ['inspect'])
  assert.deepEqual(complete('compose', 'ent'), ['ent', 'entities', 'entity'])
  assert.deepEqual(complete('inspect', 'entity', '--re'), ['--read-only', '--replay', '--request-id'])
  assert.deepEqual(complete('inspect', 'entity', '--request-id', 'tab', '--json', '--re'), [
    '--read-only',
    '--replay',
  ])
  assert.deepEqual(complete('inspect', 'entity', '--help', '--re'), [
    '--read-only',
    '--replay',
    '--request-id',
  ])
  assert.deepEqual(complete('get', 'resources', '--format', ''), ['json', 'text', 'yaml'])
  assert.deepEqual(complete('watch', 'events', '--format', 'n'), ['ndjson'])
  assert.deepEqual(complete('get', 'schema', 'world'), ['world', 'world-edit'])
  assert.deepEqual(complete('set', 'feature', 'east-guard', 'h'), ['height'])
  assert.deepEqual(complete('describe', 'capability', 'trav'), ['traveller'])
  assert.deepEqual(complete('get', 'verbs', '--resource', 'enti'), ['entities', 'entity'])
  assert.deepEqual(complete('place', 'viewport', '--workspace', '--x'), ['--x'])
})
test('explicit source identifiers come from engine declarations and local sessions only', async (t) => {
  const { dir, call, create, content } = await project(t)
  assert.deepEqual(complete('inspect', 'ent', '-f', expedition, 'Sc'), ['Scout'])
  assert.deepEqual(complete('explain', 'component', '--file=' + expedition, 'Scout.sp'), ['Scout.speed'])
  // Bare world names resolve inside the project the shell is in.
  const bare = ['complete', '--', 'inspect', 'feature', '--world', '01-boreal', 'east']
  assert.equal(
    processRun(bare, undefined, undefined, join(root, 'examples/studio')).stdout,
    'east-guard\n',
  )
  assert.deepEqual(complete('inspect', 'entity', '--stdin', ''), [])
  assert.deepEqual(complete('inspect', 'entity', '-f', 'missing.yaml', 'S'), [])
  assert.deepEqual(complete('inspect', 'entity', '-f', '-', ''), [])
  call(create)
  const before = await content()
  const choices = (...words: string[]) =>
    JSON.parse(processRun(['complete', '--project', dir, '--json', '--', ...words]).stdout).value
  assert.deepEqual(choices('step', 'session', 's'), ['summit'])
  assert.deepEqual(choices('inspect', 'entity', '--session', 'su'), ['summit'])
  assert.deepEqual(choices('inspect', 'entity', '--session', 'summit', 'S'), ['Scout'])
  assert.deepEqual(choices('inspect', 'entity', '--session', 'other', 'S'), [])
  assert.deepEqual(choices('inspect', 'entity', '--session', 'summit', '-f', 'game.yaml', 'S'), [])
  assert.equal(await content(), before)
})
test('the Bash and Zsh scripts preserve argument boundaries without evaluating shell input', async (t) => {
  const { dir } = await project(t)
  const launcher = join(dir, 'everlight')
  await writeFile(launcher, '#!/bin/sh\nexec "$NODE" --import "$TSX" "$ENTRY" "$@"\n')
  await chmod(launcher, 0o755)
  for (const shell of ['bash', 'zsh']) {
    if (!existsSync('/bin/' + shell)) continue
    const file = root + 'packages/cli/completions/everlight.' + shell
    const body =
      shell === 'bash'
        ? `source "$SOURCE"
      COMP_WORDS=(everlight inspect entity --request-id '$(touch leak)' --re)
      COMP_CWORD=5
      _everlight
      printf '%s\\n' "\${COMPREPLY[@]}"`
        : `
      autoload -Uz compinit && compinit -D -i
      source "$SOURCE"
      compadd(){ shift; printf '%s\\n' "$@"; }
      words=(everlight inspect entity --request-id '$(touch leak)' --re)
      CURRENT=6
      _everlight`
    const result = spawnSync(
      '/bin/' + shell,
      [...(shell === 'bash' ? ['--noprofile', '--norc'] : ['-f']), '-c', body],
      {
        cwd: dir,
        env: {
          ...process.env,
          PATH: dir + ':' + process.env.PATH,
          NODE: process.execPath,
          TSX: import.meta.resolve('tsx'),
          ENTRY: entry.at(-1),
          SOURCE: file,
        },
        timeout: 15000,
        encoding: 'utf8',
      },
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    assert.deepEqual(result.stdout.trim().split('\n'), ['--read-only', '--replay'])
    assert.equal(existsSync(join(dir, 'leak')), false)
  }
})

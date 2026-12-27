// Project a single "describe example --json" response. Never open an artifact or run a sample.
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

function expect(condition, field) {
  if (!condition) throw Error('Invalid describe example response: ' + field)
}

const text = (value) => typeof value === 'string' && value.length > 0
const location = (at) =>
  text(at?.file) &&
  Number.isInteger(at.line) &&
  at.line > 0 &&
  Number.isInteger(at.column) &&
  at.column > 0

function fact({ kind, id, value }) {
  expect(text(kind) && text(id) && value !== undefined, 'fact')
  if (Array.isArray(value) && (id === 'passes' || id === 'ran'))
    return { kind, id, omittedCount: value.length }
  return { kind, id, value }
}

function check(row) {
  const { basis, scope, profile, checkId, status, changed, observed, artifact } = row
  expect(basis === 'index' && text(profile) && text(checkId), 'check')
  expect(['plan', 'recording', 'gameplay', 'device'].includes(scope), 'scope')
  expect(['matched', 'failed', 'unverified', 'stale'].includes(status), 'status')
  expect(Array.isArray(changed) && Boolean(changed.length) === (status === 'stale'), 'changed')
  if (status === 'unverified') {
    expect(observed === null && artifact === null, 'unverified check')
    return row
  }
  expect(text(artifact?.ref) && Array.isArray(observed?.facts), 'check evidence')
  const { outcome, facts } = observed
  const scopes = { compiled: 'plan', replayed: 'gameplay', submitted: 'recording', measured: 'device' }
  expect(outcome === 'rejected' || outcome === 'error' || scopes[outcome] === scope, 'outcome')
  expect(status !== 'matched' || outcome !== 'error', 'matched error')
  return { ...row, observed: { outcome, facts: facts.map(fact) } }
}

function item(source, api) {
  const { id, variant, entry, sourceAccess, inputs, incomplete, guideRefs, checks, calls } = source
  expect(
    text(id) && text(variant) && text(entry) && Array.isArray(checks) && Array.isArray(calls),
    'item',
  )
  expect(['reference', 'workspace'].includes(sourceAccess), 'sourceAccess')
  expect(
    Array.isArray(guideRefs) && Array.isArray(incomplete) && incomplete.every(location),
    'references',
  )
  expect(
    Array.isArray(inputs) &&
      inputs.every(
        (input) =>
          text(input.owner) &&
          text(input.key) &&
          ['present', 'omitted', 'unknown'].includes(input.state),
      ),
    'inputs',
  )

  // Source paths belong to the entry. Only the check rows reflect the selected variant.
  const callStates = { candidate: 0, excluded: 0, unknown: 0 }
  const selected = []
  for (const call of calls) {
    const { api: canonical, via, at, state, guards } = call
    expect(text(canonical) && text(via) && location(at) && Array.isArray(guards), 'call')
    expect(Object.hasOwn(callStates, state), 'call state')
    callStates[state]++
    if (api === canonical || api === via) selected.push({ api: canonical, via, at, state, guards })
  }
  return {
    id,
    variant,
    entry,
    sourceAccess,
    checks: checks.map(check),
    guideRefs,
    inputs,
    incomplete,
    callStates,
    omittedCalls: calls.length - selected.length,
    ...(api && { calls: selected }),
  }
}

function brief(response, api) {
  if (response?.ok === false) throw Error(response.error?.code ?? 'CLI error')
  expect(response?.ok === true && response.protocolVersion === '1' && response.value, 'envelope')
  const { index, items, missing, ambiguous } = response.value
  expect(
    index?.schemaVersion === 3 && text(index.fileHash) && text(index.hash) && text(index.origin),
    'index',
  )
  expect(Array.isArray(items) && items.length, 'items')
  return { summary: true, index, missing, ambiguous, api, items: items.map((row) => item(row, api)) }
}

try {
  const {
    values: { api },
  } = parseArgs({ options: { api: { type: 'string' } } })
  if (api !== undefined && !/^[^#\s]+#[^#\s]+$/.test(api)) throw Error('Expected --api <module#symbol>')
  console.log(JSON.stringify(brief(JSON.parse(readFileSync(0, 'utf8')), api)))
} catch (error) {
  console.error('brief:', error.message)
  process.exitCode = 1
}

// Only the operator can choose an endpoint and bundle. A tab supplies one decision key.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { connectPolicy } from '../../../../examples/spellimals/learning/proxy.mjs'
import { fail } from './runs.mjs'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const files = [
  'model.zip',
  'normalization.json',
  'probes.json',
  'space.json',
  'spec.json',
  'training.json',
]

export async function registerAdvisor(options) {
  const service = await connectPolicy(options)
  if (!service) return
  const { model, client } = service
  try {
    const manifest = await readFile(join(options.bundle, 'hashes.json'))
    if (digest(manifest) !== model.bundleId) throw Error('Stale policy identity')
    const hashes = JSON.parse(manifest)
    if (Object.keys(hashes).sort().join() !== files.join() || hashes['spec.json'] !== model.specSha256)
      throw Error('Unexpected policy files')
    for (const name of files)
      if (digest(await readFile(join(options.bundle, name))) !== hashes[name])
        throw Error('Policy digest mismatch: ' + name)
  } catch (error) {
    client.close()
    throw error
  }
  let pending = 0
  const allowed = (report) =>
    report?.task === model.task && report.rows.length > 0 && !report.issues.length
  return {
    close: () => client.close(),
    describe: (report) => (allowed(report) ? model : undefined),
    async ask(runs, body, response) {
      if (
        !body ||
        Object.keys(body).sort().join() !== 'attemptId,bundleId,key,requestId,runId,version' ||
        typeof body.requestId !== 'string' ||
        !/^[a-zA-Z0-9-]{1,96}$/.test(body.requestId)
      )
        fail(400, 'advice')
      const { runId, attemptId, version, key, bundleId, requestId } = body
      const run = runs.get(runId)
      const report = run?.reports.get(version)
      if (
        !allowed(report) ||
        run.attemptId !== attemptId ||
        bundleId !== model.bundleId ||
        version !== run.version
      )
        fail(409, 'stale')
      const point = report.rows.find((r) => r.key === key && r.decision > 0)?.before?.point
      if (!point) fail(404, 'decision')
      if (pending >= 4) fail(429, 'busy')
      const identity = { requestId, ...model }
      pending++
      try {
        const answer = await new Promise((resolve, reject) => {
          const call = client.recommend(
            { ...identity, observation: point.observation, mask: point.mask },
            { deadline: Date.now() + 2000 },
            (err, result) => {
              if (err) reject(Object.assign(Error('unavailable'), { status: 503 }))
              else resolve(result)
            },
          )
          response.once('close', () => {
            if (!response.writableEnded) call.cancel()
          })
        })
        if (run.version !== version || run.reports.get(version) !== report) fail(409, 'stale')
        if (
          !Object.entries(identity).every(([k, v]) => answer?.[k] === v) ||
          !Object.hasOwn(answer, 'action') ||
          !Number.isInteger(answer.action) ||
          point.mask[answer.action] !== true
        )
          fail(502, 'recommendation')
        return { ...identity, key, version, action: answer.action }
      } finally {
        pending--
      }
    },
  }
}

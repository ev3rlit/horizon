// A deliberately fixed edit sequence on an analytic window. No candidate search or study inputs.
import { pathToFileURL } from 'node:url'
import { openAuthoring } from '../../../scripts/composable-learning/author.mjs'
import { evaluate } from 'everlight-engine/observation/analysis'
import {
  sample,
  sketch,
  policy,
  jointPolicy,
  hypothesis,
  refine,
  finer,
  conditioned,
} from './fixture.mjs'

export async function example() {
  const { send } = await openAuthoring(sample(), { seed: 17, policy })
  await send(hypothesis)
  const base = await send(sketch)
  const lock = base.declaration.bundle.digest
  const coarse = await send(refine(lock))
  const edit = finer(lock)
  const fine = await send(edit)
  const { fit, warnings } = await send({ op: 'fit', digest: fine.declaration.bundle.digest })
  const painted = await send({
    ...edit,
    layers: [...edit.layers, { compose: [], calibrate: { fit } }],
    prediction: '밝기와 거칠기 분포를 보정하면서 높이와 주기를 유지한다.',
  })
  // Keep the same transfer curves for both edits. Only the amplitude and its spatial support change.
  const masked = await send(conditioned(lock, fit))
  return { base, coarse, fine, painted, masked, fit, warnings }
}

export function report({ base, coarse, fine, painted, masked, warnings }) {
  const surfaces = { base, coarse, fine, painted, masked }
  const stages = Object.fromEntries(
    Object.entries(surfaces).map(([key, s]) => [
      key,
      {
        digest: s.declaration.bundle.digest,
        structure: s.structure.status,
        review: s.review?.status ?? null,
        joint: s.review ? evaluate(jointPolicy, s.measured.inputs).status : null,
        unmet: s.review?.protection.checks.filter((c) => c.status !== 'pass').map((c) => c.id) ?? [],
      },
    ]),
  )
  const metrics = painted.measured.rows.map(({ id, unit, reference }) => ({
    id,
    unit,
    reference,
    ...Object.fromEntries(
      Object.entries(surfaces).map(([key, s]) => [
        key,
        s.measured.rows.find((r) => r.id === id).candidate,
      ]),
    ),
  }))
  return { fixture: 'analytic-stripes', seed: 17, policy, jointPolicy, stages, warnings, metrics }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = await example()
  console.log(
    JSON.stringify(process.argv.includes('--ir') ? run.masked.declaration : report(run), null, 2),
  )
}

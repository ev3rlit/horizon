/** Local, explicit, non-IPC editing and independent file rendering commands. @module */
import { link, readFile, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'
import {
  checkJob,
  edit,
  inspectEdits,
  openEdits,
  openSource,
  render,
  shutter,
  type EditCommand,
  type EditStore,
  type OutputJob,
  type TakeGrant,
} from '@everlight/cinematic-production'
import { outputInputs, resume, verify } from '@everlight/cinematic-production/node'
import { err, issue, ok } from 'everlight-engine/result'

const reject = (code: string) =>
  err(issue('cine.' + code, { kind: 'rejection', phase: 'runtime', path: [], context: {} }))
async function json(path: string) {
  return JSON.parse(await readFile(path, 'utf8'))
}

// Recover the exact 1/384 s shutter tick before selecting its 24 fps placement.
const plateTick = (time: number) => Math.floor(Math.round(time * 384) / 16)

/** Check the entire sampled interval before opening files or reusing frame receipts. */
function checkPlateBindings(store: EditStore, track: string, job: OutputJob) {
  const media = store.document.media.find((m) => m.id === job.source)
  if (!media) return reject('binding')
  if (String(media.revision) !== job.revision) return reject('revision.conflict')
  const [start, end] = job.frameRange
  const first = plateTick(shutter(start, job.samples, job.cuts)[0]!.time)
  const original = store.history[0]?.before ?? store.document
  const roots = new Map(original.placements.map((p) => [p.id, p.bindings]))
  let bindings: Record<string, string> | undefined
  let covered = 0
  for (const clip of store.document.placements) {
    if (clip.track !== track) continue
    // Split inserts descendants directly after their parent. Rolls and slips preserve order,
    // and undo restores the earlier list. A replacement before a split is still a replacement.
    bindings = roots.get(clip.id) ?? bindings
    const count = Math.min(end, clip.parent[1]) - Math.max(first, clip.parent[0])
    if (count <= 0) continue
    if (
      !bindings ||
      clip.bindings[media.role] !== job.source ||
      Object.keys(bindings).length !== Object.keys(clip.bindings).length ||
      Object.entries(bindings).some(([role, id]) => clip.bindings[role] !== id)
    )
      return reject('binding')
    covered += count
  }
  // Journal validation already excludes overlapping placements within a track.
  return covered === end - first ? ok(true) : reject('range')
}

/** Apply a file patch, inspect a frame, or expose a sealed plate through the output protocol. */
export async function cinematicCommand(argv: string[], signal: AbortSignal) {
  try {
    const { values: v, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        input: { type: 'string' },
        track: { type: 'string' },
        frame: { type: 'string' },
        patch: { type: 'string' },
        'dry-run': { type: 'boolean' },
        apply: { type: 'boolean' },
        out: { type: 'string' },
        manifest: { type: 'string' },
        job: { type: 'string' },
        source: { type: 'string' },
        grant: { type: 'string' },
      },
    })
    if (positionals.length !== 1) return reject('arguments')
    const verb = positionals[0]
    const accepted = new Map([
      ['inspect', ['input', 'track', 'frame']],
      ['edit', ['input', 'patch', 'apply', 'dry-run', 'out']],
      ['render', ['input', 'track', 'job', 'source', 'grant', 'out']],
      ['verify', ['manifest']],
    ]).get(verb)
    if (!accepted || Object.keys(v).some((key) => !accepted.includes(key))) return reject('arguments')
    if (verb === 'verify' && v.manifest) return await verify(v.manifest)
    if (verb === 'render' && v.job && v.source && v.grant && v.out) {
      const job: OutputJob = await json(v.job)
      const checked = checkJob({ ...job, destination: v.out })
      if (!checked.ok) return checked
      const permission: TakeGrant = (header) => header.grant === v.grant
      const opened = openSource(await json(v.source), permission, 'publish')
      if (!opened.ok) return opened
      const source = opened.value,
        take = source.header
      if (
        job.source !== take.id ||
        job.scene !== take.scene[0] ||
        job.revision !== String(take.revision)
      )
        return reject('conflict')
      if (
        job.api !== 'baked-linear' ||
        take.clock.origin[0] !== 0 ||
        take.clock.rate[0] !== 24 * take.clock.rate[1] ||
        !take.roles.some(
          ([id, contract, version]) => id === 'plate' && contract === 'linearRGB' && version === 1,
        )
      )
        return reject('unsupported')
      if (v.input === undefined && (v.track !== undefined || job.edit !== undefined))
        return reject('arguments')
      const journal = v.input === undefined ? undefined : openEdits(await json(v.input))
      if (journal && !journal.ok) return journal
      const store = journal?.value
      const track = v.track ?? job.edit?.track ?? store?.document.placements[0]?.track
      const editStamp = store && track ? { ...store.stamp, track } : undefined
      if (store && !editStamp) return reject('binding')
      if (
        job.edit &&
        (job.edit.document !== editStamp?.document ||
          job.edit.revision !== editStamp?.revision ||
          job.edit.digest !== editStamp?.digest ||
          job.edit.track !== track)
      )
        return reject('revision.conflict')
      if (store && editStamp) {
        const bound = checkPlateBindings(store, editStamp.track, job)
        if (!bound.ok) return bound
      }
      const sourceFrame = (frame: number) => {
        if (!store) return frame
        const hit = inspectEdits(store, frame, track)
        if (!hit.ok) throw Error(hit.error.code)
        return hit.value.placements[0]!.frame
      }
      type Plate = { rgb: number[]; depth?: number[]; ids?: number[]; pcm: number[] }
      const sample = (time: number) => {
        const r = source.read('plate', sourceFrame(plateTick(time)))
        if (!r.ok) throw Error(r.error.code)
        const plate = r.value as Plate
        if (
          !Array.isArray(plate.rgb) ||
          !plate.rgb.every(Number.isFinite) ||
          !Array.isArray(plate.pcm) ||
          !plate.pcm.every((x) => Number.isInteger(x) && x >= -32768 && x <= 32767)
        )
          throw Error('cine.corrupt')
        if (
          job.auxiliary &&
          (!Array.isArray(plate.depth) ||
            !plate.depth.every((x) => Number.isFinite(x) && x >= 0) ||
            !Array.isArray(plate.ids) ||
            !plate.ids.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff))
        )
          throw Error('cine.corrupt')
        return plate
      }
      const input = {
        ...job,
        ...(editStamp ? { edit: editStamp } : {}),
        destination: v.out,
        metadata: { ...job.metadata, sourceDigest: source.digest },
      }
      return await resume(input, {
        inputs: outputInputs({
          source: source.digest,
          edit: editStamp ?? null,
          plan: { scene: take.scene, clock: take.clock, seed: take.seed, view: job.view },
          // The sealed source includes all plate bytes and dependency revisions.
          assets: source.digest,
          renderer: { adapter: 'baked-linear', version: 3, color: 'linear-to-srgb', fps: 24 },
        }),
        authorize: () => source.authorize('plate', 'publish'),
        signal,
        frame: async (frame) => {
          const result = await render(input, frame, {
            authorize: () => source.authorize('plate', 'read'),
            signal,
            sample: (t) => Float32Array.from(sample(t).rgb),
            center: (t) => {
              const plate = sample(t)
              return {
                depth: Float32Array.from(plate.depth ?? []),
                ids: Uint32Array.from(plate.ids ?? []),
              }
            },
            audio: () => Int16Array.from(sample(frame / 24).pcm),
          })
          if (!result.ok) throw Error(result.error.code)
          return result.value
        },
      })
    }
    if (!v.input) return reject('arguments')
    const opened = openEdits(await json(v.input))
    if (!opened.ok) return opened
    const store = opened.value
    if (verb === 'inspect') {
      const f = Number(v.frame)
      return inspectEdits(store, f, v.track)
    }
    if (verb !== 'edit' || !v.patch || Boolean(v.apply) === Boolean(v['dry-run']))
      return reject('arguments')
    const input: EditCommand = await json(v.patch)
    const result = edit.apply(store, input)
    if (!result.ok) return result
    if (v['dry-run'])
      return store.history.some((entry) => entry.command.id === input.id)
        ? ok({ duplicate: true, stamp: result.value.stamp })
        : edit.preview(store, input.change)
    if (!v.out || signal.aborted) return reject(signal.aborted ? 'cancelled' : 'arguments')
    const temp = v.out + '.' + randomUUID() + '.tmp'
    await writeFile(temp, JSON.stringify(result.value), { flag: 'wx', signal })
    try {
      if (signal.aborted) return reject('cancelled')
      await link(temp, v.out)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      if ((await readFile(v.out, 'utf8')) !== JSON.stringify(result.value)) return reject('conflict')
    } finally {
      await unlink(temp)
    }
    return ok(result.value.stamp)
  } catch {
    return reject(signal.aborted ? 'cancelled' : 'input')
  }
}

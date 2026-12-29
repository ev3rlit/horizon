// Local evaluator tool. Only opaque, randomized pair IDs and media paths may leave
// the evaluator. Never put a side key, a catalog label or an origin into the packet.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, constants, realpathSync } from 'node:fs'
import { join, resolve, extname, relative, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { gradeMaterialVotes } from '@everlight/rendering/material'
import { candidate, families, fileHash } from './acceptance.mjs'
const media = ['webgpuStill', 'webgpuMotion', 'webgl2Still', 'webgl2Motion']
const label = z.string().trim().min(1)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const side = z.strictObject(
  Object.fromEntries(media.map((name) => [name, z.strictObject({ file: label, digest })])),
)
const entry = z.strictObject({ family: z.enum(families), reference: side, generated: side })
const panel = z.strictObject({
  candidate: z.literal(candidate),
  seed: label,
  reviewers: z
    .array(z.strictObject({ reviewer: label, author: z.boolean(), usedForTuning: z.boolean() }))
    .min(1),
  materials: z.array(entry).length(families.length),
})
const response = z.strictObject({
  id: digest,
  choice: z.enum(['left', 'equal', 'right']),
  seen: z.array(z.enum(media)),
  reviewer: digest,
})
const key = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
export function blindControl(spec) {
  const { seed, reviewers, materials } = panel.parse(spec)
  assert.equal(new Set(materials.map((r) => r.family)).size, families.length)
  assert.equal(new Set(reviewers.map((r) => r.reviewer)).size, reviewers.length)
  const mapping = new Map(),
    sources = new Map()
  for (const pair of materials) {
    for (const name of media) {
      const a = pair.generated[name],
        b = pair.reference[name]
      const allowed = name.endsWith('Motion') ? ['.mp4', '.webm'] : ['.png', '.jpg', '.jpeg', '.webp']
      assert.ok(
        allowed.includes(extname(a.file).toLowerCase()) && extname(a.file) === extname(b.file),
        'Unmatched presentation formats',
      )
      assert.notEqual(a.digest, b.digest, 'Identical baseline and candidate bytes')
    }
  }
  const stimulus = key(
    materials.map((pair) => [
      pair.family,
      ...media.flatMap((k) => [pair.reference[k].digest, pair.generated[k].digest]),
    ]),
  )
  const packets = reviewers
    .filter((r) => !r.author && !r.usedForTuning)
    .map((person) => {
      const reviewer = key(seed, candidate, stimulus, person.reviewer)
      const trials = materials
        .map((pair) => {
          const id = key(reviewer, pair.family, 'order')
          const flip = parseInt(key(seed, id, 'side').slice(-2), 16) % 2 === 1
          const visible = (which) =>
            Object.fromEntries(
              media.map((name) => {
                const file = pair[which][name]
                const path = 'media/' + key(seed, stimulus, file.digest) + extname(file.file)
                sources.set(path, file)
                return [name, path]
              }),
            )
          mapping.set(id, { reviewer, generated: flip ? 'right' : 'left', family: pair.family })
          return {
            id,
            left: visible(flip ? 'reference' : 'generated'),
            right: visible(flip ? 'generated' : 'reference'),
          }
        })
        .sort((a, b) => (a.id < b.id ? -1 : 1))
      return { reviewer, trials }
    })
  function score(votes) {
    const seen = new Set()
    const groups = new Map(families.map((f) => [f, []]))
    for (const raw of votes) {
      const vote = response.parse(raw),
        slot = mapping.get(vote.id)
      assert.ok(slot && slot.reviewer === vote.reviewer, 'Unknown or excluded reviewer or trial')
      assert.ok(!seen.has(vote.id), 'Duplicate vote')
      seen.add(vote.id)
      assert.equal(vote.seen.length, media.length)
      assert.deepEqual(new Set(vote.seen), new Set(media))
      const choice =
        vote.choice === 'equal' ? 'equal' : vote.choice === slot.generated ? 'generated' : 'reference'
      groups.get(slot.family).push({ reviewer: vote.reviewer, choice, still: true, motion: true })
    }
    const reports = Object.fromEntries([...groups].map(([k, v]) => [k, gradeMaterialVotes(v)]))
    const status = ['invalid', 'incomplete', 'fail', 'pass'].find((s) =>
      Object.values(reports).some((r) => r.status === s),
    )
    return { candidate, stimulus, status, excluded: reviewers.length - packets.length, reports }
  }
  return { packets, sources, score }
}

export async function verifyMedia(root, sources) {
  for (const [path, { file, digest }] of sources) {
    const observed = await fileHash(root, file)
    assert.equal(observed, digest, 'Changed stimulus ' + path)
  }
}

export function reviewPage(packet) {
  const html = readFileSync(new URL('blind-review.html', import.meta.url), 'utf8')
  const safe = JSON.stringify(packet).replaceAll('<', '\\u003c')
  assert.ok(html.includes('/*PACKET*/null'))
  return html.replace('/*PACKET*/null', () => safe)
}
export async function exportTrials(spec, root, out) {
  const { packets, sources } = blindControl(spec)
  await verifyMedia(root, sources)
  const rel = relative(realpathSync(root), resolve(out))
  assert.ok(
    rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel),
    'Use a fresh packet directory within the evaluator directory',
  )
  mkdirSync(out)
  mkdirSync(join(out, 'media'))
  for (const [path, { file }] of sources)
    copyFileSync(join(root, file), join(out, path), constants.COPYFILE_EXCL)
  for (const packet of packets) {
    writeFileSync(join(out, packet.reviewer + '.json'), JSON.stringify(packet) + '\n', { flag: 'wx' })
    writeFileSync(join(out, packet.reviewer + '.html'), reviewPage(packet), { flag: 'wx' })
  }
  return { packets: packets.length, contents: sources.size }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, root] = process.argv.slice(2)
  const spec = JSON.parse(readFileSync(join(root, 'blind.json'), 'utf8'))
  if (action === 'export') console.log(await exportTrials(spec, root, join(root, 'packets')))
  else {
    assert.equal(action, 'grade')
    const control = blindControl(spec)
    await verifyMedia(root, control.sources)
    const votes = readFileSync(join(root, 'votes.jsonl'), 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((v) => JSON.parse(v))
    const report = control.score(votes)
    console.log(JSON.stringify(report, null, 2))
    if (report.status !== 'pass') process.exitCode = 1
  }
}

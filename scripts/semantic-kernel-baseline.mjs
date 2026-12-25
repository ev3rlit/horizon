// Reconstruct the pre-milestone tree without changing the current checkout.
// Only test harnesses, local source overlays and installed dependencies are shared.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, copyFile, readFile, rm, symlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, dirname, resolve } from 'node:path'
import assert from 'node:assert/strict'

const commit = '5b2f5e3fdd28214fd2e78f16989e280bfd75993a'
const repo = fileURLToPath(new URL('../', import.meta.url))
const evidence = join(repo, 'docs/measurements/semantic-kernel/reproduction')
const overlay = process.argv[2] && resolve(process.argv[2])
const target = await mkdtemp(join(tmpdir(), 'everlight-baseline-'))
const source = join(target, 'source')
const review = join(target, 'review')
const archive = join(target, 'before.tar')
await mkdir(source)
await mkdir(review)
try {
  execFileSync('git', ['archive', '--format=tar', '-o', archive, commit], { cwd: repo })
  execFileSync('tar', ['-xf', archive, '-C', source])
  const sha = (data) => createHash('sha256').update(data).digest('hex')
  const list = (await readFile(join(evidence, 'manifest.sha256'), 'utf8')).trim().split('\n')
  // The original measurement included local work from outside this milestone.
  // A clean checkout can reproduce the committed base and the four probes.
  const inputs = overlay ? list : list.filter((entry) => entry.includes('  tests/semantic-kernel-'))
  for (const entry of inputs) {
    const [digest, file] = entry.split('  ')
    assert.match(file, /^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/)
    assert.ok(!file.split('/').includes('..'))
    const out = join(source, file)
    if (existsSync(out) && sha(await readFile(out)) === digest) continue
    // The probes import sources by the paths of that commit, so they are kept with the evidence.
    const input = join(overlay || evidence, file)
    assert.equal(sha(await readFile(input)), digest, 'Changed baseline input: ' + file)
    await mkdir(dirname(out), { recursive: true })
    await copyFile(input, out)
  }
  for (const file of ['manifest.sha256', 'probe.mjs', 'recalculate.py'])
    await copyFile(join(evidence, file), join(review, file))
  const data = 'docs/measurements/semantic-kernel/baseline.json'
  await mkdir(dirname(join(source, data)), { recursive: true })
  await copyFile(join(repo, data), join(source, data))
  for (const dep of ['node_modules', 'packages/cli/node_modules', 'packages/editor/node_modules']) {
    const from = join(repo, dep)
    if (existsSync(from)) await symlink(from, join(source, dep), 'dir')
  }
  console.log(JSON.stringify({ commit, originalSnapshot: !!overlay, verified: inputs.length, source, review }))
} catch (error) {
  await rm(target, { recursive: true, force: true })
  throw error
} finally {
  await rm(archive, { force: true })
}

// Local artifact storage only. A freshly generated C1..C6 layer whose bytes
// already exist can use an independent copy-on-write extent. Do not edit the
// V0 files, alter any receipts, replace a live writer, or fall back to linking.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, basename } from 'node:path'
import { createHash } from 'node:crypto'
const root = 'artifacts/virtualized-gi/04'
const log = join(root, 'logs', 'shared-layer-extents.jsonl')
const done = new Map(
  (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []).map(
    (x) => {
      const { file, ino } = JSON.parse(x)
      return [file, ino]
    },
  ),
)
const digests = new Map()
const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
let matching = 0,
  count = 0
for (const label of ['V0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6']) {
  const dir = join(root, label, 'layers')
  if (!fs.existsSync(dir)) continue
  for (const f of fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('-layers.json'))
    .sort()) {
    if (!fs.existsSync(join(dir, f + '.gz'))) continue
    const receipt = JSON.parse(fs.readFileSync(join(dir, f)))
    for (const layer of Object.values(receipt.files)) {
      const { name, sha256: key } = layer
      assert.equal(basename(name), name)
      assert(name.startsWith(f.slice(0, -5) + '-') && /\.(f32|i8|u8)$/.test(name))
      const file = join(dir, name)
      const s = fs.lstatSync(file)
      assert(s.isFile())
      if (!digests.has(key)) {
        digests.set(key, file)
        continue
      }
      if (label === 'V0' || done.get(file) === s.ino) continue
      const src = digests.get(key)
      assert.equal(digest(file), key)
      assert.equal(digest(src), key)
      const tmp = file + '.copy-on-write-' + process.pid
      if (process.platform === 'darwin') {
        execFileSync('/usr/bin/python3', [
          '-c',
          [
            'import ctypes, os, sys',
            'clone = ctypes.CDLL(None, use_errno=True).clonefile',
            'if clone(os.fsencode(sys.argv[1]), os.fsencode(sys.argv[2]), 0) != 0:',
            '    n = ctypes.get_errno()',
            '    raise OSError(n, os.strerror(n))',
          ].join('\n'),
          src,
          tmp,
        ])
      } else {
        fs.copyFileSync(src, tmp, fs.constants.COPYFILE_FICLONE_FORCE | fs.constants.COPYFILE_EXCL)
      }
      assert.equal(digest(tmp), key)
      const t = fs.lstatSync(file)
      assert(t.ino === s.ino && t.mtimeMs === s.mtimeMs && t.size === s.size)
      fs.utimesSync(tmp, s.atime, s.mtime)
      fs.renameSync(tmp, file)
      const ino = fs.lstatSync(file).ino
      assert.notEqual(ino, fs.lstatSync(src).ino)
      fs.appendFileSync(log, JSON.stringify({ file, src, ino, key, bytes: s.size }) + '\n')
      count++
      matching += s.size
    }
  }
}
console.log(count, matching)

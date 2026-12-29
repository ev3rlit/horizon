// Re-bake the fixed local edits through the real sphere worker functions.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { hash, lines, read } from '../improvement/reference.mjs'
import { size, span } from './axes.mjs'
import { devices, batchLength, file, checkSheet, editInput, script } from './axes-proof.mjs'

const [root, probe] = process.argv.slice(2)
assert.ok(root && (!probe || probe === '--probe'))
const controls = lines('../microstructure/selection.jsonl').map(({ id, key, serial }) => {
  const entry = editInput(read(join(root, 'edits', id + '.json')))
  assert.deepEqual([entry.id, entry.key, entry.serial], [id, key, serial])
  return entry
})
assert.equal(controls.length, 608)
assert.equal(new Set(controls.map((v) => v.id)).size, 608)
mkdirSync(join(root, 'axes'), { recursive: true })
const program = fileURLToPath(new URL('./axes-client.mjs', import.meta.url))
for (let pos = 0; pos < (probe ? batchLength : controls.length); pos += batchLength) {
  const index = pos / batchLength
  const group = controls.slice(pos, pos + batchLength)
  for (const api of devices) {
    const out = file(root, api, index)
    if (existsSync(out)) {
      checkSheet(read(out), api, index, group)
      continue
    }
    let build = ''
    const plugins: import('esbuild').Plugin[] = [
      {
        name: 'axis-observer',
        setup(b) {
          b.onEnd((result) => {
            if (result.outputFiles) build = hash(result.outputFiles[0].contents)
          })
        },
      },
    ]
    for (let retry = 0; ; retry++) {
      try {
        const batch = await withGpuPage(
          program,
          async (page, { browser }) => {
            const client = await browser.newBrowserCDPSession()
            const system = await client.send('SystemInfo.getInfo')
            const gpu = system.gpu.devices[0]
            await client.detach()
            const jobs = []
            const started = new Date().toISOString()
            for (const entry of group) {
              const result = await page.evaluate(
                ([input, name]) => (globalThis as any).runEdits(input, name),
                [entry, api],
              )
              jobs.push(result)
            }
            return {
              index,
              api,
              size,
              span,
              script,
              build,
              started,
              jobs,
              browser: browser.version(),
              device: gpu.deviceString,
              driver: gpu.driverVersion,
            }
          },
          { plugins },
        )
        const issues = checkSheet(batch, api, index, group)
        writeFileSync(out + '.partial', JSON.stringify(batch) + '\n')
        renameSync(out + '.partial', out)
        console.log(api, pos + batchLength, 'issues', issues.length, issues.slice(0, 2))
        break
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !/^(GPU lock is held|A GPU test or headless browser is already)/.test(error.message) ||
          retry >= 600
        )
          throw error
        if (retry % 30 === 0) console.log(new Date().toISOString(), error.message)
        await new Promise((done) => setTimeout(done, 4500))
      }
    }
  }
}

// One guarded loopback transport for the frozen grids and subsequent candidates.
// The renderer receives a closed graph, its identity, geometry and a one-use URL only.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, createReadStream } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { hash, read } from './reference.mjs'

const here = fileURLToPath(new URL('./', import.meta.url))
export const gridClient = readFileSync(join(here, 'grid-client.mjs'), 'utf8')
export async function runGrids({
  root,
  dir,
  proc,
  jobs,
  controls = false,
  originals = new Map(),
}: {
  root: string
  dir: string
  proc: string
  jobs: any[]
  controls?: boolean
  originals?: Map<any, any>
}) {
  const worker = join(dir, 'assess.cjs')
  const contents = gridClient
  const batchSize = Number(process.env.GRID_BATCH ?? 32)
  assert.ok(Number.isSafeInteger(batchSize) && batchSize > 0 && batchSize <= 32)
  const count = Number(process.env.GRID_WORKERS ?? 3)
  assert.ok(Number.isInteger(count) && count > 0 && count <= 6)
  const running = new Set<Promise<void>>()
  let fault: Error | undefined
  async function run(work: any, make: (plate: any, sink: any) => Promise<string>) {
    const { record, output } = work
    const job = join(dir, record.id + '.json')
    const filename = join(output, record.id + '.json')
    writeFileSync(job, JSON.stringify(work))
    const child = spawn(process.execPath, [worker, job, proc], {
      stdio: ['pipe', 'inherit', 'inherit'],
      timeout: 240000,
    })
    child.stdin.on('error', () => {})
    const ended = once(child, 'exit')
    try {
      const digests = []
      for (const p of record.plates) {
        assert.equal(child.exitCode, null)
        digests.push(await make(p, child.stdin))
      }
      child.stdin.end()
      const [exit, signal] = await ended
      assert.equal(exit, 0, record.id + ' observer failed ' + signal)
      const result = read(filename)
      assert.deepEqual(
        result.samples.map((s: any) => s.raw),
        digests,
      )
      if (controls && originals.has(record.id)) {
        const ref: any = originals.get(record.id)
        for (const [i, c] of result.samples.entries()) {
          const control = ref.samples[i]
          assert.deepEqual(
            [c.raw, c.emss, c.scores, c.status],
            [control.raw, control.grade.emss, control.grade.scores, control.grade.status],
            record.id,
          )
        }
      }
      writeFileSync(filename, JSON.stringify({ ...result, transfer: 'checked' }) + '\n')
    } catch (error) {
      if (child.exitCode === null) child.kill()
      await ended
      throw error
    }
  }
  async function stream(input: any, sink: any, size: number) {
    const digest = createHash('sha256')
    let sent = 0
    for await (const chunk of input) {
      sent += chunk.length
      assert.ok(!sink.destroyed && sent <= size)
      digest.update(chunk)
      if (!sink.write(chunk)) {
        await new Promise<void>((resolve, reject) => {
          const drained = () => {
            sink.off('close', closed)
            resolve()
          }
          const closed = () => {
            sink.off('drain', drained)
            reject(Error('observer pipe closed'))
          }
          sink.once('drain', drained)
          sink.once('close', closed)
        })
      }
    }
    assert.equal(sent, size)
    return digest.digest('hex')
  }
  if (controls) {
    for (const work of jobs) {
      const { id, width, height } = work.basis
      await run(work, (plate, sink) =>
        stream(
          createReadStream(plate.path ?? join(root, 'native', plate.side, id + '.bin')),
          sink,
          width * height * 64,
        ),
      )
    }
  } else
    for (let start = 0; start < jobs.length; start += batchSize) {
      const batch = jobs.slice(start, start + batchSize)
      const renderBatch = () =>
        withGpuPage(
          { contents, resolveDir: here },
          async (page, { browser, url }) => {
            // Each request must match the exact origin, single-use URL and size expected
            // by the currently running readback. The server never serves data or paths.
            const origin = new URL(url).origin
            const requests = new Map<
              string,
              { sink: any; size: number; end: (result: string) => void }
            >()
            const server = createServer(async (req, res) => {
              const token = req.url ?? ''
              const tx = requests.get(token)
              if (
                !tx ||
                req.method !== 'POST' ||
                req.headers.origin !== origin ||
                Number(req.headers['content-length']) !== tx.size
              ) {
                res.writeHead(403)
                res.end()
                return
              }
              requests.delete(token)
              res.setHeader('Access-Control-Allow-Origin', origin)
              try {
                tx.end(await stream(req, tx.sink, tx.size))
                res.writeHead(204)
              } catch (error) {
                console.error(error)
                res.writeHead(400)
              }
              res.end()
            })
            server.listen(0, '127.0.0.1')
            await once(server, 'listening')
            const endpoint = 'http://127.0.0.1:' + (server.address() as any).port
            try {
              for (const [j, work] of batch.entries()) {
                while (running.size >= count) await Promise.race(running)
                if (fault) throw fault
                const { record } = work
                const { id, width, height, extentM, revision } = record
                if (j % 20 === 0) console.log(new Date().toISOString(), start + j, id)
                Object.assign(record, { browser: browser.version(), script: hash(contents) })
                // Pipe one complete subject in order. Overlap CPU scoring with the next GPU subject only.
                let delivered!: () => void
                const ready = new Promise<void>((resolve) => {
                  delivered = resolve
                })
                let received = 0
                const task = run(work, async (plate, sink) => {
                  const { side, key, digest, backend } = plate
                  const text = readFileSync(
                    plate.path ?? join(root, 'native', side + '-graphs', id + '.json'),
                    'utf8',
                  )
                  assert.equal(hash(text), key)
                  const token = '/' + randomUUID()
                  let result = ''
                  requests.set(token, {
                    size: width * height * 64,
                    sink,
                    end: (value) => {
                      result = value
                    },
                  })
                  const data = {
                    source: JSON.parse(text),
                    width,
                    height,
                    extentM,
                    revision,
                    digest,
                    backend,
                    receiver: endpoint + token,
                  }
                  await page.evaluate((x) => (globalThis as any).bakeGrid(x), data)
                  assert.ok(result && !requests.has(token), 'missing planes')
                  if (++received === record.plates.length) delivered()
                  return result
                })
                  .catch((err) => {
                    fault ??= err
                    delivered()
                  })
                  .finally(() => {
                    running.delete(task)
                  })
                running.add(task)
                await ready
                if (fault) throw fault
              }
              await page.evaluate(() => (globalThis as any).closeBakeGrid())
              await Promise.all(running)
              if (fault) throw fault
            } finally {
              server.closeAllConnections()
              server.close()
              await Promise.allSettled(running)
            }
          },
          { gpu: 'profile' },
        )
      // Wait only for reservations. Never replay a running or failed rendering job.
      const until = Date.now() + 40 * 60_000
      for (let blocked = 0; ; blocked++) {
        try {
          await renderBatch()
          break
        } catch (error) {
          if (
            !(error instanceof Error) ||
            !/^(GPU lock is held|A GPU test or headless browser is already)/.test(error.message) ||
            Date.now() >= until
          )
            throw error
          if (blocked % 80 === 0) console.log(new Date().toISOString(), error.message)
          await new Promise((resolve) => setTimeout(resolve, 600 + (blocked % 7) * 50))
        }
      }
    }
}

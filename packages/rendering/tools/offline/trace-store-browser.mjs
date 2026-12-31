/** A temporary lease of a file-backed film, accessible only inside the capture page. */
async function post(path, body) {
  const response = await fetch('/__trace_tiles__/' + path, { method: 'POST', cache: 'no-store', body })
  if (!response.ok) throw Error(await response.text())
  return response
}
/** Checkpoint at whole-tile boundaries. A pause never returns a partial film. */
export async function runCheckpointed(plan, run, deadline = Infinity) {
  if (plan.region || plan.policy.frames) throw Error('Checkpoints require an independent full frame')
  const {
    key,
    frame: {
      size: [width, height],
    },
    policy: { spp },
  } = plan
  const start = await post('open', JSON.stringify({ key, width, height, spp }))
  const { lease, manifest, checkpoint } = await start.json()
  const stop = Error('Checkpointed')
  const writer = {
    manifest: () => manifest,
    verify: (receipt) => {
      if (receipt !== manifest) throw Error('Checkpoint changed while opening')
    },
    async read(hash) {
      const r = await post('read/' + lease + '/' + hash)
      return new Uint8Array(await r.arrayBuffer())
    },
    async commit(hash, bytes, next, check) {
      const after = JSON.parse(next)
      const id = after.rows.findIndex((r) => r.hash === hash)
      if (id < 0 || after.rows[id].count !== spp) throw Error('Incomplete GPU tile')
      check()
      const reply = await post('commit/' + lease + '/' + id + '/' + hash, bytes)
      const { digest, addedPaths } = await reply.json()
      if (digest !== after.digest) throw Error('Commit mismatch')
      check()
      checkpoint.committedPaths += addedPaths
      checkpoint.committedTiles++
      if (performance.now() >= deadline) throw stop
    },
    close() {},
  }
  try {
    const result = await run({
      store: { wholeTiles: true, open: () => writer },
      resume: manifest !== undefined,
    })
    if (
      checkpoint.committedTiles !== checkpoint.totalTiles ||
      checkpoint.committedPaths !== width * height * spp
    )
      throw Error('Tile ledger mismatch')
    return { result, checkpoint }
  } catch (error) {
    if (error !== stop) throw error
    checkpoint.paused = true
    return { checkpoint }
  } finally {
    await post('close/' + lease)
  }
}

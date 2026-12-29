import { z } from 'zod'
import { pool, type ResourceLease } from '../context/resources.js'
import { releaseOnce } from '../subscription.js'
import type { WorldHost } from '../worlds/views.js'

/** A revision names immutable content within a permission and decoding domain. */
export const assetRevision = z.strictObject({
  scope: z.string().min(1),
  revision: z.string().min(1),
  format: z.string().min(1),
  interpretation: z.string().min(1),
  byteLength: z.int().nonnegative(),
})
export type AssetRevision = Readonly<z.infer<typeof assetRevision>>
export type AuthoringAsset = Readonly<{
  key: AssetRevision
  /** A detached working copy. Applying edits requires a different revision. */
  bytes(): Uint8Array
}>
export type AuthoringAssetsOptions = {
  load(key: AssetRevision, signal: AbortSignal): Promise<Uint8Array>
  authorize?(owner: string, key: AssetRevision): boolean
  maxBytes?: number
}

/** Share immutable revision leases behind isolated world loaders. Pin history with an explicit lease. */
export function createAuthoringAssets(options: AuthoringAssetsOptions) {
  const max = z
    .int()
    .nonnegative()
    .parse(options.maxBytes ?? Number.MAX_SAFE_INTEGER)
  let reserved = 0
  const owners = new Map<string, number>()
  const revisions = pool<AuthoringAsset>({
    async load(_, token, signal) {
      const key = Object.freeze(assetRevision.parse(JSON.parse(token)))
      if (key.byteLength > max - reserved) throw new Error('authoring.assetCapacity')
      reserved += key.byteLength
      const release = releaseOnce(() => {
        reserved -= key.byteLength
      })
      try {
        const data = await options.load(key, signal)
        if (!(data instanceof Uint8Array) || data.byteLength !== key.byteLength)
          throw new Error('authoring.assetLength')
        // Buffer.slice() can alias a Node Buffer. Copy using the typed array constructor.
        const source = new Uint8Array(data)
        return { value: Object.freeze({ key, bytes: () => source.slice() }), release }
      } catch (error) {
        release()
        throw error
      }
    },
  })
  async function acquire(
    owner: string,
    input: AssetRevision,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<ResourceLease<AuthoringAsset>> {
    const key = Object.freeze(assetRevision.parse(input))
    const allowed = () => !!owner && (options.authorize?.(owner, key) ?? true)
    if (!allowed()) throw new Error('authoring.assetDenied')
    const slot = await revisions.acquire({ key: 'revision' }, JSON.stringify(key), signal)
    try {
      if (!allowed() || signal.aborted) throw new Error('authoring.assetDenied')
      owners.set(owner, (owners.get(owner) ?? 0) + 1)
      return {
        value: slot.value,
        release: releaseOnce(() => {
          const count = owners.get(owner)! - 1
          if (count) owners.set(owner, count)
          else owners.delete(owner)
          slot.release()
        }),
      }
    } catch (error) {
      slot.release()
      throw error
    }
  }
  return {
    acquire,
    /** Bind an immutable manifest to one execution. A new revision uses a distinct local asset ID. */
    host(owner: string, bindings: Readonly<Record<string, AssetRevision>>): WorldHost<AuthoringAsset> {
      const manifest = new Map(
        Object.entries(bindings).map(([id, key]) => [id, assetRevision.parse(key)]),
      )
      return {
        async load(id, signal) {
          const key = manifest.get(id)
          if (!key) throw new Error('authoring.assetMissing')
          return acquire(owner, key, signal)
        },
      }
    },
    stats: () => ({ ...revisions.stats(), reserved, owners: Object.fromEntries(owners) }),
  }
}

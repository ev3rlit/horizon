import { sphereSession, bakeSphereMaps, type SphereBakeRequest, type SphereBakeResult } from './bake'

import { bakeOnDevice } from './device'

const session = sphereSession()
// One message per resolution. The client can terminate this worker during a synchronous bake.
self.onmessage = async ({ data }: MessageEvent<SphereBakeRequest>) => {
  try {
    const maps = data.device ? await bakeOnDevice(data, session) : bakeSphereMaps(data, session)
    self.postMessage({ ok: true, maps } satisfies SphereBakeResult, {
      transfer: [
        maps.color.buffer,
        maps.normal.buffer,
        maps.orm.buffer,
        maps.height.buffer,
        ...(maps.elevationM ? [maps.elevationM.buffer] : []),
      ],
    })
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : String(cause)
    self.postMessage({ ok: false, error } satisfies SphereBakeResult)
  }
}

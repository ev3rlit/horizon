import { withGpuLock } from '../gpu-guard.ts'

// Other editor checks share the machine. Wait for admission only. A submitted job
// always retains its own 90 s deadline and is never retried on a device failure.
export async function whenAvailable(run) {
  const deadline = Date.now() + 180000
  for (;;) {
    let acquired = false
    try {
      return await withGpuLock(() => {
        acquired = true
        return run()
      })
    } catch (error) {
      if (
        acquired ||
        Date.now() > deadline ||
        !/^GPU lock is held|^A GPU test or headless browser/.test(error.message)
      )
        throw error
      await new Promise((done) => setTimeout(done, 450))
    }
  }
}

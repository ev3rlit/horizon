import { runTask, task, timeout, using } from '../engine/tasks'
import { err, issue, ok, type Result } from '../engine/result'
import { seconds } from '../engine/chrono/units'
import type { Review, ReviewRequest } from './source-review'

const inspect = task('studio.review', timeout(seconds(12)))
export function review(request: ReviewRequest, signal: AbortSignal) {
  return runTask<Review>(
    inspect,
    {
      mode: 'read',
      run: using(
        () =>
          new Worker(new URL('./review.worker.ts', import.meta.url), {
            type: 'module',
            name: 'declaration-review',
          }),
        (worker) =>
          new Promise<Result<Review>>((resolve) => {
            worker.onmessage = (event: MessageEvent<Review>) => resolve(ok(event.data))
            worker.onerror = (event) => {
              event.preventDefault()
              resolve(err(issue('review.worker', { phase: 'effect', message: event.message })))
            }
            worker.onmessageerror = () => resolve(err(issue('review.message', { phase: 'effect' })))
            worker.postMessage(request)
          }),
        (worker) => worker.terminate(),
      ),
    },
    { signal },
  )
}

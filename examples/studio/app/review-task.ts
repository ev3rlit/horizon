import { runTask, task, timeout, using } from '../../../packages/engine/src/tasks'
import { err, issue, ok, type Result } from '../../../packages/engine/src/result'
import { seconds } from '../../../packages/engine/src/chrono/units'
import type { Review, ReviewRequest } from '../../../works/review'

import type { RowRequest, RowReview } from './inspect-rows'

const inspect = task('studio.review', timeout(seconds(12)))
export function review(request: ReviewRequest, signal: AbortSignal) {
  return runReview<Review>(request, signal)
}
export function reviewInspector(request: RowRequest, signal: AbortSignal) {
  return runReview<RowReview>(request, signal)
}
function runReview<T>(request: ReviewRequest | RowRequest, signal: AbortSignal) {
  return runTask<T>(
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
          new Promise<Result<T>>((resolve) => {
            worker.onmessage = (event: MessageEvent<T>) => resolve(ok(event.data))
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

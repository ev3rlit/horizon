import { reviewSource, type ReviewRequest } from './source-review'
self.onmessage = (event: MessageEvent<ReviewRequest>) => self.postMessage(reviewSource(event.data))

import { reviewSource, type ReviewRequest } from '../../../works/review'
import { reviewRows, type RowRequest } from './inspect-rows'
self.onmessage = ({ data }: MessageEvent<ReviewRequest | RowRequest>) =>
  self.postMessage('tool' in data ? reviewRows(data) : reviewSource(data))

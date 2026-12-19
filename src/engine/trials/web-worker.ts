import { executeTrials } from './index.js'

declare const self: {
  onmessage: (event: { data: unknown }) => void
  postMessage(value: unknown): void
}

self.onmessage = ({ data }) => self.postMessage(executeTrials(data))

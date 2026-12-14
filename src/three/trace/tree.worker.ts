import { buildTree } from './tree'

self.onmessage = ({ data: { vertices, faces } }) => {
  try {
    const tree = buildTree(vertices, faces, 6)
    self.postMessage(tree, { transfer: [vertices.buffer, faces.buffer, tree.nodes.buffer] })
  } catch (e) {
    self.postMessage({ error: (e as Error).message })
  }
}

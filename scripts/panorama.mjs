// Capture only at a fixed time and centre. Each step leaves inspectable
// assets on disk, so the final page can be restyled without six new renders.
await import('./panorama/capture.mjs')
await import('./panorama/stitch.mjs')
await import('./panorama/build.mjs')

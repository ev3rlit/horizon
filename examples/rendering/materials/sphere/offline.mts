/** Build the same example and worker as a self-contained, file://-safe HTML document. */
import { build, type BuildOptions } from 'esbuild'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
const out = process.argv[2] ?? join(root, 'artifacts/catalog/previews')
const settings: BuildOptions = {
  absWorkingDir: root,
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  bundle: true,
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href' },
  write: false,
  format: 'iife',
  legalComments: 'inline',
}
const worker = await build({
  ...settings,
  entryPoints: ['examples/rendering/materials/sphere/worker.ts'],
})
const app = await build({
  ...settings,
  loader: { '.svg': 'dataurl', '.webp': 'dataurl' },
  outfile: 'preview.js',
  stdin: {
    loader: 'tsx',
    resolveDir: root,
    contents: `
    import {createRoot} from 'react-dom/client'
    import MaterialSphere from './packages/editor/src/MaterialSphere'
    const url=URL.createObjectURL(new Blob([${JSON.stringify(worker.outputFiles[0].text)}],{type:'text/javascript'}))
    const worker=()=>new Worker(url)
    const root=createRoot(document.getElementById("root"))
    root.render(<MaterialSphere worker={worker}/>)
    window.addEventListener('pagehide', e=>{if(!e.persisted){root.unmount();URL.revokeObjectURL(url)}})
  `,
  },
})
const js = app.outputFiles.find((f) => f.path.endsWith('.js'))!.text.replace(/<\/script/gi, '<\\/script')
const css = app.outputFiles.find((f) => f.path.endsWith('.css'))!.text
const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:">
<title>Everlight · 재질 미리보기</title>
<style>body{background:#17191c;color:#eceff2;margin:0}${css}</style>
</head>
<body><div id="root"></div><script>${js}</script></body>
</html>`
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'sphere.html'), html)
console.log('sphere.html', Buffer.byteLength(html), 'bytes')

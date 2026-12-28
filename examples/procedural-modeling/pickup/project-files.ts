import {
  packModelProject,
  projectLimits,
  readModelProject,
  readProjectImports,
} from '../../../packages/engine/src/modeling/project-source'
import { request, type ProjectHost, type Snapshot } from '../../../packages/editor/src/host/project-host'
import { read } from './parameters'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const encoder = new TextEncoder()
const invalid = () => {
  throw Error('project.yaml과 연결된 JSON·YAML 파일을 확인하세요.')
}

// Only open transitively referenced files inside the user-selected folder.
// We cannot atomically replace the read set using ProjectHost.write, so changes
// stay in the document and can be saved as one independent package.
async function collect(entry: string, fetch: (path: string) => Promise<string>) {
  const files: { path: string; text: string }[] = []
  const paths = new Set([entry])
  let total = 0
  for (const path of paths) {
    const text = await fetch(path)
    if ((total += encoder.encode(text).length) > projectLimits.sourceBytes) invalid()
    const file = { path, text }
    files.push(file)
    for (const dependency of Object.values(read(readProjectImports(file)))) {
      paths.add(dependency)
      if (paths.size > projectLimits.files) invalid()
    }
  }
  return read(packModelProject(read(await readModelProject({ entry, files }))))
}

function entry(files: Map<string, unknown>) {
  const roots = ['project.yaml', 'project.json'].filter((name) => files.has(name))
  if (roots.length !== 1) invalid()
  return roots[0]
}
export async function openSelection(files: File[]) {
  if (files.length === 1 && !files[0].webkitRelativePath && files[0].name.endsWith('.json')) {
    if (files[0].size > projectLimits.packageBytes) invalid()
    return utf8.decode(await files[0].arrayBuffer())
  }
  const incoming = new Map<string, File>()
  for (const file of files) {
    const relative = file.webkitRelativePath
    const path = relative ? relative.slice(relative.indexOf('/') + 1) : file.name
    if (incoming.has(path)) invalid()
    incoming.set(path, file)
  }
  return collect(entry(incoming), async (path) => {
    const file = incoming.get(path)
    if (!file || file.size > projectLimits.fileBytes) return invalid()
    return utf8.decode(await file.arrayBuffer())
  })
}

export async function openNative(host: ProjectHost) {
  const { session } = await request(host, { kind: 'choose' })
  try {
    const files = new Map(
      (await request(host, { kind: 'list', session }))
        .filter((f) => !f.denied && f.kind === 'file')
        .map((f) => [f.path, f]),
    )
    const reads: Snapshot[] = []
    const identities = new Set<string>()
    const text = await collect(entry(files), async (path) => {
      const file = files.get(path)
      if (!file) return invalid()
      const item = await request(host, { kind: 'read', path, session })
      if (
        item.path !== path ||
        identities.has(item.identity) ||
        (file.identity && file.identity !== item.identity)
      )
        invalid()
      identities.add(item.identity)
      reads.push(item)
      return item.text
    })
    for (const stamp of reads) {
      const check = await request(host, { kind: 'read', path: stamp.path, session })
      if (
        check.path !== stamp.path ||
        check.hash !== stamp.hash ||
        check.identity !== stamp.identity ||
        check.text !== stamp.text
      )
        invalid()
    }
    return text
  } finally {
    await request(host, { kind: 'release', session })
  }
}

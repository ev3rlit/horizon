import { z } from 'zod'
import type { Note } from './Annotations'
import { passageSchema, poseSchema, readNote } from './noteSchema'
import { projectWorldSchema } from './session'
import { available } from './workspace'

const viewSchema = z.strictObject({
  location: z.enum(['atrium', 'passage']),
  pose: poseSchema,
  passage: passageSchema,
  mode: z.enum(['screen', 'space']),
  time: z.int().min(0).max(600),
})
export type ReviewView = z.infer<typeof viewSchema>

// A personal notebook belongs to the project's stable document, not its live
// host, device, renderer or shareable desk. Both views of the facility use it.
const notebook = (copy?: string) => {
  if (copy === undefined) return 'everlight.continuous.facility.editor'
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(copy)) throw Error('project.copy')
  return 'everlight.continuous.facility.copy.' + copy
}

export function readView(copy?: string): ReviewView | undefined {
  try {
    const data = localStorage.getItem(notebook(copy) + '.view.v1')
    if (data) return viewSchema.safeParse(JSON.parse(data)).data
  } catch {
    // A denied or damaged preference must not prevent reading the notes.
  }
}

export function rememberView(view: ReviewView, copy?: string) {
  localStorage.setItem(notebook(copy) + '.view.v1', JSON.stringify(view))
}

type Entry = Omit<Note, 'id'>
type Operation<T> = (store: IDBObjectStore, result: (value: T) => void) => void

// Open for one transaction. A save is acknowledged only after commit, including
// any late quota error. A tab never rewrites a stale copy of the whole list.
function transact<T>(
  copy: string | undefined,
  mode: IDBTransactionMode,
  perform: Operation<T>,
  storeName = 'notes',
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(notebook(copy), 1)
    let blocked = false
    request.onupgradeneeded = () => {
      if (copy) return request.transaction!.abort()
      request.result.createObjectStore('notes', { keyPath: 'key', autoIncrement: true })
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(Error('notebook.blocked'))
    }
    request.onsuccess = () => {
      const db = request.result
      try {
        if (blocked) return
        const tx = db.transaction(storeName, mode)
        let result: T
        tx.oncomplete = () => resolve(result)
        tx.onabort = () => reject(tx.error ?? Error('notebook.invalid'))
        try {
          perform(tx.objectStore(storeName), (value) => {
            result = value
          })
        } catch (error) {
          tx.abort()
          throw error
        }
      } catch (error) {
        reject(error)
      } finally {
        // close() lets already-open transactions finish.
        db.close()
      }
    }
  })
}

export function decodeNotes(rows: unknown[], now: number) {
  const notes: Note[] = []
  let skipped = 0
  for (const row of rows) {
    const note =
      row &&
      typeof row === 'object' &&
      'key' in row &&
      Number.isSafeInteger(row.key) &&
      'note' in row &&
      row.note &&
      typeof row.note === 'object'
        ? readNote({ ...row.note, id: 'f' + row.key })
        : undefined
    if (!note) skipped++
    else if (available(note, now)) notes.push(note)
  }
  return { notes, skipped }
}

export function loadNotes(copy?: string) {
  return transact<ReturnType<typeof decodeNotes>>(copy, 'readonly', (store, finish) => {
    const read = store.getAll()
    read.onsuccess = () => finish(decodeNotes(read.result, Date.now()))
  })
}

export function addNote(note: Entry, copy?: string) {
  return transact<Note>(copy, 'readwrite', (store, finish) => {
    const insert = store.add({ note })
    insert.onsuccess = () => {
      const saved = readNote({ ...note, id: 'f' + insert.result })
      if (saved) finish(saved)
      else store.transaction.abort()
    }
  })
}

export function removeNote(note: Note, copy?: string) {
  return transact<void>(copy, 'readwrite', (store, finish) => {
    const deletion = store.delete(Number(note.id.slice(1)))
    deletion.onsuccess = () => finish()
  })
}

// Existing local copies keep their own notes and original scene. Never create
// a copy from a URL or fall back to personal data when a copy is missing.
const storedCopy = z.strictObject({
  kind: z.literal('everlight.continuous.project'),
  version: z.literal(1),
  scene: z.literal('facility'),
  world: projectWorldSchema,
  view: viewSchema,
})

export function loadCopy(copy: string) {
  return transact<z.infer<typeof storedCopy>>(
    copy,
    'readonly',
    (store, finish) => {
      const read = store.get('header')
      read.onsuccess = () => {
        const header = storedCopy.safeParse(read.result)
        if (header.success) finish(header.data)
        else store.transaction.abort()
      }
    },
    'project',
  )
}

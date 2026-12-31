import type { Id, Consumer, Form, Pair } from '../types'
import type { FrameInputs } from '../../integration/binding'
import type { GroupHooks, SubmissionReceipt } from '../../integration/group'
import type { ViewOptions, HostModule, HostContext } from '../../host/types'
import type { RenderWorld } from '../../scene/types'
import type { Result, EngineIssue } from '../../engine'
export type SourceVersion = Readonly<{ key: Id; revision: number; manifest: string }>
export type Publication = Readonly<{
  world: Id
  lineage: Id
  snapshot: string
  stamp: FrameInputs['stamp']
  sources: readonly SourceVersion[]
}>
export type Cell = readonly [level: number, x: number, z: number]
export type Part =
  | 'directory'
  | 'placements'
  | 'mesh'
  | 'proxy'
  | 'brick'
  | 'views'
  | 'height'
  | 'coverage'
  | 'moments'
  | 'samples'
export type Page = Readonly<{
  source: SourceVersion
  part: Part
  address: string
  bake: string
  bytes: number
  decodedBytes: number
  digest: string
}>
export type Deposit = Readonly<{
  request: number
  generation: number
  page: Page
  data: Uint8Array
}>
export type Provider = Readonly<{
  source: SourceVersion
  roots: readonly Page[]
  read(page: Page, abort: AbortSignal): Promise<Uint8Array>
}>
export type Eye = Readonly<{
  id: Id
  kind: Consumer
  camera: ViewOptions['camera']
  size: Pair
  cut: boolean
  previous: number | null
}>
export type Request = Readonly<{
  seq: number
  publication: Publication
  deviceGeneration: number
  time: number
  delta: number
  eyes: readonly Eye[]
}>
export type Ref = Readonly<{ batch: number; slot: number; generation: number }>
export type Draw = Readonly<{
  owner: Id
  node: string
  form: Form
  ref: Ref
  pages: readonly Page[]
  error: readonly [px: number, areaDelta: number, lightDelta: number]
  status: 'exact' | 'bounded' | 'overLimit'
}>
export type Demand = Readonly<{ page: Page; users: readonly Id[]; rank: number }>
export type HierarchyMetrics = Readonly<{
  original: number
  visited: number
  represented: number
  aggregate: number
  occluded: number
}>
export type Choice = Readonly<{
  hierarchy?: HierarchyMetrics
  frontier?: readonly import('./selection').Frontier[]
  view: Id
  draws: readonly Draw[]
  needs: readonly Demand[]
  omitted: readonly { node: string; reason: 'outside' | 'occluded' }[]
}>
export type FarLimits = Readonly<{
  totalBytes: number
  cacheBytes: number
  workBytes: number
  hostBytes: number
  encodedBytes: number
  flightBytes: number
  uploadBytes: number
  reads: number
}>
export type Lease = Readonly<{
  id: number
  request: Request
  choices: readonly Choice[]
  deviceGeneration: number
  planHash: string
}>

/** A provider may decode a compressed blob or check its directory against its own schema. */
export type PagePipeline = Readonly<{
  /** Opt into completion-backed residency instead of legacy host-only stage callbacks.
   * The grant scope and generation must match the publication owner. */
  residency?: Readonly<{
    owner: import('../../representation/residency').Residency
    grant: import('../../engine').observation.Grant
    at: number
  }>
  decode?(page: Page, encoded: Uint8Array): Uint8Array
  /** Stage a range in inactive storage. A page becomes selectable only after all ranges succeed. */
  stage?(page: Page, offset: number, bytes: Uint8Array): void
  release?(page: Page): void
}>
export type Lookup = (page: Page) => Uint8Array | undefined
export type FarRead = (context: HostContext) => Readonly<{
  lease: Lease
  choice: Choice
  lookup: Lookup
  requireOutput?(part: Part): void
  feedback?(pages: readonly Page[]): void
}>
export type SessionOptions = PagePipeline &
  Readonly<{
    select?(request: Request, world: RenderWorld, lookup: Lookup): readonly Choice[]
    module?(read: FarRead): HostModule
    /** Publish only the history of an accepted color view. */
    accepted?(request: Request, view: string): void
    /** Reservations outside the graph pool. Cached pages are counted separately. */
    reserve?(
      request: Request,
      choices: readonly Choice[],
    ): Readonly<{ workBytes: number; hostBytes: number }>
  }>
export type CacheStats = Readonly<{
  cacheBytes: number
  hostBytes: number
  flightBytes: number
  encodedBytes: number
  activeReads: number
  resident: number
  pinned: number
  stale: number
  failed: number
  evicted: number
  transferred: number
  /** Physical bytes for the entire current boundary, including packed draw data and other views. */
  transfer?: Readonly<{ sequence: number; sent: number; direct: number; uploadBytes: number }>
  readCount: number
  peakBytes: number
  lastError?: EngineIssue
}>
export type SessionStats = CacheStats &
  Readonly<{
    accepted: number
    retired: number
    held: number
    lastFailure?: EngineIssue
  }>
export type FarReport = Readonly<{
  publication: Publication
  sequence: number
  view: string
  deviceGeneration: number
  submission: number
  selection: Choice
  counts: Partial<HierarchyMetrics> &
    Readonly<{
      draws: number
      pages: number
      requests: number
      omitted: number
      directVisible: null
    }>
  bytes: CacheStats
  fallback: readonly string[]
  violations: readonly string[]
}>
export type Session = Readonly<{
  module: HostModule
  hooks: GroupHooks
  read: FarRead
  stats(): SessionStats
  previous(view: Id): number | null
  /** Waits for currently scheduled I/O only. Publication stays at prepare boundaries. */
  flush(): Promise<void>
  replace(provider: Provider): Result<void>
  prepare(request: Request, world: RenderWorld): Result<Lease>
  adopt(id: number, receipt: SubmissionReceipt): Result<void>
  abort(id: number, reason: 'unsubmitted' | 'unknown' | 'lost'): void
  retire(generation: number, submission: number): Result<void>
  /** Capture a submission boundary before awaiting idle, even during recovery from unknown submission. */
  complete(): Promise<Result<void>>
  dispose(): void
}>

import { hostTemplate } from './foundation'
import { type Instances } from './definition'
import type { IntentArguments, DelegationReview } from 'everlight-engine/interface'
import type { Result } from '../../../engine/src/result'

export const planPanel = hostTemplate({
  id: 'plan-review',
  version: 1,
  renderer: 'plan-review',
  title: '계획 검토',
  size: [480, 610],
  commands: ['dock', 'duplicate', 'close', 'inspect', 'edit', 'approve', 'execute'],
  capabilities: ['read', 'edit', 'run'],
})

type Values = IntentArguments['arguments']
type Amounts = Record<string, number>
// Only a role-specific projection may enter the inspector. The workspace
// document stores the panel's placement, never its review or a host handle.
export interface PlanSource {
  title: string
  fields: Record<string, { label: string; options?: string[] }>
  read():
    | {
        intent: IntentArguments & { id: string }
        editable: readonly string[]
        actor: string
        delegate: string
        expiresUs: number
        remaining: number
        reserved: Amounts
        spent: Amounts
        review?: DelegationReview
        approved: boolean
        orders: {
          id: string
          revision: number
          step: string
          expected: string[]
          actual?: string[]
          status: string
        }[]
      }
    | undefined
  edit(change: { revision: number; replace: Values }): Result<IntentArguments>
  approve(review: DelegationReview): boolean
  execute?(review: DelegationReview): Promise<string>
}

type Review = ReturnType<PlanSource['read']>

/** Keep a local draft against an explicit owner revision across layout changes. */
export class PlanDraft {
  private base: Review
  private values: Values = {}
  private disposed = false
  constructor(private source: PlanSource) {
    this.refresh()
  }
  get title() {
    return this.source.title
  }
  get executable() {
    return !!this.source.execute
  }
  refresh() {
    this.base = this.disposed ? undefined : this.source.read()
    this.values = {}
  }
  dispose() {
    this.disposed = true
    this.refresh()
  }
  view() {
    if (this.disposed) return
    const current = this.source.read()
    const base = this.base
    if (!current || !base || base.intent.id !== current.intent.id) return
    const stale =
      base.intent.revision !== current.intent.revision ||
      base.review?.generation !== current.review?.generation ||
      base.review?.planRevision !== current.review?.planRevision ||
      base.review?.approval !== current.review?.approval
    const fields = Object.entries(current.intent.arguments).map(([key, value]) => {
      const editable = current.editable.includes(key)
      const draft = editable && Object.hasOwn(this.values, key) ? this.values[key] : value
      return { key, value, draft, editable, ...this.source.fields[key] }
    })
    return { ...current, fields, stale, changed: fields.filter((f) => f.value !== f.draft) }
  }
  change(key: string, value: Values[string]) {
    const view = this.view()
    const field = view?.fields.find((f) => f.key === key)
    if (!field?.editable || view?.stale || typeof value !== typeof field.value) return false
    this.values = { ...this.values, [key]: value }
    return true
  }
  apply() {
    const view = this.view()
    if (!view || view.stale || !this.base) return false
    const result = this.source.edit({ revision: this.base.intent.revision, replace: this.values })
    if (result.ok) this.refresh()
    return result.ok
  }
  approve() {
    const view = this.view()
    const review = this.base?.review
    if (!view || view.stale || view.changed.length || !review || view.approved) return false
    const accepted = this.source.approve(review)
    if (accepted) this.refresh()
    return accepted
  }
  async execute() {
    const view = this.view()
    if (
      !view?.approved ||
      view.stale ||
      view.changed.length ||
      !this.base?.review ||
      !this.source.execute
    )
      return 'denied'
    const status = await this.source.execute(this.base.review)
    this.refresh()
    return status
  }
}

type Workspace = { sources: PlanSource[]; close(): void }
const workspaces = new WeakMap<Instances, { session: Workspace; panels: Map<string, PlanDraft[]> }>()

/** Share one live owner among panels, never among independent editor sessions. */
export function planDrafts(instances: Instances, id: string, open: () => Workspace) {
  let group = workspaces.get(instances)
  if (!group) {
    group = { session: open(), panels: new Map() }
    workspaces.set(instances, group)
    // Closing or duplicating a view must never replenish the grant.
    const session = group.session
    instances.own(':plan-review', () => {
      workspaces.delete(instances)
      session.close()
    })
  }
  const { session, panels } = group
  const current = panels.get(id)
  if (current) return current
  const drafts = session.sources.map((source) => new PlanDraft(source))
  panels.set(id, drafts)
  instances.own(id, () => {
    for (const draft of drafts) draft.dispose()
    panels.delete(id)
  })
  return drafts
}

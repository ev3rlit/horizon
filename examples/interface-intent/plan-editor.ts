import {
  createDelegationHost,
  type DelegationHost,
  type DelegationPolicy,
  type DelegationReview,
  type IntentArguments,
} from '../../packages/engine/src/interface/index.js'
import { openCounter } from './shop-network.js'
import { executePurchase, inspectPurchase, shopGrant } from './shop-grant.js'

const regions = ['west-coast', 'east-coast']

/** Bind independent authoring rights to two collaborators in the coastal city example. */
export function openCoastPlan() {
  const policy: DelegationPolicy = {
    publicId: crypto.randomUUID(),
    lineage: crypto.randomUUID(),
    grant: 'coast',
    owner: 'Ada',
    delegate: 'helper',
    actor: 'Ada',
    generation: 1,
    clock: 'city',
    startUs: 0,
    expiresUs: 900_000,
    throughUs: 1_000_000,
    definition: 'settle@1',
    intent: {
      id: 'I-coast',
      revision: 3,
      arguments: { targetRegion: regions[0], entityBudget: 10_000 },
    },
    rules: 'city@1',
    mode: 'fixed',
    limits: { entities: 10_000 },
    requests: 1,
    replacements: 0,
    access: {
      Ada: { read: true, edit: ['targetRegion', 'entityBudget'] },
      helper: { read: true, edit: ['entityBudget'], execute: true },
      advisor: { read: true, edit: [] },
    },
    generate({ arguments: args }) {
      const value = Math.min(8420, Number(args.entityBudget))
      return [
        {
          id: 'City',
          step: 'build',
          replacements: [],
          candidates: [
            {
              action: 'build',
              version: 1,
              target: String(args.targetRegion),
              value,
              effects: ['entities.create'],
              limits: { entities: value },
              requires: [],
            },
          ],
        },
      ]
    },
    validate({ arguments: { targetRegion, entityBudget } }) {
      return (
        typeof targetRegion === 'string' &&
        regions.includes(targetRegion) &&
        typeof entityBudget === 'number' &&
        Number.isSafeInteger(entityBudget) &&
        entityBudget > 0 &&
        entityBudget <= 10_000
      )
    },
    budget: (intent) => ({ entities: Number(intent.arguments.entityBudget) }),
    inspect: (step) => ({
      allowed: true,
      available: true,
      satisfied: false,
      timeUs: 0,
      cost: { entities: step.value },
    }),
  }
  const host = createDelegationHost(policy)
  return {
    host,
    source: {
      ...ownerView(host, policy, 'City'),
      title: '해안 도시',
      fields: {
        targetRegion: { label: '해안 영역', options: [...regions] },
        entityBudget: { label: '엔티티 한도' },
      },
    },
  }
}

/** Project only the fields in the authenticated owner's review. Never give the panel a private host. */
function ownerView(host: DelegationHost, policy: DelegationPolicy, plan: string) {
  const { owner, actor, delegate, expiresUs, requests } = policy
  return {
    read() {
      const intent = host.intent(owner)
      if (!intent) return
      const state = host.read()
      const current = state.plans.find((p) => p.id === plan)
      return {
        intent,
        editable: policy.access[owner].edit,
        actor,
        delegate,
        expiresUs,
        remaining: requests - state.requests,
        reserved: state.reserved,
        spent: state.spent,
        review: host.review(owner, plan),
        approved: !!current?.approved && !current.closed && !state.revoked,
        orders: state.orders.map((order) => ({
          id: order.id,
          revision: order.review.revision,
          step: order.review.step,
          expected: order.review.selected.effects,
          actual: order.status === 'applied' ? order.evidence?.effects : undefined,
          status: order.status,
        })),
      }
    },
    edit: (change: { revision: number; replace: IntentArguments['arguments'] }) =>
      host.edit(owner, change),
    approve: (review: DelegationReview) => host.approve(owner, review),
  }
}

/** Connect Ada's panel and the helper to the same live Counter and reviewed order. */
export function openPurchasePlan() {
  const counter = openCounter()
  const policy = shopGrant(inspectPurchase(counter))
  const host = createDelegationHost(policy)
  const source = {
    ...ownerView(host, policy, 'P2'),
    title: '물품 구매',
    fields: { quantity: { label: '목표 수량' } },
    async execute(review: DelegationReview) {
      const result = host.submit(policy.delegate, 'R1', review)
      if (result !== 'accepted') return result
      return host.commit(policy.delegate, 'R1', (order, cost) => executePurchase(counter, order, cost))
    },
  }
  return { host, source, counter }
}

/** Create isolated local examples for the editor without any external payment or game access. */
export function openPlanExamples() {
  const coast = openCoastPlan()
  const purchase = openPurchasePlan()
  return { sources: [coast.source, purchase.source], close: () => purchase.counter.close() }
}

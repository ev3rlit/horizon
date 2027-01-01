// Compose two independent decisions. "pass" applies only to declared requirements.
// The host never edits a graph, chooses a material, or treats a missing review as approval.
import { evaluate, evaluationSchema } from 'everlight-engine/observation/analysis'
import { checkStructure } from './structure.mjs'

export function review(reference, candidate, policy, observations = {}) {
  const structure = checkStructure(reference, candidate)
  const rules = policy == null ? null : evaluationSchema.parse(policy)
  const protection = rules?.checks.some((x) => x.required)
    ? evaluate(rules, observations)
    : { status: 'need', reason: 'requiredChecks', checks: [] }
  const status = [structure.status, protection.status]
  return {
    status: status.includes('fail') ? 'fail' : status.includes('need') ? 'need' : 'pass',
    structure,
    protection,
  }
}

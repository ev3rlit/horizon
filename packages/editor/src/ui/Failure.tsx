import type { EngineIssue } from '../../../../src/engine/result'
export function Failure({ error }: { error: EngineIssue }) {
  return (
    <div className="error issue-box" role="alert">
      {error.message && <span>{error.message}</span>}
      <code>
        {error.code} · {error.path.join('.')}
      </code>
    </div>
  )
}

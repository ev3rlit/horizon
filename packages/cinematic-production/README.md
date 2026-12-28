# Everlight Engine

# **Declarative by Design.**

# **Composable by Nature.**

# **Data-Driven by Definition.**

# **Data-Oriented by Execution.**

# **AI-Native by Architecture.**

**An engine that turns imagination into game worlds.**

## Engine Philosophy

> We are rethinking how we express games.
>
> **Learning a few simple concepts should let us create countless worlds.**
>
> We measure the engine’s progress by the variety of worlds we can express through new combinations of those same concepts.
>
> Every feature must be expressible as a declaration.
>
> Every declaration must be composable.
>
> Every composition must be usable as a feature in its own right.
>
> Every feature must be reusable as a library.
>
> Every library must expand what the engine can express.
>
> When a feature resists declarative expression, we stay with the problem. We revisit what the feature means and discover the concepts and composition rules we need to express it.
>
> Developers and AI should be free to focus on imagination and creativity without getting lost in implementation details.
>
> Every game we build should improve the engine. As the engine evolves, we should be able to express more complex and beautiful worlds at lower cost.

## Core Paradigms

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

Declarative programming and functional composition guide every design decision. We draw on other paradigms as needed.

**Object-oriented programming is optional. Composition is essential.**

## @everlight/cinematic-production

Install this package with the matching `everlight-engine` peer for take recording, timeline editing, data exchange and offline delivery. A game using only the engine camera, observation, sequence or director APIs needs only `everlight-engine`.

- Import `@everlight/cinematic-production` for `createEdits`, `edit`, `inspectEdits`, `record`, `openSource`, `exchange` and linear exposure integration.
- Import `@everlight/cinematic-production/node` in Node for `capture`, `resume` and `verify`. The optional mux step requires FFmpeg.

### Edit and resume

Preview a command with `edit.preview`, then apply it with an ID and the stamp of the base document. Each accepted operation increments the revision. `edit.canUndo` skips cancelled operations. Repeating an identical command returns its original revision. Keep the latest document when acknowledging an old retry.

Bind all five identities before writing any files. Supply content or immutable content digests for each input. Use the exact same edit stamp, including the selected track, in both the job and the identity. Set the edit input to `null` for an unedited job.

```ts
import { outputInputs, resume, type OutputJob, type OutputPorts } from '@everlight/cinematic-production/node'

function deliver(job: OutputJob, port: Omit<OutputPorts, 'inputs'>,
                 source: string, plan: string, assets: string[], renderer: string) {
  const inputs = outputInputs({ source, edit: job.edit ?? null, plan, assets, renderer })
  return resume(job, { ...port, inputs })
}
```

The host must supply truthful identities and pin the actual source, assets and producer for the run. An identity change rejects reuse of the output directory. Verification reads the manifest and independently checks the published frames and audio. File hashes cannot detect a host that changes the renderer while reusing its old identity.

The local CLI consumes a single baked linear track at 24 fps. Pass the same `--input` and optional `--track` to inspect and render. A shot requiring another take must be rendered by a host providing that source.

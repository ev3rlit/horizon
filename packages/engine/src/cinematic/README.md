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

## Engine cameras and cinematic sessions

Install `everlight-engine` to evaluate a camera, observe a world, sample a timeline or direct a scene. Each view owns a session. The host supplies read permissions, game commands and display ports. Compilation opens no devices and has no production dependency.

| Public import | Use |
| --- | --- |
| `everlight-engine/camera` | Evaluate and derive a rig with `rig`, declare reusable calls with `defineRig` and `library`, project and unproject, blend, solve clearance and sweep a pose. |
| `everlight-engine/observation` | Pin a grant, fork an isolated provider, compute demand, track leases and affected asset ranges. |
| `everlight-engine/sequence` | Compose clips and lanes. Read values and marker crossings on the same rational grid. |
| `everlight-engine/cinematic` | Read, derive and compile a scene, open independent sessions and inspect their decisions. |
| `everlight-engine/cinematic/director` | Select shots, compose linear frames, deliver cues and manage controller leases. |
| `everlight-engine/cinematic/host` | Reconcile commands with an authoritative game host. |
| `everlight-engine/cinematic/render` | Prepare and submit a pose, accepting it only after the renderer acknowledges it. |
| `everlight-engine/cinematic/data` | Freeze finite JSON, compute canonical digests and share engine results with file producers. |

### Use a camera without a timeline

```ts
import { evaluate, perspective, rig } from 'everlight-engine/camera'

const follow = rig({ mode: 'follow', offset: [0, 1, 4], lens: perspective(Math.PI / 3) })
const left = rig(follow, { offset: [-0.28, 1, 4] })
const frame = evaluate(left, { generation: 1, target: [0, 1, 0] }, { seq: 1, dt: 0, aspect: 16 / 9 })
if (frame.ok) console.log(frame.value.display)
```

For an existing world track, call `fromWorldPose(cameraAt(keys, seconds))` with `cameraAt` from `everlight-engine/core`. This preserves the track's interpolation and converts vertical degrees to radians. A degenerate direction returns a failed result.

### Replace a single camera

Read a scene with `read(document)` or `read(text, 'yaml')`. This function accepts an existing scene and the definitions used by its other cameras.

```ts
import { compile, derive, type Scene } from 'everlight-engine/cinematic'
import { defineRig, library, type Definition } from 'everlight-engine/camera'

function leftShoulder(scene: Scene, presets: readonly Definition[], placement: string) {
  const left = defineRig('leftShoulder', {
    mode: 'follow', offset: [-0.28, 0.12, 4], verticalRad: Math.PI / 3, damping: 0.15,
  })
  const changed = derive(scene, placement, left)
  if (!changed.ok) return changed
  return compile(changed.value, library(presets, left))
}
```

Use `heightM` instead of `verticalRad` for orthographic projection. For a scene with asset references, supply `{ base, assets, select }` as the third argument of `compile`. The plan records the selected content digests and dependency spans. Inspect `plan.inspect(frame)` for the section, rig and source path.

A rail uses world coordinates and linear progress by default. Set `pathSpace: 'target'` for points measured from the moving socket in world axes, and `pathEase: 'smoothstep'` to bring relative path velocity to zero at each endpoint. Use the following rig's offset at the final point and the same target motion on both sides to continue a tracking shot. The [moving rail test](../../../../tests/cinematic/continuity.test.ts) measures both sides of the join.

### Connect a host

1. Issue a revocable `authorize` grant from `everlight-engine/observation` against a host-owned public projection. Restrict fields, generation and tick range at the producer. The grant controls access within the process. The host authenticates callers.
2. Set `scope`, `view`, `use`, the declared `source`, role `contracts` and `producerRate`. For a 60 Hz live producer and 24 fps film use `[60, 1]`. A request carries an increasing `seq`, frame, intent and a sealed projection. The source ID identifies the take. The observation's source specifies its kind.
3. Use `presentation(plan, options, output)` from `everlight-engine/cinematic/render` for a view. The rendering package's `cinematicOutput` adapter accepts a borrowed view and a function that extracts its world, camera and producer time. `toRenderCamera` translates the evaluated pose. Only a matching device receipt accepts the displayed pose. Submission numbers advance within one device generation. Reopen the presentation on device replacement. A failed submission of unknown disposition blocks replay.
4. For a non-display consumer call `plan.open(options)`. Prepare, inspect then commit or discard the exact candidate. Use a committed checkpoint at a higher scope generation to restore a session. A seek begins a new visit, clears initialized feedback edges and suppresses intermediate markers. Use `/sequence.restoreRig` with recorded 120 Hz inputs for history-dependent reconstruction.
5. Route accepted cues through `everlight-engine/cinematic/director` and game actions through `everlight-engine/cinematic/host`. The game is the final authority. A viewer has no game submission capability. Release every session and borrowed output independently.

For a history-dependent camera, pass `readFrame(frame)` in the presentation options. Return a `Result` containing the authorized observation, aspect and any controls from that frame of the same take. The presentation replays closed inputs at 120 Hz and holds velocity inputs between recorded frames. A missing pose history returns `cine.missing`. Historical samples never submit pictures or dispatch game commands. Revoke the grant to invalidate reads. A listener preserves an uncertain occurrence until its disposition is known.

### Verify the public boundary

After building the engine and production archives, run `node tests/cinematic/consumer.mjs` from the repository root. The consumer installs the engine alone, compiles and executes a scene and bundles its browser entry. Only then does it install `@everlight/cinematic-production`. Use `--cli` to check the optional CLI dependency as well.

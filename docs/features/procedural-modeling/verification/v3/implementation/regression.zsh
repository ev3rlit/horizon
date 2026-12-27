#!/bin/zsh
# From the modeling worktree root, Node.js 24.18.0. Only CPU or saved evidence.
set -eu
export TSX_DISABLE_CACHE=1
node --import tsx --test --test-concurrency=3 --test-timeout=240000 tests/composition-skeleton.test.ts packages/rendering/tests/glass.test.ts examples/procedural-modeling/{rally,gallery}/*.test.ts docs/features/procedural-modeling/verification/v3/design/*.test.{mjs,mts} \
 tests/{scene,execution-clock,multi-world-execution,composition-entity-language,testing-calculation,composition-units,composition-writing,composition-local-model,composition-combat-model,composition-rig,composition-rig-review,composition-field-surface,composition-field-batch,composition-plugins,composition-semantics,composition-history,composition-inspector,composition-feature-source,context-transaction,composition-schema-set}.test.ts \
 tests/operation*.test.ts tests/modeling*.test.ts \
 packages/rendering/tests/{field,material,geometry,scene-pack,scene-gltf,scene-meshes,host,integration,source,source-contract,document,model*}.test.ts \
 packages/editor/tests/*.test.ts packages/cli/tests/{language,schema-language,model*}.test.ts \
 examples/foxglove/*.test.ts examples/procedural-modeling/*.test.ts \
 docs/features/procedural-modeling/{authoring,geometry,proposal-v2,p2-*}.probe.mts \
 docs/features/procedural-modeling/verification/*.test.{mjs,mts,ts} \
 docs/features/procedural-modeling/measurements/b03-check.test.mjs

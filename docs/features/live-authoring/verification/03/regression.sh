#!/bin/bash
# Run from the repository root after building the engine.
set -e
node --import tsx --test --test-concurrency=2 tests/live-runtime/*.test.ts packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts tests/interface-mcp.test.mjs \
  tests/multi-world-declaration-{operations,reconcile}.test.ts \
  tests/composition-{functional,game-functions,function-edits,processor-edits,entity-state,snapshot,structural-restore}.test.ts \
  tests/model-project-{source,document}.test.ts examples/procedural-modeling/pickup/{project-edits,project-cache,queue}.test.ts \
  tests/v3-public-review.test.ts tests/world-hosting-{ledger,commands}.test.ts packages/editor/tests/project/save.test.mjs

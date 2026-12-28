#!/bin/sh
# Use a clean, immutable export and the same installed toolchain for both hosts.
set -eu
[ "$#" = 2 ] || { echo 'usage: sh build.sh commit new-directory' >&2; exit 2; }
head=$(git rev-parse --verify "$1^{commit}")
root=$(git rev-parse --show-toplevel)
mkdir -p "$(dirname "$2")"
mkdir "$2"
target=$(cd "$2" && pwd -P)
cd "$root"
git archive "$head" package.json tsconfig.json tsconfig.core.json packages examples src scripts works \
  docs/features/procedural-modeling/verification/v3/design docs/features/spatial-editor/boreal.workspace.json \
  > "$target/source.tar"
tar -xf "$target/source.tar" -C "$target"
ln -s "$root/node_modules" "$target/node_modules"
cd "$target"
npm run build:pickup
npm --prefix packages/editor run build
printf '%s\n' "$head" > revision

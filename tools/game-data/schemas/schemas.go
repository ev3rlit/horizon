// Package schemas embeds editor-facing JSON Schemas published by the CLI.
package schemas

import _ "embed"

// Declaration is the JSON Schema (draft 2020-12) for game-data schema
// declaration files (schema.declaration: json|yaml).
//
//go:embed declaration.schema.json
var Declaration []byte

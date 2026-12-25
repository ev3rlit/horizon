// Validate the published JSON schemas with the Go game-data compiler's
// independent validator. Run from tests/schema-contracts.mjs, never via Zod.
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

type example struct {
	Schema string
	Label  string
	Valid  bool
	Input  any
}

func compile(name, path string) (*jsonschema.Schema, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	doc, err := jsonschema.UnmarshalJSON(f)
	if err != nil {
		return nil, err
	}
	c := jsonschema.NewCompiler()
	id := "https://everlight.invalid/" + name + ".schema.json"
	if err = c.AddResource(id, doc); err != nil {
		return nil, err
	}
	return c.Compile(id)
}
func main() {
	log.SetFlags(0)
	names, err := filepath.Glob("../../docs/schemas/*.schema.json")
	if err != nil {
		log.Fatal(err)
	}
	schemas := make(map[string]*jsonschema.Schema)
	for _, path := range names {
		name := strings.TrimSuffix(filepath.Base(path), ".schema.json")
		compiled, err := compile(name, path)
		if err != nil {
			log.Fatalf("%s: %v", name, err)
		}
		schemas[name] = compiled
	}
	var cases []example
	decoder := json.NewDecoder(os.Stdin)
	decoder.DisallowUnknownFields()
	decoder.UseNumber()
	if err := decoder.Decode(&cases); err != nil {
		log.Fatal(err)
	}
	if len(cases) == 0 {
		log.Fatal("no schema examples")
	}
	accepted, rejected := 0, 0
	for _, row := range cases {
		schema, ok := schemas[row.Schema]
		if !ok {
			log.Fatalf("no schema %s", row.Schema)
		}
		err := schema.Validate(row.Input)
		if (err == nil) != row.Valid {
			log.Fatalf("%s %s: want valid=%v, got %v", row.Schema, row.Label, row.Valid, err)
		}
		if err == nil {
			accepted++
		} else {
			rejected++
		}
	}
	fmt.Printf("%d schemas compiled, %d accepted, %d rejected\n", len(schemas), accepted, rejected)
}

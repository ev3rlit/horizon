// Package everlight adds one output to the original game-data CLI. Schema
// resolution, imports, conversion, validation and relationships stay in Go.
package everlight

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"

	"everfense/game-data/internal/cli"
	"everfense/game-data/internal/data"
)

const usage = "everlight-data bundle --config <game-data.yaml> --output <catalog.json> [--check | --dry-run] [--format text|json]"

type result struct {
	data.Report
	Output string `json:",omitempty"`
	Rows   int
	Change string `json:",omitempty"`
}

func Run(ctx context.Context, args []string, w io.Writer) int {
	if len(args) == 0 || args[0] != "bundle" {
		code := cli.Run(ctx, args, w)
		if len(args) == 0 || slices.Equal(args, []string{"--help"}) {
			fmt.Fprintln(w, usage)
		}
		return code
	}
	flags := flag.NewFlagSet("bundle", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	config := flags.String("config", "", "")
	output := flags.String("output", "", "")
	format := flags.String("format", "text", "")
	check := flags.Bool("check", false, "")
	dry := flags.Bool("dry-run", false, "")
	var res result
	printResult := func(code int) int {
		if *format == "json" {
			if err := json.NewEncoder(w).Encode(res); err != nil {
				return 2
			}
		} else {
			for _, d := range res.Diagnostics {
				location := ""
				if d.Source != nil {
					location = fmt.Sprintf("%s:%d:%d %s", d.Source.File, d.Source.Line, d.Source.Column, d.Source.Path)
				}
				fmt.Fprintf(w, "%s %s %s %s\n", d.Severity, d.Code, location, d.Message)
			}
			if res.Change != "" {
				fmt.Fprintf(w, "%s · %s · %d rows\n", res.Change, res.Output, res.Rows)
			}
		}
		return code
	}
	fail := func(err error) int {
		code := 2
		var invalid *data.DataError
		d := data.Diagnostic{Code: "BUNDLE_ERROR", Severity: "error", Stage: "bundle", Message: err.Error()}
		if errors.As(err, &invalid) {
			code = 1
			d = invalid.Diagnostic
		}
		res.IsValid = false
		res.Diagnostics = append(res.Diagnostics, d)
		return printResult(code)
	}
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Fprintln(w, usage)
			return 0
		}
		return fail(err)
	}
	if *config == "" || *output == "" || flags.NArg() != 0 || (*dry && *check) || (*format != "text" && *format != "json") || filepath.Ext(*output) != ".json" {
		return fail(errors.New(usage))
	}
	res.Output = *output
	p, err := data.LoadProject(ctx, *config, false)
	if err != nil {
		return fail(err)
	}
	mapped := data.Map(ctx, p.Schema, p.Inputs)
	res.Report = mapped.Report
	if !res.IsValid {
		return printResult(1)
	}
	bundle, err := data.ExportEverlight(mapped)
	if err != nil {
		return fail(err)
	}
	res.Rows = len(bundle.Rows)
	content, err := json.MarshalIndent(bundle, "", "  ")
	if err != nil {
		return fail(err)
	}
	content = append(content, '\n')
	if err := ctx.Err(); err != nil {
		return fail(err)
	}
	old, err := os.ReadFile(*output)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return fail(err)
	}
	if bytes.Equal(old, content) {
		res.Change = "unchanged"
		return printResult(0)
	}
	if *check {
		res.Change = "drift"
		return printResult(3)
	}
	if err == nil {
		var header struct{ Format string }
		if json.Unmarshal(old, &header) != nil || header.Format != data.EverlightFormat {
			return fail(errors.New("Everlight가 생성하지 않은 파일을 덮어쓸 수 없습니다"))
		}
	}
	if *dry {
		res.Change = "would-write"
		return printResult(0)
	}
	if err := publish(*output, content); err != nil {
		return fail(err)
	}
	res.Change = "written"
	return printResult(0)
}

func publish(path string, content []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".everlight-data-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(content); err == nil {
		err = f.Chmod(0644)
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

package cli

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"everfense/game-data/internal/data"
	"everfense/game-data/schemas"
)

const help = "game-data unreal protocol | init | schema validate | schema inspect | schema json-schema | validate | generate\n--config <game-data.yaml> --format text|json\ngenerate: --target csharp|unity|go|unreal|all --schema-only (unreal 코드만) --native-input <native.json> (unreal/all native overlay) --go-backend gorm|catalog (기본 gorm, output.goBackend 재정의) --dry-run | --check | --overwrite (같은 내용의 소유 생성 파일도 다시 쓰기)\nvalidate: --scope data|all\nschema inspect: --entity <name>\nschema json-schema: [--output <file>] JSON/YAML 스키마 선언 문법(JSON Schema 2020-12)\ninit: --unity-project <path>\nexit: 0 success, 1 validation, 2 usage/host/I/O, 3 drift"

func Run(ctx context.Context, args []string, w io.Writer) int {
	jsonOutput := slices.Contains(args, "--format") && slices.Contains(args, "json")
	print := func(v any) {
		if jsonOutput {
			enc := json.NewEncoder(w)
			enc.SetIndent("", "  ")
			_ = enc.Encode(v)
			return
		}
		var r *data.Report
		var changes []data.Change
		switch value := v.(type) {
		case data.Report:
			r = &value
		case data.Plan:
			r = &value.Report
			changes = value.Changes
		}
		if r != nil {
			if r.IsValid {
				fmt.Fprintln(w, "검증 성공")
			} else {
				fmt.Fprintln(w, "검증 실패")
			}
			for _, d := range r.Diagnostics {
				location := ""
				if d.Source != nil {
					location = fmt.Sprintf("%s:%d:%d %s", d.Source.File, d.Source.Line, d.Source.Column, d.Source.Path)
				}
				fmt.Fprintf(w, "%s %s %s: %s\n", d.Severity, d.Code, location, d.Message)
			}
			for _, c := range changes {
				fmt.Fprintln(w, c.Kind, c.Path)
			}
			return
		}
		b, _ := json.MarshalIndent(v, "", "  ")
		fmt.Fprintln(w, string(b))
	}
	fail := func(e error) int {
		code := 2
		d := data.Diagnostic{Code: "EXECUTION_ERROR", Severity: "error", Message: e.Error(), Stage: "host"}
		var de *data.DataError
		if errors.As(e, &de) {
			d = de.Diagnostic
			code = 1
		}
		if errors.Is(e, context.Canceled) {
			d.Code = "CANCELLED"
		}
		print(data.Report{IsValid: false, Diagnostics: []data.Diagnostic{d}})
		return code
	}
	if len(args) == 0 || slices.Contains(args, "--help") {
		fmt.Fprintln(w, help)
		return 0
	}
	if len(args) == 1 && args[0] == "--version" {
		fmt.Fprintln(w, "game-data "+data.UnrealGeneratorVersion+" (Go)")
		return 0
	}
	opts := map[string]string{}
	commands := []string{}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if !strings.HasPrefix(a, "--") {
			commands = append(commands, a)
			continue
		}
		if _, ok := opts[a]; ok {
			return fail(fmt.Errorf("중복 옵션: %s", a))
		}
		if a == "--dry-run" || a == "--check" || a == "--overwrite" || a == "--schema-only" {
			opts[a] = "true"
			continue
		}
		if !slices.Contains([]string{"--config", "--format", "--target", "--go-backend", "--scope", "--entity", "--unity-project", "--output", "--package", "--native-input"}, a) || i+1 >= len(args) || strings.HasPrefix(args[i+1], "--") {
			return fail(fmt.Errorf("알 수 없거나 값이 없는 옵션: %s", a))
		}
		i++
		opts[a] = args[i]
	}
	get := func(k, fallback string) string {
		if v, ok := opts[k]; ok {
			return v
		}
		return fallback
	}
	format := get("--format", "text")
	if format != "text" && format != "json" {
		return fail(fmt.Errorf("format은 text 또는 json입니다"))
	}
	jsonOutput = format == "json"
	command := strings.Join(commands, " ")
	if command == "unreal describe" {
		for opt := range opts {
			if opt != "--format" && opt != "--config" {
				return fail(fmt.Errorf("unreal describe에서 사용할 수 없는 옵션: %s", opt))
			}
		}
		p, err := data.LoadProject(ctx, get("--config", "game-data.yaml"), true)
		if err != nil {
			return fail(err)
		}
		packet, r, err := data.DescribeUnreal(p)
		if err != nil {
			return fail(err)
		}
		if !r.IsValid {
			print(r)
			return 1
		}
		print(packet)
		return 0
	}
	if command == "unreal validate-native" {
		for opt := range opts {
			if opt != "--format" && opt != "--config" && opt != "--package" {
				return fail(fmt.Errorf("unreal validate-native에서 사용할 수 없는 옵션: %s", opt))
			}
		}
		if opts["--package"] == "" {
			return fail(fmt.Errorf("--package가 필요합니다"))
		}
		p, err := data.LoadProject(ctx, get("--config", "game-data.yaml"), true)
		if err != nil {
			return fail(err)
		}
		result, err := data.ValidateUnrealNative(ctx, p, opts["--package"])
		if err != nil {
			return fail(err)
		}
		print(result)
		if result.IsValid {
			return 0
		}
		return 1
	}
	if command == "unreal validate-package" {
		for opt := range opts {
			if opt != "--format" && opt != "--package" {
				return fail(fmt.Errorf("unreal validate-package에서 사용할 수 없는 옵션: %s", opt))
			}
		}
		if opts["--package"] == "" {
			return fail(fmt.Errorf("--package가 필요합니다"))
		}
		r, err := data.ValidateUnrealPackage(opts["--package"])
		if err != nil {
			return fail(err)
		}
		print(r)
		if !r.IsValid {
			return 1
		}
		return 0
	}
	if command == "unreal protocol" {
		for opt := range opts {
			if opt != "--format" {
				return fail(fmt.Errorf("unreal protocol에서 사용할 수 없는 옵션: %s", opt))
			}
		}
		print(struct {
			ProtocolVersion  int
			GeneratorVersion string
		}{data.UnrealProtocolVersion, data.UnrealGeneratorVersion})
		return 0
	}
	if !slices.Contains([]string{"init", "schema validate", "schema inspect", "schema json-schema", "validate", "generate"}, command) {
		return fail(fmt.Errorf("알 수 없는 명령: %s", command))
	}
	if command == "schema json-schema" {
		// The grammar does not depend on a project, so no config is read.
		for opt := range opts {
			if opt != "--output" {
				return fail(fmt.Errorf("%s에서 사용할 수 없는 옵션: %s", command, opt))
			}
		}
		if out := opts["--output"]; out != "" {
			if e := os.MkdirAll(filepath.Dir(out), 0755); e != nil {
				return fail(e)
			}
			if e := os.WriteFile(out, schemas.Declaration, 0644); e != nil {
				return fail(e)
			}
			return 0
		}
		_, _ = w.Write(schemas.Declaration)
		return 0
	}
	for opt := range opts {
		allowed := opt == "--config" || opt == "--format" || command == "init" && opt == "--unity-project" || command == "schema inspect" && opt == "--entity" || command == "validate" && opt == "--scope" || command == "generate" && slices.Contains([]string{"--target", "--go-backend", "--check", "--dry-run", "--overwrite", "--schema-only", "--native-input"}, opt)
		if !allowed {
			return fail(fmt.Errorf("%s에서 사용할 수 없는 옵션: %s", command, opt))
		}
	}
	if opts["--check"] != "" && opts["--dry-run"] != "" {
		return fail(fmt.Errorf("dry-run과 check는 함께 사용할 수 없습니다"))
	}
	if opts["--overwrite"] != "" && (opts["--check"] != "" || opts["--dry-run"] != "") {
		return fail(fmt.Errorf("overwrite는 check 또는 dry-run과 함께 사용할 수 없습니다"))
	}
	target := get("--target", "all")
	scope := get("--scope", "all")
	if !slices.Contains([]string{"all", "csharp", "unity", "go", "unreal"}, target) {
		return fail(fmt.Errorf("target은 csharp, unity, go, unreal, all입니다"))
	}
	if backend, ok := opts["--go-backend"]; ok {
		if target != "go" && target != "all" {
			return fail(fmt.Errorf("go-backend는 target go 또는 all에서 사용합니다"))
		}
		if _, e := data.GoBackend(backend); e != nil {
			return fail(e)
		}
	}
	if scope != "all" && scope != "data" {
		return fail(fmt.Errorf("scope는 data 또는 all입니다"))
	}
	config, e := filepath.Abs(get("--config", "game-data.yaml"))
	if e != nil {
		return fail(e)
	}
	if command == "init" {
		if e = initConfig(config, opts["--unity-project"]); e != nil {
			return fail(e)
		}
		print(struct {
			Succeeded bool
			Config    string
		}{true, config})
		return 0
	}
	schemaOnly := strings.HasPrefix(command, "schema ")
	p, e := data.LoadProject(ctx, config, schemaOnly || opts["--schema-only"] != "")
	if e != nil {
		return fail(e)
	}
	if native := opts["--native-input"]; native != "" {
		if (target != "unreal" && target != "all") || opts["--schema-only"] != "" {
			return fail(fmt.Errorf("native-input은 unreal/all 데이터 생성에서 사용합니다"))
		}
		if e = data.AttachUnrealNative(p, native); e != nil {
			return fail(e)
		}
	}
	if backend, ok := opts["--go-backend"]; ok {
		if p.Config.Output.Go == "" {
			return fail(fmt.Errorf("go-backend는 output.go가 필요합니다"))
		}
		p.Config.Output.GoBackend = backend
	}
	if schemaOnly {
		r := data.ValidateSchema(p.Schema)
		if command == "schema inspect" {
			s := *p.Schema
			if name := opts["--entity"]; name != "" {
				obj := s.Get(name)
				if obj == nil {
					return fail(fmt.Errorf("스키마 이름 없음: %s", name))
				}
				s.Objects = []*data.Object{obj}
			}
			print(struct {
				data.Report
				Schema any
			}{r, data.Inspect(&s)})
		} else {
			print(r)
		}
		if r.IsValid {
			return 0
		}
		return 1
	}
	if command == "validate" {
		var r data.Report
		if scope == "data" {
			r = data.Map(ctx, p.Schema, p.Inputs).Report
		} else {
			plan, err := data.Prepare(ctx, p, "all")
			if err != nil {
				return fail(err)
			}
			r = plan.Report
		}
		if e := ctx.Err(); e != nil {
			return fail(e)
		}
		print(r)
		if r.IsValid {
			return 0
		}
		return 1
	}
	plan, e := data.GenerateWithOptions(ctx, p, target, data.GenerateOptions{
		SchemaOnly: opts["--schema-only"] != "", Write: opts["--check"] == "" && opts["--dry-run"] == "", Overwrite: opts["--overwrite"] != "",
	})
	if e != nil {
		return fail(e)
	}
	print(plan)
	if !plan.IsValid {
		return 1
	}
	if opts["--check"] != "" && !plan.IsUpToDate {
		return 3
	}
	return 0
}
func initConfig(path, unity string) error {
	root := filepath.Dir(path)
	if e := os.MkdirAll(root, 0755); e != nil {
		return e
	}
	q := func(s string) string { b, _ := json.Marshal(s); return string(b) }
	text := "schema:\n  assembly: ./Schema.dll\n  declaration: attributes\ninput:\n  include: [./data.yaml]\noutput:\n  csharp: ./Generated/Code\n  namespace: Generated\n  catalog: DataCatalog\nhost:\n  kind: dotnet\n"
	if unity != "" {
		abs, e := filepath.Abs(unity)
		if e != nil {
			return e
		}
		rel, e := filepath.Rel(root, abs)
		if e != nil {
			return e
		}
		rel = filepath.ToSlash(rel)
		text = "schema:\n  assembly: ./Schema.dll\n  declaration: attributes\ninput:\n  include: [" + q(rel+"/Assets/Game/Data/**/*.yaml") + "]\noutput:\n  csharp: " + q(rel+"/Assets/Game/Generated/Code") + "\n  unity: " + q(rel+"/Assets/Game/Generated/Definitions") + "\n  namespace: Generated\n  catalog: DataCatalog\nhost:\n  kind: unity-editor\n  project: " + q(rel) + "\n"
	}
	f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if e != nil {
		return e
	}
	_, e = f.WriteString(text)
	closeErr := f.Close()
	if e != nil {
		return e
	}
	return closeErr
}

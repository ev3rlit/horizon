package data

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const manifestName = ".game-data-manifest.json"

type Change struct{ Kind, Path string }
type Plan struct {
	Report
	Changes                    []Change
	IsUpToDate                 bool
	Succeeded                  bool
	WrittenFiles, DeletedFiles []string
}
type Prepared struct {
	Plan
	Overwrite bool
	Bytes     map[string][]byte
	Deletes   []string
	Original  map[string][]byte
	// Pending journals are transaction metadata, never generated output files.
	PendingOriginal map[string][]byte
}

type GenerateOptions struct {
	SchemaOnly bool
	Write      bool
	Overwrite  bool
}

func Compile(ctx context.Context, code *Code) (Report, error) {
	dir, e := os.MkdirTemp("", "game-data-compile-")
	if e != nil {
		return Report{}, e
	}
	defer os.RemoveAll(dir)
	for name, b := range code.Files {
		if e = os.WriteFile(filepath.Join(dir, name), b, 0644); e != nil {
			return Report{}, e
		}
	}
	if len(code.Verification) > 0 {
		if e = os.WriteFile(filepath.Join(dir, "__EnumBindings.cs"), code.Verification, 0644); e != nil {
			return Report{}, e
		}
	}
	esc := func(s string) string { var b bytes.Buffer; _ = xml.EscapeText(&b, []byte(s)); return b.String() }
	var refs strings.Builder
	for i, path := range code.References {
		fmt.Fprintf(&refs, "<Reference Include=\"Ref%d\"><HintPath>%s</HintPath></Reference>", i, esc(path))
	}
	project := `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.1</TargetFramework><LangVersion>9.0</LangVersion><Nullable>disable</Nullable></PropertyGroup><ItemGroup>` + refs.String() + `</ItemGroup></Project>`
	if e = os.WriteFile(filepath.Join(dir, "Verify.csproj"), []byte(project), 0644); e != nil {
		return Report{}, e
	}
	output, exit, e := run(ctx, 120, dotnet(), []string{"build", filepath.Join(dir, "Verify.csproj"), "--verbosity", "quiet", "--nologo"})
	if e != nil {
		return Report{}, e
	}
	if exit != 0 {
		return report([]Diagnostic{diag("OUTPUT_COMPILE", string(output), "output", nil)}), nil
	}
	return report(nil), nil
}
func run(ctx context.Context, seconds int, executable string, args []string) ([]byte, int, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Duration(seconds)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, executable, args...)
	b, e := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return b, 2, ctx.Err()
	}
	if e != nil {
		var ex *exec.ExitError
		if errors.As(e, &ex) {
			return b, ex.ExitCode(), nil
		}
		return b, 2, e
	}
	return b, 0, nil
}
func Generate(ctx context.Context, p *Project, target string, write bool) (Plan, error) {
	return GenerateWithOptions(ctx, p, target, GenerateOptions{Write: write})
}

// GenerateWithOptions can rewrite unchanged owned output after validation.
func GenerateWithOptions(ctx context.Context, p *Project, target string, options GenerateOptions) (Plan, error) {
	if options.Overwrite && !options.Write {
		return Plan{}, fmt.Errorf("overwrite는 실제 생성에서만 사용합니다")
	}
	roots, err := outputRoots(p, target)
	if err != nil {
		return Plan{}, err
	}
	if options.Write {
		release, err := lockOutputRoots(roots)
		if err != nil {
			return Plan{}, err
		}
		defer release()
	}
	prepared, e := prepareWithOptions(ctx, p, target, options.SchemaOnly)
	if e != nil {
		return Plan{}, e
	}
	if options.Write && prepared.IsValid {
		if e = ctx.Err(); e != nil {
			return Plan{}, e
		}
		if options.Overwrite {
			prepared.enableOverwrite()
		}
		if e = Apply(prepared); e != nil {
			return Plan{}, e
		}
	}
	return prepared.Plan, nil
}

func (p *Prepared) enableOverwrite() {
	p.Overwrite = true
	for _, path := range sortedKeys(p.Bytes) {
		if p.Original[path] != nil && bytes.Equal(p.Bytes[path], p.Original[path]) {
			p.Changes = append(p.Changes, Change{"Overwrite", path})
			p.WrittenFiles = append(p.WrittenFiles, path)
		}
	}
	sort.Slice(p.Changes, func(i, j int) bool { return p.Changes[i].Path < p.Changes[j].Path })
	sort.Strings(p.WrittenFiles)
	p.IsUpToDate = p.IsValid && len(p.Changes) == 0
}
func Prepare(ctx context.Context, p *Project, target string) (*Prepared, error) {
	return prepareWithOptions(ctx, p, target, false)
}
func prepareWithOptions(ctx context.Context, p *Project, target string, schemaOnly bool) (*Prepared, error) {
	if schemaOnly && target != "unreal" {
		return nil, fmt.Errorf("schema-only 생성은 unreal 대상에서 사용합니다")
	}
	if _, err := outputRoots(p, target); err != nil {
		return nil, err
	}
	var d *Mapped
	if schemaOnly {
		d = &Mapped{Report: ValidateSchema(p.Schema), Schema: p.Schema, Rows: map[string][]*Node{}, Sources: []string{}}
	} else {
		inputs := append([]Input(nil), p.Inputs...)
		if p.UnrealNative != nil {
			inputs = append(inputs, p.UnrealNative.Inputs...)
		}
		d = Map(ctx, p.Schema, inputs)
	}
	if e := ctx.Err(); e != nil {
		return nil, e
	}
	out := &Prepared{Plan: Plan{Report: d.Report, Changes: []Change{}, WrittenFiles: []string{}, DeletedFiles: []string{}}, Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if !d.IsValid {
		return out, nil
	}
	// Go is independent of .NET: "go" builds only Go outputs (catalog and/or
	// GORM), "all" adds them when configured.
	goRoots := map[string]map[string][]byte{}
	cfg := p.Config.Output
	if target == "go" || target == "all" && (cfg.Go != "" || cfg.Gorm != "") {
		if cfg.Go == "" && cfg.Gorm == "" {
			return nil, fmt.Errorf("Go 대상은 output.go 또는 output.gorm이 필요합니다")
		}
		pkgs := map[string]map[string][]byte{}
		usesGorm := cfg.Gorm != ""
		if cfg.Go != "" {
			backend, e := GoBackend(cfg.GoBackend)
			if e != nil {
				return nil, e
			}
			var files map[string][]byte
			if backend == "gorm" {
				usesGorm = true
				files, e = GenerateGorm(d, cfg.GoPackage)
			} else {
				files, e = GenerateGo(d, cfg.GoPackage, cfg.Catalog)
			}
			if e != nil {
				return nil, e
			}
			pkgs[cfg.GoPackage+"_"+backend], goRoots[cfg.Go] = files, files
		}
		if cfg.Gorm != "" {
			files, e := GenerateGorm(d, cfg.GormPackage)
			if e != nil {
				return nil, e
			}
			pkgs[cfg.GormPackage+"_gorm"], goRoots[cfg.Gorm] = files, files
		}
		if usesGorm {
			for _, entity := range p.Schema.Entities() {
				for _, idx := range entity.Indexes {
					if idx.Each {
						out.Diagnostics = append(out.Diagnostics, Diagnostic{
							Code: "GORM_INDEX_EACH", Severity: "warning", Stage: "output", Entity: entity.Name,
							Message: fmt.Sprintf("%s.%s: each 인덱스는 JSON 목록이므로 SQL 인덱스를 생성하지 않습니다", entity.Name, idx.Name),
						})
					}
				}
			}
		}
		compiled, e := CompileGo(ctx, pkgs)
		if e != nil {
			return nil, e
		}
		out.Diagnostics = append(out.Diagnostics, compiled.Diagnostics...)
		if !compiled.IsValid {
			out.Report = report(out.Diagnostics)
			return out, nil
		}
	}
	if target == "unreal" || target == "all" && cfg.Unreal != nil {
		roots, compiled, err := GenerateUnreal(ctx, d, p.Config, p.UnrealNative)
		if err != nil {
			return nil, err
		}
		out.Diagnostics = append(out.Diagnostics, compiled.Diagnostics...)
		if !compiled.IsValid {
			out.Report = report(out.Diagnostics)
			return out, nil
		}
		for root, files := range roots {
			if schemaOnly && root == cfg.Unreal.Data {
				continue
			}
			goRoots[root] = files
		}
	}
	if target == "go" || target == "unreal" || target == "all" && cfg.CSharp == "" && cfg.Unity == "" {
		return out.finish(goRoots)
	}
	if p.Config.Output.CSharp == "" {
		return nil, fmt.Errorf("output.csharp가 필요합니다")
	}
	backend, e := CSharpBackend(cfg.CSharpBackend)
	if e != nil {
		return nil, e
	}
	if backend == "sqlite" {
		if target != "csharp" && target != "all" {
			return nil, fmt.Errorf("SQLite 백엔드는 csharp/all 대상을 사용합니다")
		}
		code, database, compiled, err := GenerateSQLite(ctx, d, cfg)
		if err != nil {
			return nil, err
		}
		out.Diagnostics = append(out.Diagnostics, compiled.Diagnostics...)
		if !compiled.IsValid {
			out.Report = report(out.Diagnostics)
			return out, nil
		}
		if err = out.planFiles(cfg.CSharp, code.Files); err != nil {
			return nil, err
		}
		if err = out.planFiles(filepath.Dir(cfg.SQLite), map[string][]byte{filepath.Base(cfg.SQLite): database}); err != nil {
			return nil, err
		}
		return out.finish(goRoots)
	}
	code, e := GenerateCSharp(d, p.Config.Output.Namespace, p.Config.Output.Catalog)
	if e != nil {
		return nil, e
	}
	if p.Schema.RuntimeAssembly == "" {
		runtime := os.Getenv("GAME_DATA_RUNTIME")
		if runtime == "" {
			runtime = filepath.Join(binaryDirectory(), "GameData.Runtime.dll")
		}
		code.References = append(code.References, runtime)
	}
	compiled, e := Compile(ctx, code)
	if e != nil {
		return nil, e
	}
	out.Diagnostics = append(out.Diagnostics, compiled.Diagnostics...)
	if !compiled.IsValid {
		out.Report = report(out.Diagnostics)
		return out, nil
	}
	if target == "unity" || target == "all" && cfg.Unity != "" {
		if p.Config.Host.Kind != "unity-editor" || p.Config.Host.Project == "" || p.Config.Host.Editor == "" || p.Config.Output.Unity == "" {
			return nil, fmt.Errorf("Unity 대상은 host.kind=unity-editor, project, editor, output.unity가 필요합니다")
		}
		assets, e := generateUnity(ctx, p, code)
		if e != nil {
			return nil, e
		}
		out.Diagnostics = append(out.Diagnostics, assets.Diagnostics...)
		if !assets.IsValid {
			out.Report = report(out.Diagnostics)
			return out, nil
		}
		if e = out.planFiles(p.Config.Output.Unity, assets.Files); e != nil {
			return nil, e
		}
	}
	if e = out.planFiles(p.Config.Output.CSharp, code.Files); e != nil {
		return nil, e
	}
	return out.finish(goRoots)
}

// finish plans extra output roots and computes the change list.
func (out *Prepared) finish(roots map[string]map[string][]byte) (*Prepared, error) {
	for _, root := range sortedKeys(roots) {
		if e := out.planFiles(root, roots[root]); e != nil {
			return nil, e
		}
	}
	// Output writers own flat files in each root. Nested roots remain compatible,
	// but a planned file must never also be a directory for another output.
	for path := range out.Bytes {
		for parent := filepath.Dir(path); ; parent = filepath.Dir(parent) {
			if _, exists := out.Bytes[parent]; exists {
				return nil, fmt.Errorf("출력 파일/디렉터리 경로 충돌: %s / %s", parent, path)
			}
			if parent == filepath.Dir(parent) {
				break
			}
		}
	}
	out.Report = report(out.Diagnostics)
	for _, path := range sortedKeys(out.Bytes) {
		if !bytes.Equal(out.Bytes[path], out.Original[path]) || out.Original[path] == nil {
			kind := "Update"
			if out.Original[path] == nil {
				kind = "Create"
			}
			out.Changes = append(out.Changes, Change{kind, path})
			out.WrittenFiles = append(out.WrittenFiles, path)
		}
	}
	sort.Strings(out.Deletes)
	for _, path := range out.Deletes {
		if out.Original[path] != nil {
			out.Changes = append(out.Changes, Change{"Delete", path})
			out.DeletedFiles = append(out.DeletedFiles, path)
		}
	}
	out.IsUpToDate = out.IsValid && len(out.Changes) == 0
	if len(out.PendingOriginal) != 0 {
		for _, path := range sortedKeys(out.PendingOriginal) {
			if out.PendingOriginal[path] != nil {
				out.Changes = append(out.Changes, Change{"Recover", path})
				out.IsUpToDate = false
			}
		}
	}
	out.Succeeded = out.IsValid
	return out, nil
}
func readOptional(path string) ([]byte, error) {
	b, e := os.ReadFile(path)
	if os.IsNotExist(e) {
		return nil, nil
	}
	return b, e
}
func readManifest(root string) (map[string]string, error) {
	b, e := readOptional(filepath.Join(root, manifestName))
	if e != nil {
		return nil, e
	}
	m := map[string]string{}
	if b != nil {
		if e = json.Unmarshal(b, &m); e != nil {
			return nil, e
		}
		if m == nil {
			return nil, fmt.Errorf("잘못된 manifest: null")
		}
	}
	for name := range m {
		if !safeOutputName(name) {
			return nil, fmt.Errorf("잘못된 생성 소유권 manifest: %s", name)
		}
	}
	return m, nil
}
func safeName(name string) bool {
	return name != "" && name != "." && name != ".." && name == filepath.Base(name) && !strings.ContainsAny(name, "\\/")
}
func (p *Prepared) planFiles(root string, files map[string][]byte) error {
	previous, e := readManifest(root)
	if e != nil {
		return e
	}
	previous, pending, e := recoverOutputOwnership(root, previous)
	if e != nil {
		return e
	}
	if p.PendingOriginal == nil {
		p.PendingOriginal = map[string][]byte{}
	}
	p.PendingOriginal[filepath.Join(root, pendingName)] = pending
	manifest := map[string]string{}
	for _, name := range sortedKeys(files) {
		if !safeOutputName(name) {
			return fmt.Errorf("출력 파일 이름 오류: %s", name)
		}
		path := filepath.Join(root, name)
		if _, exists := p.Bytes[path]; exists {
			return fmt.Errorf("출력 경로 중복: %s", path)
		}
		old, e := readOptional(path)
		if e != nil {
			return e
		}
		if old != nil {
			_, owned := previous[name]
			_, ownedCode := previous[strings.TrimSuffix(name, ".meta")]
			if !owned && !(strings.HasSuffix(name, ".meta") && ownedCode) {
				p.Diagnostics = append(p.Diagnostics, diag("OUTPUT_NOT_OWNED", "생성기가 소유하지 않는 기존 파일", "output", source(path)))
				continue
			}
		}
		p.Bytes[path] = files[name]
		p.Original[path] = old
		manifest[name] = stableID(base64.StdEncoding.EncodeToString(files[name]))
	}
	for _, name := range sortedKeys(previous) {
		if _, exists := files[name]; exists {
			continue
		}
		if strings.HasSuffix(name, ".meta") {
			if _, ok := files[strings.TrimSuffix(name, ".meta")]; ok {
				manifest[name] = previous[name]
				continue
			}
		}
		path := filepath.Join(root, name)
		old, e := readOptional(path)
		if e != nil {
			return e
		}
		p.Deletes = append(p.Deletes, path)
		p.Original[path] = old
		// Unity creates sibling metadata after generation. Its ownership follows
		// the generated source even when an older manifest listed only sources.
		if !strings.HasSuffix(name, ".meta") {
			if _, explicit := previous[name+".meta"]; !explicit {
				metaPath := path + ".meta"
				meta, err := readOptional(metaPath)
				if err != nil {
					return err
				}
				if meta != nil {
					p.Deletes = append(p.Deletes, metaPath)
					p.Original[metaPath] = meta
				}
			}
		}
	}
	path := filepath.Join(root, manifestName)
	old, e := readOptional(path)
	if e != nil {
		return e
	}
	b, e := json.MarshalIndent(manifest, "", "  ")
	if e != nil {
		return e
	}
	// JSON object order is not a semantic change. Keep an existing manifest's
	// formatting when its entries are unchanged, avoiding migration-only drift.
	var oldEntries map[string]string
	if old != nil && json.Unmarshal(old, &oldEntries) == nil && len(oldEntries) == len(manifest) {
		same := true
		for name, hash := range manifest {
			if oldEntries[name] != hash {
				same = false
				break
			}
		}
		if same {
			b = old
		}
	}
	p.Bytes[path] = b
	p.Original[path] = old
	return nil
}
func Apply(p *Prepared) error { return applyWith(p, atomicWrite) }

// All output bytes are prepared before the first mutation. The writer argument
// permits a real partial-write failure test, without weakening the production API.
func applyWith(p *Prepared, write func(string, []byte) error) error {
	for _, path := range sortedKeys(p.Original) {
		current, e := readOptional(path)
		if e != nil {
			return e
		}
		old := p.Original[path]
		if (current == nil) != (old == nil) || !bytes.Equal(current, old) {
			return fmt.Errorf("출력이 검증 도중 변경되었습니다: %s", path)
		}
	}
	for _, path := range sortedKeys(p.PendingOriginal) {
		current, e := readOptional(path)
		if e != nil {
			return e
		}
		if !sameFileBytes(current, p.PendingOriginal[path]) {
			return fmt.Errorf("출력 복구 기록이 검증 도중 변경되었습니다: %s", path)
		}
	}
	journalPaths, err := p.publishPending()
	if err != nil {
		return err
	}
	touched := []string{}
	rollback := func(cause error) error {
		errs := []error{cause}
		for i := len(touched) - 1; i >= 0; i-- {
			path := touched[i]
			var e error
			if p.Original[path] == nil {
				e = os.Remove(path)
				if os.IsNotExist(e) {
					e = nil
				}
			} else {
				e = atomicWrite(path, p.Original[path])
			}
			if e != nil {
				errs = append(errs, fmt.Errorf("복원 실패 %s: %w", path, e))
			}
		}
		// Retain the new journal if rollback itself failed. Its before/after
		// states still describe every possible partially restored file.
		if len(errs) == 1 {
			if e := p.restorePending(journalPaths); e != nil {
				errs = append(errs, e)
			}
		}
		return errors.Join(errs...)
	}
	for _, path := range sortedKeys(p.Bytes) {
		if filepath.Base(path) == manifestName {
			continue
		}
		b := p.Bytes[path]
		if !p.Overwrite && p.Original[path] != nil && bytes.Equal(b, p.Original[path]) {
			continue
		}
		if e := os.MkdirAll(filepath.Dir(path), 0755); e != nil {
			return rollback(e)
		}
		touched = append(touched, path)
		if e := write(path, b); e != nil {
			return rollback(e)
		}
	}
	for _, path := range p.Deletes {
		touched = append(touched, path)
		if e := os.Remove(path); e != nil && !os.IsNotExist(e) {
			return rollback(e)
		}
	}
	// Commit ownership only after the files and stale-output deletions finish.
	for _, path := range sortedKeys(p.Bytes) {
		if filepath.Base(path) != manifestName || (!p.Overwrite && sameFileBytes(p.Bytes[path], p.Original[path])) {
			continue
		}
		touched = append(touched, path)
		if e := write(path, p.Bytes[path]); e != nil {
			return rollback(e)
		}
	}
	for _, path := range journalPaths {
		if e := os.Remove(path); e != nil && !os.IsNotExist(e) {
			return fmt.Errorf("출력 반영은 완료됐지만 복구 기록 정리에 실패했습니다; 재실행하세요: %s: %w", path, e)
		}
	}
	return nil
}
func atomicWrite(path string, b []byte) error {
	f, e := os.CreateTemp(filepath.Dir(path), ".game-data-write-")
	if e != nil {
		return e
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if _, e = f.Write(b); e != nil {
		f.Close()
		return e
	}
	if e = f.Chmod(0644); e != nil {
		f.Close()
		return e
	}
	if e = f.Close(); e != nil {
		return e
	}
	return os.Rename(tmp, path)
}

type unityResult struct {
	Report
	Files map[string][]byte
}
type unityResponse struct {
	Succeeded   bool
	Diagnostics []Diagnostic
	Files       []string
}

func generateUnity(ctx context.Context, p *Project, code *Code) (unityResult, error) {
	result := unityResult{Report: report(nil), Files: map[string][]byte{}}
	root := p.Config.Host.Project
	if _, e := os.Stat(filepath.Join(root, "Temp", "UnityLockfile")); e == nil {
		return result, fmt.Errorf("Unity 프로젝트가 사용 중입니다: %s", root)
	}
	stage, e := os.MkdirTemp(filepath.Dir(root), ".game-data-stage-")
	if e != nil {
		return result, e
	}
	defer os.RemoveAll(stage)
	stagePath := func(path string) (string, error) {
		rel, e := filepath.Rel(root, path)
		if e != nil || !strings.HasPrefix(filepath.ToSlash(rel), "Assets/") {
			return "", fmt.Errorf("Unity 출력은 프로젝트 Assets 아래여야 합니다")
		}
		return filepath.Join(stage, rel), nil
	}
	stageCode, e := stagePath(p.Config.Output.CSharp)
	if e != nil {
		return result, e
	}
	stageAssets, e := stagePath(p.Config.Output.Unity)
	if e != nil {
		return result, e
	}
	for _, name := range []string{"Assets", "Packages", "ProjectSettings"} {
		if e = copyTree(filepath.Join(root, name), filepath.Join(stage, name)); e != nil {
			return result, e
		}
	}
	previous, e := readManifest(stageCode)
	if e != nil {
		return result, e
	}
	if e = os.MkdirAll(stageCode, 0755); e != nil {
		return result, e
	}
	for name := range previous {
		if _, ok := code.Files[name]; !ok && !strings.HasSuffix(name, ".meta") {
			if e = os.Remove(filepath.Join(stageCode, name)); e != nil && !os.IsNotExist(e) {
				return result, e
			}
		}
	}
	for name, b := range code.Files {
		if e = os.WriteFile(filepath.Join(stageCode, name), b, 0644); e != nil {
			return result, e
		}
	}
	response := filepath.Join(stage, "response.json")
	relative, _ := filepath.Rel(stage, stageAssets)
	request := struct {
		Assets   []AssetRecord
		Output   string
		Resolver *string
		Response string
	}{code.Assets, filepath.ToSlash(relative), ptr(p.Config.Host.AssetResolver), response}
	b, _ := json.Marshal(request)
	requestPath := filepath.Join(stage, "request.json")
	if e = os.WriteFile(requestPath, b, 0644); e != nil {
		return result, e
	}
	logPath := filepath.Join(stage, "host.log")
	output, exit, e := run(ctx, p.Config.Host.TimeoutSeconds, p.Config.Host.Editor, []string{"-batchmode", "-nographics", "-projectPath", stage, "-executeMethod", "GameData.Unity.AssetHost.Run", "-gameDataRequest", requestPath, "-logFile", logPath})
	if e != nil {
		return result, e
	}
	b, e = os.ReadFile(response)
	if e != nil {
		log, _ := os.ReadFile(logPath)
		if len(log) > 6000 {
			log = log[len(log)-6000:]
		}
		return result, fmt.Errorf("Unity 호스트 응답 없음: exit=%d\n%s\n%s", exit, output, log)
	}
	var r unityResponse
	if e = json.Unmarshal(b, &r); e != nil {
		return result, e
	}
	result.Report = report(r.Diagnostics)
	if !r.Succeeded || exit != 0 {
		if result.IsValid {
			result.Report = report(append(result.Diagnostics, diag("UNITY_FAILED", "Unity 생성 실패", "unity", nil)))
		}
		return result, nil
	}
	for _, name := range sortedKeys(code.Files) {
		meta, e := readOptional(filepath.Join(stageCode, name+".meta"))
		if e != nil {
			return result, e
		}
		if meta != nil {
			code.Files[name+".meta"] = meta
		}
	}
	for _, name := range r.Files {
		if !safeName(name) {
			return result, fmt.Errorf("Unity 응답 경로 오류")
		}
		b, e := os.ReadFile(filepath.Join(stageAssets, name))
		if e != nil {
			return result, e
		}
		result.Files[name] = b
	}
	return result, nil
}
func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, e := filepath.Rel(src, path)
		if e != nil {
			return e
		}
		target := filepath.Join(dst, rel)
		if entry.IsDir() {
			return os.MkdirAll(target, 0755)
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("Unity staging의 심볼릭 링크는 지원하지 않습니다: %s", path)
		}
		in, e := os.Open(path)
		if e != nil {
			return e
		}
		defer in.Close()
		out, e := os.Create(target)
		if e != nil {
			return e
		}
		_, e = io.Copy(out, in)
		closeErr := out.Close()
		if e != nil {
			return e
		}
		return closeErr
	})
}

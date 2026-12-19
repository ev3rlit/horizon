package data

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"go.yaml.in/yaml/v3"
)

type SchemaOptions struct {
	Assembly    string   `yaml:"assembly"`
	Namespace   string   `yaml:"namespace"`
	Declaration string   `yaml:"declaration"`
	Define      string   `yaml:"define"`
	Configure   string   `yaml:"configure"`
	File        string   `yaml:"file"`
	Files       []string `yaml:"files"`
}
type Mapping struct {
	Files         string            `yaml:"files"`
	Entity        string            `yaml:"entity"`
	SchemaVersion int               `yaml:"schemaVersion"`
	Sheets        map[string]string `yaml:"sheets"`
	Tables        map[string]string `yaml:"tables"`
}
type Output struct {
	Unreal           *UnrealOutput `yaml:"unreal"`
	CSharp           string        `yaml:"csharp"`
	CSharpBackend    string        `yaml:"csharpBackend"`
	SQLite           string        `yaml:"sqlite"`
	SQLiteOrmProject string        `yaml:"sqliteOrmProject"`
	Assembly         string        `yaml:"assembly"`
	Unity            string        `yaml:"unity"`
	Go               string        `yaml:"go"`
	GoPackage        string        `yaml:"goPackage"`
	GoBackend        string        `yaml:"goBackend"`
	Gorm             string        `yaml:"gorm"`
	GormPackage      string        `yaml:"gormPackage"`
	Namespace        string        `yaml:"namespace"`
	Catalog          string        `yaml:"catalog"`
}
type Host struct {
	Engine         string `yaml:"engine"`
	Plugin         string `yaml:"plugin"`
	Kind           string `yaml:"kind"`
	Project        string `yaml:"project"`
	Editor         string `yaml:"editor"`
	AssetResolver  string `yaml:"assetResolver"`
	TimeoutSeconds int    `yaml:"timeoutSeconds"`
}
type Config struct {
	sourceRoot string
	sourceFile string
	Schema     SchemaOptions `yaml:"schema"`
	Input      struct {
		Include  []string  `yaml:"include"`
		Exclude  []string  `yaml:"exclude"`
		Mappings []Mapping `yaml:"mappings"`
	} `yaml:"input"`
	Output Output `yaml:"output"`
	Host   Host   `yaml:"host"`
}
type Project struct {
	UnrealNative *UnrealNativeOverlay
	Config       Config
	Schema       *Schema
	Inputs       []Input
}

func resolve(root, p string) string {
	if p == "" {
		return ""
	}
	if filepath.IsAbs(p) {
		return filepath.Clean(p)
	}
	return filepath.Join(root, p)
}
func strictYAML(b []byte, v any) error {
	d := yaml.NewDecoder(bytes.NewReader(b))
	d.KnownFields(true)
	if e := d.Decode(v); e != nil {
		return e
	}
	var extra any
	if e := d.Decode(&extra); e != io.EOF {
		return fmt.Errorf("정확히 하나의 YAML 문서가 필요합니다")
	}
	return nil
}
func decodeJSON(b []byte, v any) error {
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	d.DisallowUnknownFields()
	return d.Decode(v)
}
func LoadProject(ctx context.Context, path string, schemaOnly bool) (*Project, error) {
	path, e := filepath.Abs(path)
	if e != nil {
		return nil, e
	}
	b, e := os.ReadFile(path)
	if e != nil {
		return nil, e
	}
	var c Config
	c.Schema.Declaration = "attributes"
	c.Output.Namespace = "Generated"
	c.Output.Catalog = "DataCatalog"
	c.Host.Kind = "dotnet"
	c.Host.TimeoutSeconds = 600
	if e = strictYAML(b, &c); e != nil {
		return nil, e
	}
	if c.Output.GoBackend != "" && c.Output.Go == "" {
		return nil, fmt.Errorf("output.goBackend는 output.go와 함께 지정합니다")
	}
	if c.Output.Go != "" {
		if c.Output.GoBackend, e = GoBackend(c.Output.GoBackend); e != nil {
			return nil, e
		}
	}
	root := filepath.Dir(path)
	c.sourceRoot = root
	c.sourceFile = path
	if e = configureUnreal(&c, root); e != nil {
		return nil, enrichUnrealError(e, c)
	}
	if c.Output.CSharpBackend, e = CSharpBackend(c.Output.CSharpBackend); e != nil {
		return nil, e
	}
	if c.Output.CSharpBackend == "sqlite" && (c.Output.SQLite == "" || c.Output.SQLiteOrmProject == "" || c.Output.CSharp == "") {
		return nil, fmt.Errorf("SQLite 백엔드는 output.csharp, output.sqlite, output.sqliteOrmProject가 필요합니다")
	}
	if c.Output.CSharpBackend != "sqlite" && (c.Output.SQLite != "" || c.Output.SQLiteOrmProject != "") {
		return nil, fmt.Errorf("output.sqlite/sqliteOrmProject는 output.csharpBackend=sqlite와 함께 지정합니다")
	}
	if c.Output.Assembly == "" {
		c.Output.Assembly = c.Output.Namespace
	}
	c.Output.SQLite = resolve(root, c.Output.SQLite)
	c.Output.SQLiteOrmProject = resolve(root, c.Output.SQLiteOrmProject)
	if c.Output.CSharpBackend == "sqlite" {
		if info, err := os.Stat(c.Output.SQLiteOrmProject); err != nil || info.IsDir() {
			return nil, fmt.Errorf("output.sqliteOrmProject의 ORM 프로젝트를 읽을 수 없습니다: %s", c.Output.SQLiteOrmProject)
		}
	}
	c.Output.CSharp = resolve(root, c.Output.CSharp)
	if c.Output.SQLite != "" && filepath.Dir(c.Output.SQLite) == c.Output.CSharp {
		return nil, fmt.Errorf("SQLite DB와 C# 출력은 별도 디렉터리여야 합니다")
	}
	c.Output.Unity = resolve(root, c.Output.Unity)
	c.Output.Go = resolve(root, c.Output.Go)
	c.Output.Gorm = resolve(root, c.Output.Gorm)
	if c.Output.SQLite != "" {
		for _, other := range []string{c.Output.Unity, c.Output.Go, c.Output.Gorm} {
			if other != "" && filepath.Dir(c.Output.SQLite) == other {
				return nil, fmt.Errorf("SQLite DB는 다른 출력과 별도 디렉터리여야 합니다")
			}
		}
	}
	for _, out := range []struct {
		key        string
		dir, other string
		pkg        *string
	}{{"go", c.Output.Go, c.Output.Gorm, &c.Output.GoPackage}, {"gorm", c.Output.Gorm, c.Output.Go, &c.Output.GormPackage}} {
		if out.dir == "" {
			if *out.pkg != "" {
				return nil, fmt.Errorf("output.%sPackage는 output.%s와 함께 지정합니다", out.key, out.key)
			}
			continue
		}
		if out.dir == c.Output.CSharp || out.dir == c.Output.Unity || out.dir == out.other {
			return nil, fmt.Errorf("output.%s는 다른 출력과 별도 디렉터리여야 합니다", out.key)
		}
		if *out.pkg, e = GoPackageName(*out.pkg, out.dir); e != nil {
			return nil, e
		}
	}
	c.Host.Project = resolve(root, c.Host.Project)
	if c.Host.Editor == "" {
		c.Host.Editor = os.Getenv("GAME_DATA_UNITY_EDITOR")
	}
	if c.Host.TimeoutSeconds < 1 {
		return nil, fmt.Errorf("host.timeoutSeconds는 양수여야 합니다")
	}
	var s *Schema
	if c.Schema.Declaration == "yaml" || c.Schema.Declaration == "json" {
		if (c.Schema.File == "") == (len(c.Schema.Files) == 0) || c.Schema.Assembly != "" || c.Schema.Define != "" || c.Schema.Configure != "" || c.Schema.Namespace != "" {
			return nil, fmt.Errorf("%s 선언은 schema.file 또는 schema.files 중 하나만 지정합니다", strings.ToUpper(c.Schema.Declaration))
		}
		s, e = loadDeclarationFiles(root, c.Schema)
	} else {
		if c.Schema.Assembly == "" || c.Schema.File != "" || len(c.Schema.Files) != 0 {
			return nil, fmt.Errorf("C# 선언은 schema.assembly가 필요합니다")
		}
		if c.Schema.Declaration != "attributes" && c.Schema.Declaration != "fluent" {
			return nil, fmt.Errorf("알 수 없는 선언: %s", c.Schema.Declaration)
		}
		c.Schema.Assembly = resolve(root, c.Schema.Assembly)
		s, e = CollectCSharp(ctx, c.Schema)
	}
	if e != nil {
		return nil, e
	}
	s.Normalize()
	p := &Project{Config: c, Schema: s}
	if schemaOnly {
		return p, nil
	}
	seen := map[string]bool{}
	for _, pattern := range c.Input.Include {
		absolute := resolve(root, pattern)
		paths := []string{absolute}
		if strings.ContainsAny(absolute, "*?") {
			paths = nil
			prefix := absolute[:strings.IndexAny(absolute, "*?")]
			dir := filepath.Dir(prefix)
			if strings.HasSuffix(prefix, string(filepath.Separator)) {
				dir = strings.TrimSuffix(prefix, string(filepath.Separator))
			}
			e = filepath.WalkDir(dir, func(path string, d os.DirEntry, err error) error {
				if err != nil {
					return err
				}
				if !d.IsDir() && glob(path, absolute) {
					paths = append(paths, path)
				}
				return nil
			})
			if e != nil && !os.IsNotExist(e) {
				return nil, e
			}
		}
		for _, path := range paths {
			excluded := false
			for _, pattern := range c.Input.Exclude {
				if glob(path, resolve(root, pattern)) {
					excluded = true
					break
				}
			}
			if seen[path] || excluded {
				continue
			}
			seen[path] = true
			in := Input{Path: path, SchemaVersion: 1}
			count := 0
			for _, m := range c.Input.Mappings {
				if glob(path, resolve(root, m.Files)) {
					count++
					in.Entity = m.Entity
					in.Sheets = m.Sheets
					in.Tables = m.Tables
					if m.SchemaVersion != 0 {
						in.SchemaVersion = m.SchemaVersion
					}
				}
			}
			if count > 1 {
				return nil, fmt.Errorf("중복 입력 매핑: %s", path)
			}
			p.Inputs = append(p.Inputs, in)
		}
	}
	return p, nil
}

func CSharpBackend(name string) (string, error) {
	if name == "" {
		return "catalog", nil
	}
	if name != "catalog" && name != "sqlite" {
		return "", fmt.Errorf("지원하지 않는 output.csharpBackend: %s (catalog|sqlite)", name)
	}
	return name, nil
}

// loadDeclarationFiles merges declarations before cross-file references are resolved.
func loadDeclarationFiles(root string, options SchemaOptions) (*Schema, error) {
	files := options.Files
	if options.File != "" {
		files = []string{options.File}
	}
	merged := &Schema{ProtocolVersion: 1}
	paths, names := map[string]bool{}, map[string]string{}
	for i, name := range files {
		if strings.TrimSpace(name) == "" {
			return nil, fmt.Errorf("schema.files[%d] 경로가 비어 있습니다", i)
		}
		file := resolve(root, name)
		if paths[file] {
			return nil, fmt.Errorf("중복 스키마 파일: %s", file)
		}
		paths[file] = true
		loader := LoadYAMLSchema
		if options.Declaration == "json" {
			loader = LoadJSONSchema
		}
		part, err := loader(file)
		if err != nil {
			return nil, err
		}
		if i == 0 {
			merged.Version = part.Version
		} else if part.Version != merged.Version {
			return nil, failure("SCHEMA_DECLARATION", fmt.Sprintf("스키마 버전 불일치: %d (기대 %d)", part.Version, merged.Version), "schema", source(file))
		}
		for _, object := range part.Objects {
			if object == nil {
				continue
			}
			if previous, ok := names[object.Name]; ok {
				return nil, failure("SCHEMA_DECLARATION", fmt.Sprintf("중복 객체 %s: %s, %s", object.Name, previous, file), "schema", source(file))
			}
			names[object.Name] = file
		}
		merged.Objects = append(merged.Objects, part.Objects...)
	}
	merged.Normalize()
	return merged, nil
}

// GoBackend resolves the default and validates the Go output backend.
func GoBackend(name string) (string, error) {
	if name == "" {
		return "gorm", nil
	}
	if name != "gorm" && name != "catalog" {
		return "", fmt.Errorf("Go backend은 gorm 또는 catalog입니다: %q", name)
	}
	return name, nil
}
func glob(value, pattern string) bool {
	pattern = filepath.ToSlash(pattern)
	value = filepath.ToSlash(value)
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(pattern); i++ {
		switch pattern[i] {
		case '*':
			if i+1 < len(pattern) && pattern[i+1] == '*' {
				i++
				if i+1 < len(pattern) && pattern[i+1] == '/' {
					i++
					b.WriteString("(?:.*/)?")
				} else {
					b.WriteString(".*")
				}
			} else {
				b.WriteString("[^/]*")
			}
		case '?':
			b.WriteString("[^/]")
		default:
			b.WriteString(regexp.QuoteMeta(string(pattern[i])))
		}
	}
	b.WriteString("$")
	ok, _ := regexp.MatchString(b.String(), value)
	return ok
}
func binaryDirectory() string { exe, _ := os.Executable(); return filepath.Dir(exe) }
func dotnet() string {
	if p := os.Getenv("GAME_DATA_DOTNET"); p != "" {
		return p
	}
	return "dotnet"
}
func CollectCSharp(ctx context.Context, opts SchemaOptions) (*Schema, error) {
	host := os.Getenv("GAME_DATA_SCHEMA_HOST")
	if host == "" {
		host = filepath.Join(binaryDirectory(), "game-data-schema.dll")
	}
	request, _ := json.Marshal(struct{ Assembly, Namespace, Declaration, Define, Configure string }{opts.Assembly, opts.Namespace, opts.Declaration, opts.Define, opts.Configure})
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, dotnet(), host)
	cmd.Stdin = bytes.NewReader(request)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	b, e := cmd.Output()
	if e != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var msg struct{ Error string }
		_ = json.Unmarshal(b, &msg)
		if msg.Error != "" {
			if ex, ok := e.(*exec.ExitError); ok && ex.ExitCode() == 1 {
				return nil, failure("SCHEMA_DECLARATION", msg.Error, "schema", nil)
			}
			return nil, fmt.Errorf("C# 스키마 로딩: %s", msg.Error)
		}
		return nil, fmt.Errorf("C# 수집기 실행: %w\n%s", e, stderr.String())
	}
	var s Schema
	if e = decodeJSON(b, &s); e != nil {
		return nil, fmt.Errorf("C# 수집기 응답: %w", e)
	}
	if s.ProtocolVersion != 1 {
		return nil, fmt.Errorf("지원하지 않는 스키마 수집기 프로토콜: %d", s.ProtocolVersion)
	}
	return &s, nil
}
func LoadYAMLSchema(file string) (*Schema, error) {
	b, e := os.ReadFile(file)
	if e != nil {
		return nil, e
	}
	var s Schema
	s.Version = 1
	if e = strictYAML(b, &s); e != nil {
		return nil, failure("SCHEMA_DECLARATION", e.Error(), "schema", source(file))
	}
	// Presence of default matters, even when its value is null, false or zero.
	var doc yaml.Node
	if e = yaml.Unmarshal(b, &doc); e != nil {
		return nil, e
	}
	objects := yamlField(doc.Content[0], "objects")
	if objects != nil && objects.Kind == yaml.SequenceNode {
		for i, on := range objects.Content {
			if i >= len(s.Objects) || s.Objects[i] == nil {
				continue
			}
			fields := yamlField(on, "fields")
			if fields != nil && fields.Kind == yaml.SequenceNode {
				for j, fn := range fields.Content {
					if j < len(s.Objects[i].Fields) && s.Objects[i].Fields[j] != nil && yamlField(fn, "default") != nil {
						s.Objects[i].Fields[j].HasDefault = true
					}
				}
			}
		}
	}
	finishDeclaration(&s, file)
	return &s, nil
}

// finishDeclaration applies the loader-owned parts shared by YAML and JSON
// declarations: protocol version, normalization and enum assembly paths.
func finishDeclaration(s *Schema, file string) {
	s.ProtocolVersion = 1
	s.Normalize()
	for _, o := range s.Objects {
		if o == nil {
			continue
		}
		for _, f := range o.Fields {
			if f == nil {
				continue
			}
			visitType(f.Type, func(t *Type) {
				if t.Enum != nil {
					t.Enum.Visible = true
					t.Enum.Assembly = resolve(filepath.Dir(file), t.Enum.Assembly)
				}
			})
		}
	}
}
func yamlField(n *yaml.Node, name string) *yaml.Node {
	if n == nil || n.Kind != yaml.MappingNode {
		return nil
	}
	for i := 0; i < len(n.Content); i += 2 {
		if n.Content[i].Value == name {
			return n.Content[i+1]
		}
	}
	return nil
}
func visitType(t *Type, f func(*Type)) {
	if t == nil {
		return
	}
	f(t)
	visitType(t.Element, f)
}

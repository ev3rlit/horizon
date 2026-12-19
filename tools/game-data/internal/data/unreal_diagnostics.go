package data

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

func unrealLocations(cfg Config) map[string]*Source {
	locations := map[string]*Source{}
	if data, err := os.ReadFile(cfg.sourceFile); err == nil {
		if config, err := ReadYAML(data, cfg.sourceFile); err == nil {
			for name, value := range config.At("output").At("unreal").At("assets").Object() {
				locations["binding."+name] = value.Source
			}
		}
	}
	files := cfg.Schema.Files
	if cfg.Schema.File != "" {
		files = []string{cfg.Schema.File}
	}
	for _, name := range files {
		file := resolve(cfg.sourceRoot, name)
		bytes, err := os.ReadFile(file)
		if err != nil {
			continue
		}
		var root *Node
		if cfg.Schema.Declaration == "json" {
			root, err = ReadJSON(bytes, file)
		} else {
			root, err = ReadYAML(bytes, file)
		}
		if err != nil {
			continue
		}
		for _, obj := range root.At("objects").List() {
			object := describe(obj.At("name").Plain())
			locations[object] = obj.Source
			if key := obj.At("key"); key != nil {
				locations[object+".key"] = key.Source
			}
			for _, field := range obj.At("fields").List() {
				key := object + "." + describe(field.At("name").Plain())
				locations[key] = field.Source
				var enums func(*Node)
				enums = func(t *Node) {
					if t == nil {
						return
					}
					en := t.At("enum")
					if en != nil && !en.Null() {
						full := describe(en.At("name").Plain())
						locations["enum."+full] = en.Source
						for _, member := range en.At("members").Keys() {
							locations["enum."+full+"."+member] = en.At("members").Object()[member].Source
						}
					}
					enums(t.At("element"))
				}
				enums(field.At("type"))
			}
			for _, index := range obj.At("indexes").List() {
				locations[object+".indexes."+describe(index.At("name").Plain())] = index.Source
			}
			for _, relation := range obj.At("relations").List() {
				locations[object+".relations."+describe(relation.At("property").Plain())] = relation.Source
			}
		}
	}
	return locations
}
func unrealOriginSource(origin string, cfg Config, locations map[string]*Source) *Source {
	key := origin
	for key != "" {
		if s := locations[key]; s != nil {
			copy := *s
			return &copy
		}
		i := strings.LastIndex(key, ".")
		if i < 0 {
			break
		}
		key = key[:i]
	}
	if cfg.Schema.Assembly != "" {
		return &Source{File: cfg.Schema.Assembly, Line: 1, Column: 1, Path: origin}
	}
	file := cfg.Schema.File
	if file == "" && len(cfg.Schema.Files) > 0 {
		file = cfg.Schema.Files[0]
	}
	if file != "" {
		return &Source{File: resolve(cfg.sourceRoot, file), Line: 1, Column: 1, Path: origin}
	}
	return source(cfg.Host.Project)
}
func enrichUnrealError(err error, cfg Config) error {
	var de *DataError
	if !errors.As(err, &de) {
		return err
	}
	if de.Diagnostic.Source != nil {
		return err
	}
	origin := de.Diagnostic.Entity
	if de.Diagnostic.FieldPath != "" {
		if origin != "" {
			origin += "."
		}
		origin += de.Diagnostic.FieldPath
	}
	locations := unrealLocations(cfg)
	if strings.HasPrefix(de.Diagnostic.Code, "UNREAL_ASSET_BINDING") && locations["binding."+origin] != nil {
		copy := *locations["binding."+origin]
		de.Diagnostic.Source = &copy
	} else {
		de.Diagnostic.Source = unrealOriginSource(origin, cfg, locations)
	}
	return err
}

var unrealCompilerLine = regexp.MustCompile(`(?m)^(.+?\.(?:h|cpp))(?::([0-9]+):([0-9]+)|\(([0-9]+)\)):\s*(?:error:|Error:)\s*(.*)$`)

func unrealCompileDiagnostics(output []byte, cfg Config, files map[string][]byte) []Diagnostic {
	locations := unrealLocations(cfg)
	diagnostics := []Diagnostic{}
	for _, match := range unrealCompilerLine.FindAllStringSubmatch(string(output), -1) {
		line, _ := strconv.Atoi(match[2])
		column, _ := strconv.Atoi(match[3])
		if line == 0 {
			line, _ = strconv.Atoi(match[4])
			column = 1
		}
		path := match[1]
		origin := ""
		if code, ok := files[filepath.Base(path)]; ok {
			lines := strings.Split(string(code), "\n")
			limit := line
			if limit > len(lines) {
				limit = len(lines)
			}
			for i := 0; i < limit; i++ {
				text := strings.TrimSpace(lines[i])
				if strings.HasPrefix(text, "// game-data: ") {
					origin = strings.TrimPrefix(text, "// game-data: ")
				}
			}
			if origin == "" {
				path = filepath.Join(cfg.Output.Unreal.Code, filepath.Base(path))
			}
		} else if i := strings.Index(filepath.ToSlash(path), "/Plugins/GameData/"); i >= 0 {
			path = filepath.Join(cfg.Host.Plugin, filepath.FromSlash(filepath.ToSlash(path)[i+len("/Plugins/GameData/"):]))
		}
		src := &Source{File: path, Line: line, Column: column}
		d := diag("UNREAL_COMPILE", match[5], "compile", src)
		if origin != "" {
			d.Source = unrealOriginSource(origin, cfg, locations)
			d.Related = src
			parts := strings.SplitN(origin, ".", 2)
			d.Entity = parts[0]
			if len(parts) > 1 {
				d.FieldPath = parts[1]
			}
			d.Message = fmt.Sprintf("%s (%s:%d)", d.Message, filepath.Base(path), line)
		}
		diagnostics = append(diagnostics, d)
	}
	if len(diagnostics) == 0 {
		diagnostics = append(diagnostics, diag("UNREAL_COMPILE", string(output), "compile", source(cfg.Host.Project)))
	}
	return diagnostics
}

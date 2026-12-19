package data

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
	"go.yaml.in/yaml/v3"
	_ "modernc.org/sqlite"
)

type Input struct {
	Document       *Document `json:"-"`
	Path, Entity   string
	SchemaVersion  int
	Sheets, Tables map[string]string
}
type Document struct {
	Version     int
	Collections map[string][]*Node
	Order       []string
	Source      *Source
	EntityNames bool
}

var decimalToken = regexp.MustCompile(`^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$`)

func ReadYAML(text []byte, file string) (*Node, error) {
	if !utf8.Valid(text) {
		return nil, failure("INPUT_PARSE", "올바른 UTF-8이 아닙니다.", "input", source(file))
	}
	var root, extra yaml.Node
	dec := yaml.NewDecoder(bytes.NewReader(text))
	if err := dec.Decode(&root); err != nil {
		return nil, failure("INPUT_PARSE", err.Error(), "input", source(file))
	}
	if err := dec.Decode(&extra); err != io.EOF {
		return nil, failure("INPUT_DOCUMENT", "정확히 하나의 YAML 문서가 필요합니다.", "input", source(file))
	}
	if len(root.Content) != 1 {
		return nil, failure("INPUT_DOCUMENT", "루트가 없습니다.", "input", source(file))
	}
	ancestors := map[*yaml.Node]bool{}
	var visit func(*yaml.Node, string, int) (*Node, error)
	visit = func(y *yaml.Node, path string, depth int) (*Node, error) {
		loc := &Source{file, y.Line, y.Column, path}
		n := &Node{Source: loc}
		if depth > 100 || ancestors[y] {
			return nil, failure("INPUT_RECURSION", "순환 별칭 또는 과도한 중첩", "input", loc)
		}
		ancestors[y] = true
		defer delete(ancestors, y)
		switch y.Kind {
		case yaml.AliasNode:
			return visit(y.Alias, path, depth+1)
		case yaml.MappingNode:
			m := map[string]*Node{}
			n.Value = m
			n.Order = []string{}
			for i := 0; i < len(y.Content); i += 2 {
				k := y.Content[i]
				if k.Kind != yaml.ScalarNode {
					return nil, failure("INPUT_KEY", "문자열 키가 필요합니다.", "input", loc)
				}
				if _, ok := m[k.Value]; ok {
					return nil, failure("INPUT_DUPLICATE_FIELD", k.Value, "input", &Source{file, k.Line, k.Column, path})
				}
				p := k.Value
				if path != "" {
					p = path + "." + p
				}
				v, e := visit(y.Content[i+1], p, depth+1)
				if e != nil {
					return nil, e
				}
				m[k.Value] = v
				n.Order = append(n.Order, k.Value)
			}
		case yaml.SequenceNode:
			a := make([]*Node, len(y.Content))
			n.Value = a
			for i, c := range y.Content {
				v, e := visit(c, fmt.Sprintf("%s[%d]", path, i), depth+1)
				if e != nil {
					return nil, e
				}
				a[i] = v
			}
		case yaml.ScalarNode:
			s := y.Value
			// Match the original tool's scalar contract; YAML timestamps/octal/bools
			// such as 'on' must not be implicitly converted by the YAML library.
			switch {
			case y.Style&(yaml.DoubleQuotedStyle|yaml.SingleQuotedStyle|yaml.LiteralStyle|yaml.FoldedStyle) != 0:
				n.Value = s
			case s == "" || s == "null" || s == "~":
				n.Value = nil
			case s == "true" || s == "false":
				n.Value = s == "true"
			case decimalToken.MatchString(s):
				n.Value = json.Number(normalizeNumber(s))
			default:
				n.Value = s
			}
		default:
			return nil, failure("INPUT_PARSE", "지원하지 않는 YAML 노드", "input", loc)
		}
		return n, nil
	}
	return visit(root.Content[0], "", 0)
}

func ReadJSON(text []byte, file string) (*Node, error) {
	if !utf8.Valid(text) {
		return nil, failure("INPUT_PARSE", "올바른 UTF-8이 아닙니다.", "input", source(file))
	}
	d := json.NewDecoder(bytes.NewReader(text))
	d.UseNumber()
	loc := func(path string) *Source {
		off := int(d.InputOffset())
		if off > len(text) {
			off = len(text)
		}
		pre := text[:off]
		i := bytes.LastIndexByte(pre, '\n')
		return &Source{file, bytes.Count(pre, []byte{'\n'}) + 1, utf8.RuneCount(pre[i+1:]) + 1, path}
	}
	var visit func(string, int) (*Node, error)
	visit = func(path string, depth int) (*Node, error) {
		if depth > 100 {
			return nil, failure("INPUT_RECURSION", "과도한 JSON 중첩", "input", loc(path))
		}
		tok, e := d.Token()
		if e != nil {
			return nil, e
		}
		n := &Node{Value: tok, Source: loc(path)}
		if delim, ok := tok.(json.Delim); ok {
			switch delim {
			case '{':
				m := map[string]*Node{}
				n.Value = m
				n.Order = []string{}
				for d.More() {
					t, e := d.Token()
					if e != nil {
						return nil, e
					}
					k, ok := t.(string)
					if !ok {
						return nil, fmt.Errorf("객체 키가 필요합니다")
					}
					p := k
					if path != "" {
						p = path + "." + k
					}
					if _, exists := m[k]; exists {
						return nil, failure("INPUT_DUPLICATE_FIELD", k, "input", loc(p))
					}
					v, e := visit(p, depth+1)
					if e != nil {
						return nil, e
					}
					m[k] = v
					n.Order = append(n.Order, k)
				}
				t, e := d.Token()
				if e != nil || t != json.Delim('}') {
					return nil, fmt.Errorf("잘린 JSON 객체")
				}
			case '[':
				a := []*Node{}
				for d.More() {
					v, e := visit(fmt.Sprintf("%s[%d]", path, len(a)), depth+1)
					if e != nil {
						return nil, e
					}
					a = append(a, v)
				}
				n.Value = a
				t, e := d.Token()
				if e != nil || t != json.Delim(']') {
					return nil, fmt.Errorf("잘린 JSON 배열")
				}
			default:
				return nil, fmt.Errorf("잘못된 JSON 토큰")
			}
		}
		return n, nil
	}
	n, e := visit("", 0)
	if e == nil {
		if _, end := d.Token(); end != io.EOF {
			e = fmt.Errorf("여분 JSON 또는 잘못된 후행 토큰")
		}
	}
	if e != nil {
		if _, ok := e.(*DataError); ok {
			return nil, e
		}
		return nil, failure("INPUT_PARSE", e.Error(), "input", loc(""))
	}
	return n, nil
}

func ReadInput(ctx context.Context, in Input) (*Document, error) {
	if in.Document != nil {
		return in.Document, nil
	}
	if in.SchemaVersion == 0 {
		in.SchemaVersion = 1
	}
	doc := &Document{Version: in.SchemaVersion, Collections: map[string][]*Node{}, Source: source(in.Path), EntityNames: true}
	ext := strings.ToLower(filepath.Ext(in.Path))
	if ext == ".yaml" || ext == ".yml" || ext == ".json" {
		b, e := os.ReadFile(in.Path)
		if e != nil {
			return nil, failure("INPUT_IO", e.Error(), "input", doc.Source)
		}
		var root *Node
		if ext == ".json" {
			root, e = ReadJSON(b, in.Path)
		} else {
			root, e = ReadYAML(b, in.Path)
		}
		if e != nil {
			return nil, e
		}
		if root.Object() == nil {
			return nil, failure("INPUT_DOCUMENT", "루트 객체가 필요합니다.", "input", root.Source)
		}
		v := root.At("schemaVersion")
		if v == nil {
			return nil, failure("INPUT_VERSION", "정수 schemaVersion이 필요합니다.", "input", root.Source)
		}
		num, ok := v.Value.(json.Number)
		version, e := strconv.ParseInt(string(num), 10, 32)
		if !ok || e != nil || version < 1 {
			return nil, failure("INPUT_VERSION", "정수 schemaVersion이 필요합니다.", "input", v.Source)
		}
		doc.Version = int(version)
		doc.EntityNames = false
		for _, k := range root.Keys() {
			if k == "schemaVersion" {
				continue
			}
			n := root.Object()[k]
			if n.List() == nil {
				return nil, failure("INPUT_COLLECTION", "컬렉션은 목록이어야 합니다.", "input", n.Source)
			}
			doc.Collections[k] = n.List()
			doc.Order = append(doc.Order, k)
		}
		return doc, nil
	}
	appendRows := func(name string, rows []*Node) {
		if _, ok := doc.Collections[name]; !ok {
			doc.Order = append(doc.Order, name)
		}
		doc.Collections[name] = append(doc.Collections[name], rows...)
	}
	switch ext {
	case ".csv", ".tsv":
		if in.Entity == "" {
			return nil, failure("INPUT_MAPPING", "CSV/TSV entity 매핑이 필요합니다.", "input", doc.Source)
		}
		b, e := os.ReadFile(in.Path)
		if e != nil {
			return nil, failure("INPUT_IO", e.Error(), "input", doc.Source)
		}
		sep := ','
		if ext == ".tsv" {
			sep = '\t'
		}
		rows, e := ReadDelimited(string(b), in.Path, sep)
		if e != nil {
			return nil, e
		}
		appendRows(in.Entity, rows)
	case ".sqlite", ".db":
		if len(in.Tables) == 0 {
			return nil, failure("INPUT_MAPPING", "SQLite tables 매핑이 필요합니다.", "input", doc.Source)
		}
		u := url.URL{Scheme: "file", Path: in.Path, RawQuery: "mode=ro"}
		db, e := sql.Open("sqlite", u.String())
		if e != nil {
			return nil, e
		}
		defer db.Close()
		for _, table := range sortedKeys(in.Tables) {
			rows, e := readSQL(ctx, db, in.Path, table)
			if e != nil {
				return nil, e
			}
			appendRows(in.Tables[table], rows)
		}
	case ".xlsx":
		if len(in.Sheets) == 0 {
			return nil, failure("INPUT_MAPPING", "Excel sheets 매핑이 필요합니다.", "input", doc.Source)
		}
		book, e := excelize.OpenFile(in.Path, excelize.Options{RawCellValue: true})
		if e != nil {
			return nil, failure("INPUT_PARSE", e.Error(), "input", doc.Source)
		}
		defer book.Close()
		sheets := map[string]bool{}
		for _, s := range book.GetSheetList() {
			sheets[s] = true
		}
		for _, sheet := range sortedKeys(in.Sheets) {
			if !sheets[sheet] {
				return nil, failure("INPUT_SHEET", "시트 없음: "+sheet, "input", doc.Source)
			}
			rows, e := readXLSX(book, in.Path, sheet)
			if e != nil {
				return nil, e
			}
			appendRows(in.Sheets[sheet], rows)
		}
	case ".xls":
		rows, e := readXLS(in)
		if e != nil {
			return nil, e
		}
		for _, sheet := range sortedKeys(in.Sheets) {
			appendRows(in.Sheets[sheet], rows[sheet])
		}
	default:
		return nil, failure("INPUT_FORMAT", "지원하지 않는 확장자: "+ext, "input", doc.Source)
	}
	return doc, nil
}
func headersOK(headers []string, file string) error {
	seen := map[string]bool{}
	if len(headers) == 0 {
		return failure("INPUT_HEADER", "헤더가 필요합니다.", "input", source(file))
	}
	for _, h := range headers {
		if strings.TrimSpace(h) == "" || seen[h] {
			return failure("INPUT_HEADER", "빈 열 이름 또는 중복 열 이름", "input", source(file))
		}
		seen[h] = true
	}
	return nil
}
func tableRow(headers []string, cells []*Node, src *Source) *Node {
	m := map[string]*Node{}
	for i, h := range headers {
		m[h] = cells[i]
	}
	return &Node{Value: m, Source: src, Order: headers}
}

// A small strict CSV scanner keeps CRLF inside quoted cells and physical positions.
func ReadDelimited(text, file string, separator rune) ([]*Node, error) {
	if !utf8.ValidString(text) {
		return nil, failure("INPUT_PARSE", "올바른 UTF-8이 아닙니다.", "input", source(file))
	}
	var records [][]*Node
	var row []*Node
	var cell strings.Builder
	quoted, closed, start := false, false, true
	line, column, startLine, startColumn := 1, 1, 1, 1
	endCell := func() {
		row = append(row, &Node{Value: cell.String(), Source: &Source{file, startLine, startColumn, ""}, TextCell: true})
		cell.Reset()
		start = true
		closed = false
		startLine = line
		startColumn = column + 1
	}
	chars := []rune(text)
	for i := 0; i < len(chars); i++ {
		c := chars[i]
		switch {
		case quoted:
			if c == '"' {
				if i+1 < len(chars) && chars[i+1] == '"' {
					cell.WriteRune('"')
					i++
					column++
				} else {
					quoted = false
					closed = true
				}
			} else {
				cell.WriteRune(c)
				if c == '\n' {
					line++
					column = 0
				}
			}
		case c == '"' && start:
			quoted = true
			start = false
		case c == separator:
			endCell()
		case c == '\r' || c == '\n':
			if c == '\r' && i+1 < len(chars) && chars[i+1] == '\n' {
				i++
			}
			endCell()
			records = append(records, row)
			row = nil
			line++
			column = 0
			startLine = line
			startColumn = 1
		default:
			if closed || c == '"' {
				return nil, failure("INPUT_CSV", "잘못된 CSV 인용", "input", &Source{file, line, column, ""})
			}
			cell.WriteRune(c)
			start = false
		}
		column++
	}
	if quoted {
		return nil, failure("INPUT_CSV", "닫히지 않은 CSV 인용", "input", &Source{file, startLine, startColumn, ""})
	}
	if cell.Len() > 0 || len(row) > 0 || closed {
		endCell()
		records = append(records, row)
	}
	if len(records) == 0 {
		return nil, failure("INPUT_HEADER", "헤더가 필요합니다.", "input", source(file))
	}
	headers := make([]string, len(records[0]))
	for i, n := range records[0] {
		headers[i] = n.Value.(string)
	}
	if e := headersOK(headers, file); e != nil {
		return nil, e
	}
	rows := []*Node{}
	for _, r := range records[1:] {
		if len(r) == 1 && r[0].Value == "" {
			continue
		}
		if len(r) != len(headers) {
			return nil, failure("INPUT_CSV", "열 개수 불일치", "input", r[0].Source)
		}
		for i, n := range r {
			n.Source.Path = fmt.Sprintf("rows[%d].%s", len(rows), headers[i])
		}
		rows = append(rows, tableRow(headers, r, r[0].Source))
	}
	return rows, nil
}
func readSQL(ctx context.Context, db *sql.DB, file, table string) ([]*Node, error) {
	r, e := db.QueryContext(ctx, `SELECT * FROM "`+strings.ReplaceAll(table, `"`, `""`)+`"`)
	if e != nil {
		return nil, failure("INPUT_SQLITE", e.Error(), "input", source(file))
	}
	defer r.Close()
	headers, e := r.Columns()
	if e != nil {
		return nil, e
	}
	if e = headersOK(headers, file); e != nil {
		return nil, e
	}
	out := []*Node{}
	for r.Next() {
		vals := make([]any, len(headers))
		ptr := make([]any, len(headers))
		for i := range vals {
			ptr[i] = &vals[i]
		}
		if e = r.Scan(ptr...); e != nil {
			return nil, e
		}
		cells := make([]*Node, len(headers))
		line := len(out) + 1
		for i, v := range vals {
			loc := &Source{file, line, i + 1, fmt.Sprintf("%s[%d].%s", table, line, headers[i])}
			if _, blob := v.([]byte); blob {
				return nil, failure("INPUT_SQLITE", "BLOB 열은 지원하지 않습니다.", "input", loc)
			}
			switch n := v.(type) {
			case int64:
				v = json.Number(strconv.FormatInt(n, 10))
			case float64:
				v = json.Number(strconv.FormatFloat(n, 'g', -1, 64))
			}
			cells[i] = &Node{Value: v, Source: loc, TextCell: true}
		}
		out = append(out, tableRow(headers, cells, &Source{file, line, 1, fmt.Sprintf("%s[%d]", table, line)}))
	}
	return out, r.Err()
}
func readXLSX(book *excelize.File, file, sheet string) ([]*Node, error) {
	values, e := book.GetRows(sheet, excelize.Options{RawCellValue: true})
	if e != nil {
		return nil, failure("INPUT_PARSE", e.Error(), "input", source(file))
	}
	if len(values) == 0 {
		return nil, failure("INPUT_HEADER", "헤더가 필요합니다.", "input", source(file))
	}
	headers := values[0]
	if e = headersOK(headers, file); e != nil {
		return nil, e
	}
	out := []*Node{}
	for i, row := range values[1:] {
		line := i + 2
		cells := make([]*Node, len(headers))
		empty := true
		for j, h := range headers {
			var v any
			if j < len(row) && row[j] != "" {
				empty = false
				v = row[j]
				axis, _ := excelize.CoordinatesToCellName(j+1, line)
				typ, e := book.GetCellType(sheet, axis)
				if e != nil {
					return nil, e
				}
				switch typ {
				case excelize.CellTypeBool:
					v = row[j] == "1" || row[j] == "true"
				case excelize.CellTypeNumber, excelize.CellTypeUnset, excelize.CellTypeFormula:
					if decimalToken.MatchString(row[j]) {
						v = json.Number(row[j])
					}
				case excelize.CellTypeError:
					return nil, failure("INPUT_PARSE", "Excel 오류 셀: "+row[j], "input", &Source{file, line, j + 1, axis})
				}
			}
			cells[j] = &Node{Value: v, Source: &Source{file, line, j + 1, fmt.Sprintf("%s[%d].%s", sheet, line, h)}, TextCell: true}
		}
		if !empty {
			out = append(out, tableRow(headers, cells, &Source{file, line, 1, fmt.Sprintf("%s[%d]", sheet, line)}))
		}
	}
	return out, nil
}

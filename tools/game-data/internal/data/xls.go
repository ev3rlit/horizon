package data

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/shakinm/xlsReader/cfb"
	"github.com/shakinm/xlsReader/xls"
)

// The BIFF reader handles ordinary cells. Its formula support is incomplete,
// so cached FORMULA/STRING records are decoded explicitly instead of being lost.
func readXLS(in Input) (out map[string][]*Node, err error) {
	defer func() {
		if r := recover(); r != nil {
			out = nil
			err = failure("INPUT_PARSE", fmt.Sprintf("손상된 XLS: %v", r), "input", source(in.Path))
		}
	}()
	if len(in.Sheets) == 0 {
		return nil, failure("INPUT_MAPPING", "Excel sheets 매핑이 필요합니다.", "input", source(in.Path))
	}
	b, e := os.ReadFile(in.Path)
	if e != nil {
		return nil, failure("INPUT_IO", e.Error(), "input", source(in.Path))
	}
	book, e := xls.OpenReader(bytes.NewReader(b))
	if e != nil {
		return nil, failure("INPUT_PARSE", e.Error(), "input", source(in.Path))
	}
	cached, e := xlsFormulaCache(b)
	if e != nil {
		return nil, failure("INPUT_PARSE", e.Error(), "input", source(in.Path))
	}
	out = map[string][]*Node{}
	for si, sheet := range book.GetSheets() {
		name := sheet.GetName()
		if _, ok := in.Sheets[name]; !ok {
			continue
		}
		first, e := sheet.GetRow(0)
		if e != nil {
			return nil, e
		}
		cols := first.GetCols()
		headers := make([]string, len(cols))
		for i, c := range cols {
			headers[i] = c.GetString()
		}
		if e = headersOK(headers, in.Path); e != nil {
			return nil, e
		}
		rows := []*Node{}
		count := sheet.GetNumberRows()
		for pos := range cached[si] {
			if pos[0]+1 > count {
				count = pos[0] + 1
			}
		}
		for i := 1; i < count; i++ {
			r, e := sheet.GetRow(i)
			if e != nil {
				return nil, e
			}
			cells := make([]*Node, len(headers))
			empty := true
			for j, h := range headers {
				c, e := r.GetCol(j)
				if e != nil {
					return nil, e
				}
				var v any
				typ := c.GetType()
				switch {
				case strings.Contains(typ, "Blank"):
				case strings.Contains(typ, "Number") || strings.Contains(typ, "Rk"):
					v = json.Number(strconv.FormatFloat(c.GetFloat64(), 'g', -1, 64))
				case strings.Contains(typ, "BoolErr"):
					text := c.GetString()
					if text == "true" || text == "TRUE" || text == "1" {
						v = true
					} else if text == "false" || text == "FALSE" || text == "0" {
						v = false
					} else {
						return nil, failure("INPUT_PARSE", "XLS 오류 셀: "+text, "input", &Source{in.Path, i + 1, j + 1, h})
					}
				default:
					v = c.GetString()
				}
				if cv, ok := cached[si][[2]int{i, j}]; ok {
					v = cv
				}
				if v != nil && v != "" {
					empty = false
				}
				cells[j] = &Node{Value: v, Source: &Source{in.Path, i + 1, j + 1, fmt.Sprintf("%s[%d].%s", name, i+1, h)}, TextCell: true}
			}
			if !empty {
				rows = append(rows, tableRow(headers, cells, &Source{in.Path, i + 1, 1, fmt.Sprintf("%s[%d]", name, i+1)}))
			}
		}
		out[name] = rows
	}
	for name := range in.Sheets {
		if _, ok := out[name]; !ok {
			return nil, failure("INPUT_SHEET", "시트 없음: "+name, "input", source(in.Path))
		}
	}
	return out, nil
}
func xlsFormulaCache(b []byte) (map[int]map[[2]int]any, error) {
	container, e := cfb.OpenReader(bytes.NewReader(b))
	if e != nil {
		return nil, e
	}
	var root, book *cfb.Directory
	for _, d := range container.GetDirs() {
		switch d.Name() {
		case "Root Entry":
			root = d
		case "Book", "Workbook":
			book = d
		}
	}
	if book == nil {
		return nil, fmt.Errorf("XLS Workbook 스트림 없음")
	}
	reader, e := container.OpenObject(book, root)
	if e != nil {
		return nil, e
	}
	size := binary.LittleEndian.Uint32(book.StreamSize[:4])
	if uint64(size) > uint64(len(b)) {
		return nil, fmt.Errorf("잘못된 XLS 스트림 크기")
	}
	stream := make([]byte, int(size))
	if _, e = io.ReadFull(reader, stream); e != nil {
		return nil, e
	}
	offsets := []int{}
	for p := 0; p+4 <= len(stream); {
		id := binary.LittleEndian.Uint16(stream[p:])
		length := int(binary.LittleEndian.Uint16(stream[p+2:]))
		end := p + 4 + length
		if end > len(stream) {
			return nil, fmt.Errorf("잘린 XLS 레코드")
		}
		v := stream[p+4 : end]
		if id == 0x2f {
			return nil, fmt.Errorf("암호화된 XLS는 지원하지 않습니다")
		}
		if id == 0x85 {
			if len(v) < 4 {
				return nil, fmt.Errorf("잘린 BOUNDSHEET")
			}
			offsets = append(offsets, int(binary.LittleEndian.Uint32(v)))
		}
		if id == 0x0a {
			break
		}
		p = end
	}
	out := map[int]map[[2]int]any{}
	for i, start := range offsets {
		out[i] = map[[2]int]any{}
		var pending *[2]int
		for p := start; p+4 <= len(stream); {
			id := binary.LittleEndian.Uint16(stream[p:])
			length := int(binary.LittleEndian.Uint16(stream[p+2:]))
			end := p + 4 + length
			if end > len(stream) {
				return nil, fmt.Errorf("잘린 XLS 셀 레코드")
			}
			v := stream[p+4 : end]
			if id == 0x06 {
				if len(v) < 14 {
					return nil, fmt.Errorf("잘린 FORMULA")
				}
				pos := [2]int{int(binary.LittleEndian.Uint16(v)), int(binary.LittleEndian.Uint16(v[2:]))}
				value := v[6:14]
				if value[6] == 0xff && value[7] == 0xff {
					switch value[0] {
					case 0:
						pending = &pos
					case 1:
						out[i][pos] = value[2] != 0
					case 2:
						return nil, fmt.Errorf("XLS 수식 오류: 행 %d 열 %d", pos[0]+1, pos[1]+1)
					case 3:
						out[i][pos] = ""
					default:
						return nil, fmt.Errorf("지원하지 않는 XLS 수식 캐시")
					}
				} else {
					f := math.Float64frombits(binary.LittleEndian.Uint64(value))
					if math.IsInf(f, 0) || math.IsNaN(f) {
						return nil, fmt.Errorf("유한 XLS 숫자 필요")
					}
					out[i][pos] = json.Number(strconv.FormatFloat(f, 'g', -1, 64))
				}
			}
			if id == 0x207 && pending != nil {
				if len(v) < 3 {
					return nil, fmt.Errorf("잘린 STRING")
				}
				count := int(binary.LittleEndian.Uint16(v))
				flag := v[2]
				offset := 3
				if flag&8 != 0 {
					offset += 2
				}
				if flag&4 != 0 {
					offset += 4
				}
				width := 1
				if flag&1 != 0 {
					width = 2
				}
				if offset+count*width > len(v) {
					return nil, fmt.Errorf("분할된 XLS 수식 문자열 캐시는 지원하지 않습니다")
				}
				units := make([]uint16, count)
				for j := range units {
					if width == 2 {
						units[j] = binary.LittleEndian.Uint16(v[offset+j*2:])
					} else {
						units[j] = uint16(v[offset+j])
					}
				}
				out[i][*pending] = string(utf16.Decode(units))
				pending = nil
			}
			if id == 0x0a {
				if pending != nil {
					return nil, fmt.Errorf("XLS 수식 문자열 캐시 없음")
				}
				break
			}
			p = end
		}
	}
	return out, nil
}

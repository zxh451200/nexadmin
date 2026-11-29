package excel

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

// ErrBadSheetCount 是 CSV 不支持多 sheet 时的分类错误（与读取侧错误族并列）。
var ErrBadSheetCount = errors.New("excel: csv supports exactly one sheet")

// CSVWriter 写 UTF-8（带 BOM，Excel/WPS 双击直开不乱码）的 CSV。与 xlsx Writer 同一套最小用法
// （NewSheet(name, SheetOptions{Header}) → Sheet.WriteRow(vals...) → Close()），让导出任务可以按
// format 参数在两种落盘格式之间切换而不改行写入代码。
//
// 多 sheet 在 CSV 里没有对应物：NewSheet 第二次调用返回错误。
// 公式注入防护固定等效于 GuardPrefix（OWASP 建议做法）：以 = + - @ 、制表符、回车开头的文本
// 加字面量单引号，Excel/WPS 不会当公式执行。与 xlsx 默认（样式防护、值无损）的取舍差异：
// CSV 没有样式层，只有前缀这一种防法。
type CSVWriter struct {
	cw     *csv.Writer
	sheets int
}

// NewCSVWriter 创建 CSVWriter，内容直接写入 w（不会 Close w），开头写 UTF-8 BOM。
func NewCSVWriter(w io.Writer) *CSVWriter {
	// BOM 直接写底层的 w，不进 csv.Writer（它不认识字节前缀）。
	_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF})
	return &CSVWriter{cw: csv.NewWriter(w)}
}

// NewSheet 开始唯一的一张表；Header 非空时作为第 1 行写出。再调一次是调用方 bug。
func (c *CSVWriter) NewSheet(name string, opts SheetOptions) (*CSVSheet, error) {
	if c.sheets != 0 {
		return nil, fmt.Errorf("%w: second sheet", ErrBadSheetCount)
	}
	c.sheets++
	s := &CSVSheet{c: c}
	if len(opts.Header) != 0 {
		if err := s.write(opts.Header...); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// Close 冲刷缓冲。必须调用，否则尾部行留在缓冲区里。
func (c *CSVWriter) Close() error {
	c.cw.Flush()
	return c.cw.Error()
}

// CSVSheet 是正在写入的唯一一张 CSV 表，WriteRow 与 *Sheet 同签名。
type CSVSheet struct{ c *CSVWriter }

// WriteRow 写一行；值转换口径：数字原样、bool 0/1、时间 "2006-01-02 15:04:05"、
// nil 空单元格、其余 fmt.Sprint 文本（含公式注入防护）。
func (s *CSVSheet) WriteRow(vals ...any) error {
	out := make([]string, 0, len(vals))
	for _, v := range vals {
		out = append(out, csvCell(v))
	}
	return s.write(out...)
}

func (s *CSVSheet) write(vals ...string) error {
	if err := s.c.cw.Write(vals); err != nil {
		return err
	}
	// 逐行冲刷：导出任务是长任务，尾部半截行不该因为进程退出而整体丢失。
	s.c.cw.Flush()
	return s.c.cw.Error()
}

func csvCell(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return csvGuard(t)
	case []byte:
		return csvGuard(string(t))
	case bool:
		if t {
			return "1"
		}
		return "0"
	case time.Time:
		return t.Format("2006-01-02 15:04:05")
	case int:
		return strconv.FormatInt(int64(t), 10)
	case int8, int16, int32, int64:
		return strconv.FormatInt(reflectInt(t), 10)
	case uint, uint8, uint16, uint32, uint64:
		return strconv.FormatUint(reflectUint(t), 10)
	case float32:
		return strconv.FormatFloat(float64(t), 'f', -1, 32)
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		return csvGuard(strings.TrimSpace(fmt.Sprint(t)))
	}
}

func csvGuard(s string) string {
	if dangerousPrefix(s) {
		return "'" + s
	}
	return s
}

package codegen

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"

	"nexadmin/core/response"
	"nexadmin/pkg/idgen"
	"nexadmin/pkg/scaffold"
)

// Service 是代码生成器的业务层。渲染无状态：读当前库的表结构或按定义合成，结果全在内存里；
// 唯一落库的是「保存的生成配置」（plg_codegen_config），让向导可以存一份下次继续改。
type Service struct {
	reader SchemaReader
	db     *gorm.DB

	// 编译校验缓存：go build / tsc 的结果按「生成内容哈希 + 项目根」复用，
	// 让 preview → install-plan → install 的同一次生成只真正编译一遍。
	valMu    sync.Mutex
	valCache map[string]validationCacheEntry
}

// NewService 创建服务。db 可为 nil（单测只渲染时）：配置读写随之不可用。
func NewService(r SchemaReader, db *gorm.DB) *Service { return &Service{reader: r, db: db} }

// TableInfo 是 GET /tables 的一项。
type TableInfo struct {
	Name string `json:"name"`
}

// SubTableSpec 是主子表模式的子表：Table 必须已有（子表不能凭空定义），
// ForeignKey 是子表里指向主表的 BIGINT *_id 列，子行随主表整存整取。
type SubTableSpec struct {
	Table      string         `json:"table" binding:"max=64"`
	ForeignKey string         `json:"foreignKey" binding:"max=64"`
	Columns    []ColumnConfig `json:"columns" binding:"max=200,dive"`
	// Define 非空时子表也按定义新建（生成物附带子表的三引擎迁移）；Table 可留空或填 biz_<name>。
	Define *TableDef `json:"define"`
}

// GenRequest 是 /preview 与 /download 的请求体。Table 与 Define 二选一：已有表给 Table，
// 新建表给 Define（生成物会附带三份迁移）。Columns 只提供每列的展示配置，
// 列的类型 / 可空 / 主键一律由服务端重新读库或按定义合成，不信任客户端。
// Sub 可选：给了就按主子表生成（子行编辑器 + 事务整存整取）。
type GenRequest struct {
	Table    string         `json:"table" binding:"max=64"`
	Module   string         `json:"module" binding:"required,max=64"`
	GoModule string         `json:"goModule" binding:"max=100"`
	Profile  string         `json:"profile" binding:"max=16"`
	Columns  []ColumnConfig `json:"columns" binding:"max=200,dive"`
	Define   *TableDef      `json:"define"`
	Sub      *SubTableSpec  `json:"sub"`
}

// SchemaRequest 是 /schema 的入参：已有表给 Table，新建表给 Define。
type SchemaRequest struct {
	Table  string    `json:"table" binding:"max=64"`
	Define *TableDef `json:"define"`
}

// badReq 把内部校验错误降级成统一的用户提示；诊断细节只随 Wrap 进日志，不直接回显。
func badReq(err error) error { return response.BadRequest("codegen.invalid_input").Wrap(err) }

// Tables 返回当前库的业务表（已排除 sys_* / plg_* / 迁移记录表等框架表与名字不合规的表）。
func (s *Service) Tables(ctx context.Context) ([]TableInfo, error) {
	all, err := s.reader.Tables(ctx)
	if err != nil {
		return nil, err
	}
	names := businessTables(all)
	out := make([]TableInfo, len(names))
	for i, n := range names {
		out[i] = TableInfo{Name: n}
	}
	return out, nil
}

// analyze 要求表名先过白名单，且必须出现在 Tables() 的结果集里。
func (s *Service) analyze(ctx context.Context, table string) (*Analysis, error) {
	if err := ValidTable(table); err != nil {
		return nil, badReq(err)
	}
	all, err := s.reader.Tables(ctx)
	if err != nil {
		return nil, err
	}
	found := false
	for _, n := range businessTables(all) {
		if n == table {
			found = true
			break
		}
	}
	if !found {
		return nil, response.NotFound("codegen.table_not_found", sanitizeComment(table))
	}
	raw, err := s.reader.Columns(ctx, table)
	if err != nil {
		return nil, err
	}
	a, err := analyze(table, raw)
	if err != nil {
		return nil, badReq(err)
	}
	return a, nil
}

// Columns 返回列信息与默认推荐配置。
func (s *Service) Columns(ctx context.Context, table string) (*TableSchema, error) {
	a, err := s.analyze(ctx, table)
	if err != nil {
		return nil, err
	}
	sc := a.schema()
	return &sc, nil
}

// Schema 返回列信息与默认推荐配置；已有表读库，新建表按定义合成。
func (s *Service) Schema(ctx context.Context, req SchemaRequest) (*TableSchema, error) {
	a, _, err := s.resolve(ctx, req.Table, req.Define)
	if err != nil {
		return nil, err
	}
	sc := a.schema()
	return &sc, nil
}

// resolve 解析入参：已有表读库；新建表用定义合成同形列信息。二选一，且新表模式必须带定义。
func (s *Service) resolve(ctx context.Context, table string, def *TableDef) (*Analysis, *tableDef, error) {
	if def != nil {
		if table != "" {
			return nil, nil, badReq(fmt.Errorf("table and define are mutually exclusive"))
		}
		td, err := def.normalize()
		if err != nil {
			return nil, nil, badReq(err)
		}
		a, err := analyze(td.table, td.rawColumns())
		if err != nil {
			return nil, nil, badReq(err)
		}
		return a, td, nil
	}
	if table == "" {
		return nil, nil, badReq(fmt.Errorf("either table or define is required"))
	}
	a, err := s.analyze(ctx, table)
	if err != nil {
		return nil, nil, err
	}
	return a, nil, nil
}

// Generate 校验请求并渲染全部文件（内存中，不落盘）。
func (s *Service) Generate(ctx context.Context, req GenRequest) (*Output, error) {
	_, out, err := s.generate(ctx, req)
	return out, err
}

// generate 同 Generate，但同时返回已校验的 Spec（安装时要用它的模块路径注册空导入）。
func (s *Service) generate(ctx context.Context, req GenRequest) (*Spec, *Output, error) {
	if err := ValidModule(req.Module); err != nil {
		return nil, nil, badReq(err)
	}
	root, _ := projectRoot()
	// 新建表没填迁移编号时自动取项目里下一个可用编号；子表与主表撞号时顺延到主表之后。
	if req.Define != nil && strings.TrimSpace(req.Define.Migration) == "" {
		req.Define.Migration = nextMigration(root, 0)
	}
	mainNum := 0
	if req.Define != nil {
		_, _ = fmt.Sscanf(strings.TrimSpace(req.Define.Migration), "%d", &mainNum)
	}
	if req.Sub != nil && req.Sub.Define != nil {
		raw := strings.TrimSpace(req.Sub.Define.Migration)
		if raw == "" {
			req.Sub.Define.Migration = nextMigration(root, mainNum)
		} else if mainNum > 0 {
			if n, err := strconv.Atoi(raw); err == nil && n == mainNum {
				// 与主表撞号：顺延到主表之后，避免两份迁移互相覆盖
				req.Sub.Define.Migration = nextMigration(root, mainNum)
			}
		}
	}
	a, def, err := s.resolve(ctx, req.Table, req.Define)
	if err != nil {
		return nil, nil, err
	}
	spec, err := buildSpec(a, req.GoModule, req.Module, req.Profile, req.Columns)
	if err != nil {
		return nil, nil, badReq(err)
	}
	if def != nil {
		spec.Migrations = def.migrations()
	}
	if req.Sub != nil {
		var subA *Analysis
		var subTD *tableDef
		if req.Sub.Define != nil {
			subTD, err = req.Sub.Define.normalize()
			if err != nil {
				return nil, nil, badReq(err)
			}
			if subTD.table == a.Table {
				return nil, nil, badReq(fmt.Errorf("sub table must differ from the main table"))
			}
			if req.Sub.Table != "" && req.Sub.Table != subTD.table {
				return nil, nil, badReq(fmt.Errorf("sub table %q does not match define %q", req.Sub.Table, subTD.table))
			}
			subA, err = analyze(subTD.table, subTD.rawColumns())
			if err != nil {
				return nil, nil, badReq(err)
			}
		} else {
			if req.Sub.Table == "" {
				return nil, nil, badReq(fmt.Errorf("sub table is required"))
			}
			if req.Sub.Table == a.Table {
				return nil, nil, badReq(fmt.Errorf("sub table must differ from the main table"))
			}
			subA, err = s.analyze(ctx, req.Sub.Table)
			if err != nil {
				return nil, nil, err
			}
		}
		sub, err := buildSubSpec(subA, req.Sub.ForeignKey, req.Sub.Columns, spec.Pascal)
		if err != nil {
			return nil, nil, badReq(err)
		}
		if sub.Tenant && !spec.Tenant {
			return nil, nil, badReq(fmt.Errorf("sub table %q is tenant-scoped but the main table is not", sub.Table))
		}
		if subTD != nil {
			spec.Migrations = append(spec.Migrations, subTD.migrations()...)
		}
		spec.Sub = sub
	}
	out, err := Render(spec)
	if err != nil {
		return nil, nil, response.Internal().Wrap(err)
	}
	s.validateOutput(ctx, spec, out, root)
	return spec, out, nil
}

// nextMigration 返回项目里下一个可用迁移编号；after 是本次已占用的最大编号（0 表示无）。
func nextMigration(root string, after int) string {
	n := 1
	if got, err := scaffold.NextMigrationNumber(root); err == nil {
		n = got
	}
	if after >= n {
		n = after + 1
	}
	return fmt.Sprintf("%03d", n)
}

// projectRoot 解析写入根目录：优先 NEXADMIN_ROOT 环境变量，否则用后端进程的工作目录
// （dev 模式 `go run ./cmd/server` 就是仓库根）。只有看起来像项目根（有 go.mod）的
// 目录才接受——写错地方比写不了更糟。
func projectRoot() (string, error) { return scaffold.ProjectRoot() }

// detectGoModule 是「Go 模块路径」留空时的 import 前缀：从项目根向上找最近的 go.mod，读它的 module 行。
// 母版里得到 nexadmin（与旧默认一致），派生项目里得到用户自己的模块路径——
// 写死 nexadmin 会让二开项目生成的代码 import 一个根本不存在的包。
func detectGoModule() (string, error) {
	m, err := scaffold.DetectGoModule()
	if err != nil {
		return "", response.BadRequest("codegen.install_no_root").Wrap(err)
	}
	return m, nil
}

// goModuleLine 读 go.mod 的 module 行（只认 `module <路径>` 单行写法）。
func goModuleLine(path string) (string, bool) { return scaffold.GoModuleLine(path) }

// Meta 是向导启动时读取的环境能力：是否允许直写项目，以及下一个可用迁移编号。
type Meta struct {
	InstallEnabled bool   `json:"installEnabled"`
	NextMigration  string `json:"nextMigration"`
}

// installEnabled 由环境变量 NEXADMIN_CODEGEN_INSTALL 控制（off/false/0/no 关闭），默认开启。
// 生产环境或共享部署可关掉直写项目，只保留预览与下载。
func installEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("NEXADMIN_CODEGEN_INSTALL"))) {
	case "off", "false", "0", "no":
		return false
	}
	return true
}

// Meta 返回当前环境的生成器能力。
func (s *Service) Meta() Meta {
	m := Meta{InstallEnabled: installEnabled(), NextMigration: "001"}
	if root, err := projectRoot(); err == nil {
		m.NextMigration = nextMigration(root, 0)
	}
	return m
}

// ---- 保存的生成配置 ----

// maxConfigs 是配置存量的上限：配置是给人工复用的小数据，超了就该清理，而不是无限堆。
const maxConfigs = 200

// ConfigForm 是保存生成配置的入参；Table 与 Define 二选一，与 GenRequest 同构。
type ConfigForm struct {
	Name     string         `json:"name" binding:"required,max=64"`
	Module   string         `json:"module" binding:"required,max=32"`
	GoModule string         `json:"goModule" binding:"max=100"`
	Profile  string         `json:"profile" binding:"max=16"`
	Table    string         `json:"table" binding:"max=64"`
	Define   *TableDef      `json:"define"`
	Columns  []ColumnConfig `json:"columns" binding:"max=200,dive"`
	Sub      *SubTableSpec  `json:"sub"`
}

// SavedConfig 是载入配置所需的最小形状（前端据此还原向导状态）。
type SavedConfig struct {
	ID        idgen.ID       `json:"id"`
	Name      string         `json:"name"`
	Module    string         `json:"module"`
	GoModule  string         `json:"goModule"`
	Profile   string         `json:"profile"`
	Table     string         `json:"table"`
	Define    *TableDef      `json:"define,omitempty"`
	Columns   []ColumnConfig `json:"columns"`
	Sub       *SubTableSpec  `json:"sub,omitempty"`
	UpdatedAt time.Time      `json:"updatedAt"`
}

// ListConfigs 列出全部保存的配置（按更新时间倒序）。
func (s *Service) ListConfigs(ctx context.Context) ([]SavedConfig, error) {
	if s.db == nil {
		return nil, response.Internal()
	}
	var rows []CodegenConfig
	if err := s.db.WithContext(ctx).Order("updated_at DESC, id DESC").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]SavedConfig, 0, len(rows))
	for _, r := range rows {
		out = append(out, r.view())
	}
	return out, nil
}

// SaveConfig 按名字保存（同名即更新）。上限 maxConfigs，防止无人清理的配置无限增长。
func (s *Service) SaveConfig(ctx context.Context, f ConfigForm) (*SavedConfig, error) {
	if s.db == nil {
		return nil, response.Internal()
	}
	f.Name = strings.TrimSpace(f.Name)
	if f.Name == "" {
		return nil, badReq(fmt.Errorf("config name is required"))
	}
	if err := ValidModule(f.Module); err != nil {
		return nil, badReq(err)
	}
	if f.GoModule != "" {
		if err := ValidGoModule(f.GoModule); err != nil {
			return nil, badReq(err)
		}
	}
	if err := ValidProfile(f.Profile); err != nil {
		return nil, badReq(err)
	}
	f.Profile = normalizeProfile(f.Profile)
	var n int64
	if err := s.db.WithContext(ctx).Model(&CodegenConfig{}).Count(&n).Error; err != nil {
		return nil, err
	}
	defineJSON, columnsJSON, subJSON := "", "", ""
	if f.Define != nil {
		td, err := f.Define.normalize()
		if err != nil {
			return nil, badReq(err)
		}
		raw, err := json.Marshal(f.Define)
		if err != nil {
			return nil, response.Internal().Wrap(err)
		}
		defineJSON = string(raw)
		f.Table = td.table
	}
	if len(f.Columns) > 0 {
		raw, err := json.Marshal(f.Columns)
		if err != nil {
			return nil, response.Internal().Wrap(err)
		}
		columnsJSON = string(raw)
	}
	if f.Sub != nil {
		raw, err := json.Marshal(f.Sub)
		if err != nil {
			return nil, response.Internal().Wrap(err)
		}
		subJSON = string(raw)
	}
	var row CodegenConfig
	err := s.db.WithContext(ctx).Where("name = ?", f.Name).First(&row).Error
	switch {
	case err == nil:
		row.Module, row.GoModule, row.Profile, row.Table = f.Module, f.GoModule, f.Profile, f.Table
		row.DefineJSON, row.ColumnsJSON, row.SubJSON = defineJSON, columnsJSON, subJSON
		if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
			return nil, err
		}
	case isNotFound(err):
		if n >= maxConfigs {
			return nil, response.BadRequest("codegen.config_too_many")
		}
		row = CodegenConfig{
			Name: f.Name, Module: f.Module, GoModule: f.GoModule, Profile: f.Profile, Table: f.Table,
			DefineJSON: defineJSON, ColumnsJSON: columnsJSON, SubJSON: subJSON,
		}
		if err := s.db.WithContext(ctx).Create(&row).Error; err != nil {
			return nil, err
		}
	default:
		return nil, err
	}
	v := row.view()
	return &v, nil
}

// DeleteConfig 删除一份保存的配置；不存在的 ID 忽略。
func (s *Service) DeleteConfig(ctx context.Context, id idgen.ID) error {
	if s.db == nil {
		return response.Internal()
	}
	return s.db.WithContext(ctx).Delete(&CodegenConfig{}, "id = ?", int64(id)).Error
}

// RenameConfig 修改一份保存的配置名称；重名报冲突，不改动其它字段。
func (s *Service) RenameConfig(ctx context.Context, id idgen.ID, name string) (*SavedConfig, error) {
	if s.db == nil {
		return nil, response.Internal()
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, badReq(fmt.Errorf("config name is required"))
	}
	var row CodegenConfig
	if err := s.db.WithContext(ctx).First(&row, int64(id)).Error; err != nil {
		if isNotFound(err) {
			return nil, response.NotFound("error.not_found")
		}
		return nil, err
	}
	if row.Name == name {
		v := row.view()
		return &v, nil
	}
	var dup int64
	if err := s.db.WithContext(ctx).Model(&CodegenConfig{}).Where("name = ? AND id <> ?", name, int64(id)).Count(&dup).Error; err != nil {
		return nil, err
	}
	if dup > 0 {
		return nil, response.Conflict("codegen.config_name_exists")
	}
	row.Name = name
	if err := s.db.WithContext(ctx).Save(&row).Error; err != nil {
		return nil, err
	}
	v := row.view()
	return &v, nil
}

// DeleteConfigs 批量删除保存的生成配置。逐条判断与单条 DeleteConfig 完全一致：一行配置自包含
// （表定义 / 列配置 / 子表都在同一行的 JSON 列里），既不引用别的表也没有「内置不可删」这类护栏，
// 所以批量也不新增判断；一条 DELETE 在 GORM 自带事务里走完，不会出现「删了一半」。
// plg_codegen_config 是平台级表（PlatformModel 没有 tenant_id 列），这里可钉的范围就是点名的 id 集合：
// 去掉 id IN 条件等于清掉所有人存过的配置。越权 / 已不存在的 id 删不到，也不计入实删数；
// 0 命中报不存在，不静默返回 deleted=0 让界面以为删成功了。
func (s *Service) DeleteConfigs(ctx context.Context, ids []idgen.ID) (int64, error) {
	if s.db == nil {
		return 0, response.Internal()
	}
	list := make([]int64, 0, len(ids))
	for _, id := range ids {
		list = append(list, int64(id))
	}
	res := s.db.WithContext(ctx).Where("id IN ?", list).Delete(&CodegenConfig{})
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, response.NotFound("error.not_found")
	}
	return res.RowsAffected, nil
}

func isNotFound(err error) bool { return errors.Is(err, gorm.ErrRecordNotFound) }

// view 把存储行还原成可载入的配置；JSON 损坏按缺失处理（配置坏了不该挡住列表）。
func (r CodegenConfig) view() SavedConfig {
	v := SavedConfig{ID: r.ID, Name: r.Name, Module: r.Module, GoModule: r.GoModule, Profile: normalizeProfile(r.Profile), Table: r.Table, UpdatedAt: r.UpdatedAt}
	if r.DefineJSON != "" {
		var d TableDef
		if json.Unmarshal([]byte(r.DefineJSON), &d) == nil {
			v.Define = &d
		}
	}
	if r.ColumnsJSON != "" {
		_ = json.Unmarshal([]byte(r.ColumnsJSON), &v.Columns)
	}
	if r.SubJSON != "" {
		var s SubTableSpec
		if json.Unmarshal([]byte(r.SubJSON), &s) == nil {
			v.Sub = &s
		}
	}
	return v
}

package plugin

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/gin-gonic/gin"

	"nexadmin/core"
)

type toggleTestModule struct{ name string }

func (m toggleTestModule) Name() string                        { return m.name }
func (toggleTestModule) Register(*gin.RouterGroup, *core.Deps) {}

func newToggleTestManager(t *testing.T, options Options) *Manager {
	t.Helper()
	root := t.TempDir()
	manifest := "id: demo\nname: 演示\nversion: 1.0.0\nedition: free\n"
	dir := filepath.Join(root, "plugins", "demo")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ManifestFile), []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}
	options.Root = root
	return newManager([]Plugin{{ID: "demo", Module: toggleTestModule{name: "demo"}}}, options)
}

// 启动时被运行期叠加层停用的免费插件：运行期启用必须清掉停用原因，并标记 NeedRestart
// （路由启动时没注册，在线启用无法补挂），此时不能出现在 ActiveIDs / 菜单里。
func TestEnableStartupDisabledPluginNeedsRestart(t *testing.T) {
	m := newToggleTestManager(t, Options{})
	root := m.opts.Root
	if err := saveDisabledOverlay(root, []string{"demo"}); err != nil {
		t.Fatal(err)
	}
	m = newManager([]Plugin{{ID: "demo", Module: toggleTestModule{name: "demo"}}}, Options{Root: root})

	e := m.entries["demo"]
	if e.info.Status != StatusDisabled || e.info.ReasonKey != reasonDisabledByOperator {
		t.Fatalf("启动停用状态不对: %+v", e.info)
	}
	if ids := m.ActiveIDs(); len(ids) != 0 {
		t.Fatalf("停用插件不应在 ActiveIDs: %v", ids)
	}
	if m.MenuVisible("demo") {
		t.Fatal("停用插件菜单不应可见")
	}

	info, err := m.SetEnabled("demo", true)
	if err != nil {
		t.Fatal(err)
	}
	if info.Status != StatusActive || !info.NeedRestart {
		t.Fatalf("在线启用未挂载插件应 active + NeedRestart，得到 %+v", info)
	}
	if info.Reason != "" || info.ReasonKey != "" || len(info.ReasonArgs) != 0 || info.ConfigDisabled {
		t.Fatalf("启用后残留停用原因: %+v", info)
	}
	if ids := m.ActiveIDs(); len(ids) != 0 {
		t.Fatalf("待重启的插件不应出现在 ActiveIDs: %v", ids)
	}
	if m.MenuVisible("demo") {
		t.Fatal("待重启的插件菜单不应显示为可用")
	}
	overlay, err := LoadDisabledOverlay(root)
	if err != nil || len(overlay) != 0 {
		t.Fatalf("启用后叠加层应清空: %v, %v", overlay, err)
	}

	info, err = m.SetEnabled("demo", false)
	if err != nil {
		t.Fatal(err)
	}
	if info.Status != StatusDisabled || info.NeedRestart {
		t.Fatalf("重启前再次停用应清掉待重启标记，得到 %+v", info)
	}
}

// 已挂载（启动时注册）的插件停用再启用立即生效，不带 NeedRestart。
func TestToggleMountedPluginTakesEffectImmediately(t *testing.T) {
	m := newToggleTestManager(t, Options{})
	m.mu.Lock()
	e := m.entries["demo"]
	e.viaApp = true
	e.live = true
	m.mu.Unlock()

	if !m.MenuVisible("demo") || !slices.Equal(m.ActiveIDs(), []string{"demo"}) {
		t.Fatal("已挂载的启用插件应可见且为 active")
	}
	info, err := m.SetEnabled("demo", false)
	if err != nil {
		t.Fatal(err)
	}
	if info.Status != StatusDisabled || info.ReasonKey != reasonDisabledByOperator || info.NeedRestart {
		t.Fatalf("停用状态不对: %+v", info)
	}
	if m.MenuVisible("demo") || len(m.ActiveIDs()) != 0 {
		t.Fatal("停用后菜单与 ActiveIDs 应立即关闭")
	}
	info, err = m.SetEnabled("demo", true)
	if err != nil {
		t.Fatal(err)
	}
	if info.Status != StatusActive || info.NeedRestart || info.ReasonKey != "" {
		t.Fatalf("重新启用已挂载插件应立刻恢复且无需重启: %+v", info)
	}
	if !m.MenuVisible("demo") || !slices.Equal(m.ActiveIDs(), []string{"demo"}) {
		t.Fatal("重新启用后菜单与 ActiveIDs 应恢复")
	}
}

func TestConfigDisabledCannotBeEnabledAtRuntime(t *testing.T) {
	m := newToggleTestManager(t, Options{DisabledPlugins: []string{"demo"}})
	info, err := m.SetEnabled("demo", true)
	if err != ErrDisabledByConfig {
		t.Fatalf("配置停用插件启用应返回 ErrDisabledByConfig，得到 %v", err)
	}
	if info.Status != StatusDisabled || !info.ConfigDisabled {
		t.Fatalf("配置停用插件状态不对: %+v", info)
	}
}

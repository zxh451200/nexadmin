package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"nexadmin/core/plugin/market"
)

// findRoot 从当前目录向上找包含 plugins/plugins.go 的项目根。
func findRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		if st, err := os.Stat(filepath.Join(dir, "plugins", "plugins.go")); err == nil && !st.IsDir() {
			return dir, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", errors.New("找不到项目根目录（需要 plugins/plugins.go），请在项目内运行")
		}
		dir = parent
	}
}

func cmdInstall(args []string, out io.Writer) error {
	fl := newFlags("install")
	force := fl.Bool("force", false, "已安装时覆盖，仍检查兼容性与本地改动")
	allowIncompatible := fl.Bool("allow-incompatible", false, "显式跳过框架版本兼容检查（运行时仍会拒绝不兼容插件）")
	allowModified := fl.Bool("allow-modified", false, "允许备份后覆盖本地修改或没有安装基线的插件")
	if err := fl.Parse(args); err != nil {
		return err
	}
	if fl.NArg() != 1 {
		return errors.New("用法: nexadmin plugin install [--force] [--allow-modified] [--allow-incompatible] <目录或zip>")
	}
	root, err := findRoot()
	if err != nil {
		return err
	}
	return market.WithProjectLock(root, func() error {
		id, err := market.Install(root, fl.Arg(0), market.InstallOptions{
			Overwrite: *force, AllowIncompatible: *allowIncompatible, AllowModified: *allowModified,
		})
		if err != nil {
			return err
		}
		if err := tidyDeps(root, out); err != nil {
			return fmt.Errorf("插件 %s 已安装，但 %w；请手动运行 go mod tidy 后再编译", id, err)
		}
		fmt.Fprintf(out, "插件 %s 已安装。请重新编译并重启。\n", id)
		return nil
	})
}

// tidyDeps 补齐插件新引入的 Go 依赖：主仓 go.mod 只保留框架自身依赖，
// 插件安装后不整理模块清单会直接编译失败。需要网络或模块缓存。
func tidyDeps(root string, out io.Writer) error {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, "go", "mod", "tidy")
	cmd.Dir = root
	cmd.Stdout = out
	cmd.Stderr = out
	if err := cmd.Run(); err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return errors.New("go mod tidy 超时（5 分钟）")
		}
		return fmt.Errorf("go mod tidy 失败: %w", err)
	}
	return nil
}

func cmdRemove(args []string, out io.Writer) error {
	fs := newFlags("remove")
	purge := fs.Bool("purge", false, "同时清理数据库：DROP plg_<id>_% 表并删除该插件的菜单（不可恢复）")
	allowUnmanaged := fs.Bool("allow-unmanaged", false, "仅用于移除旧版手工安装且不在台账中的源码；市场 UI 不提供此能力")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return errors.New("用法: nexadmin plugin remove [--purge] [--allow-unmanaged] <id>")
	}
	root, err := findRoot()
	if err != nil {
		return err
	}
	return market.WithProjectLock(root, func() error {
		err := market.ChangeSources(root, fs.Arg(0), func() error {
			if err := market.Remove(root, fs.Arg(0), market.RemoveOptions{Purge: *purge, AllowUnmanaged: *allowUnmanaged}, out); err != nil {
				return err
			}
			return tidyDeps(root, out)
		})
		if err != nil && *purge {
			return fmt.Errorf("%w；purge 已执行的数据库删除不在自动回退范围内", err)
		}
		return err
	})
}

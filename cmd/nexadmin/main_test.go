package main

import (
	"bytes"
	"strings"
	"testing"
)

// 显式求助不是错误：-h / --help / help 把用法打到 out 并正常返回（main 据此退出码 0）。
func TestRunHelpIsNotAnError(t *testing.T) {
	for _, args := range [][]string{{"-h"}, {"--help"}, {"help"}, {"plugin", "--help"}} {
		var out bytes.Buffer
		if err := run(args, &out); err != nil {
			t.Fatalf("run(%q): 求助不该报错，得到 %v", args, err)
		}
		if !strings.Contains(out.String(), "nexadmin new") {
			t.Errorf("run(%q): 没有打印用法，输出为 %q", args, out.String())
		}
	}
}

// 子命令的 -h 同样正常返回（参数说明走标准输出，由 newFlags 负责）。
func TestRunSubcommandHelpIsNotAnError(t *testing.T) {
	for _, args := range [][]string{{"new", "-h"}, {"new", "--help"}, {"plugin", "install", "-h"}, {"i18n", "check", "--help"}} {
		var out bytes.Buffer
		if err := run(args, &out); err != nil {
			t.Fatalf("run(%q): 求助不该报错，得到 %v", args, err)
		}
	}
}

// 什么都没输、或者命令拼错，仍然按错误退出。
func TestRunWithoutCommandIsError(t *testing.T) {
	for _, args := range [][]string{nil, {"no-such-command"}, {"plugin", "no-such-subcommand"}} {
		var out bytes.Buffer
		if err := run(args, &out); err == nil {
			t.Errorf("run(%q): 应该报错", args)
		}
	}
}

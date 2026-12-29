package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"nexadmin/core/plugin/market"
)

// upJournalFile 是升级事务留在恢复目录里的变更清单。
const upJournalFile = "journal.json"

// cmdUpgradeRecover 读取升级失败保留的 .nexadmin-recovery-* 目录，按 journal.json
// 把项目文件恢复回升级前状态（已有文件写回备份，事务新建的文件删除）。
//
//	nexadmin upgrade recover <恢复目录>
func cmdUpgradeRecover(args []string, out io.Writer) error {
	if len(args) != 1 || args[0] == "" || strings.HasPrefix(args[0], "-") {
		return errors.New("用法: nexadmin upgrade recover <恢复目录>（升级失败时提示的 .nexadmin-recovery-* 目录）")
	}
	return recoverUpgrade(args[0], out)
}

func readUpJournal(work string) ([]upTxnEntry, error) {
	raw, err := os.ReadFile(filepath.Join(work, upJournalFile))
	if err != nil {
		return nil, fmt.Errorf("读取恢复清单失败: %w", err)
	}
	var entries []upTxnEntry
	if err := json.Unmarshal(raw, &entries); err != nil {
		return nil, fmt.Errorf("解析恢复清单失败: %w", err)
	}
	return entries, nil
}

func recoverUpgrade(work string, out io.Writer) error {
	absWork, err := filepath.Abs(work)
	if err != nil {
		return err
	}
	st, err := os.Stat(absWork)
	if err != nil {
		return fmt.Errorf("恢复目录不存在: %w", err)
	}
	if !st.IsDir() {
		return fmt.Errorf("恢复路径不是目录: %s", work)
	}
	if !strings.HasPrefix(filepath.Base(absWork), ".nexadmin-recovery-") {
		return fmt.Errorf("不是升级恢复目录（目录名需以 .nexadmin-recovery- 开头）: %s", work)
	}
	root := filepath.Dir(absWork)
	entries, err := readUpJournal(absWork)
	if err != nil {
		return err
	}

	// 先整体校验恢复材料：路径合法、备份文件存在且哈希一致，避免恢复一半才发现材料缺失。
	for _, e := range entries {
		clean, err := upCleanPath(e.Path)
		if err != nil || strings.HasSuffix(clean, "/") {
			return fmt.Errorf("恢复清单包含非法路径 %q", e.Path)
		}
		if !e.Existed {
			continue
		}
		if e.Old == "" || !filepath.IsAbs(e.Old) || !upPathWithin(absWork, e.Old) {
			return fmt.Errorf("恢复清单中 %s 的备份路径不在恢复目录内: %q", e.Path, e.Old)
		}
		fi, err := os.Stat(e.Old)
		if err != nil || !fi.Mode().IsRegular() {
			return fmt.Errorf("恢复材料缺失: %s 的备份 %s", e.Path, e.Old)
		}
		if e.OldSHA256 != "" {
			sum, err := upHashFile(e.Old)
			if err != nil {
				return fmt.Errorf("计算备份哈希失败 %s: %w", e.Path, err)
			}
			if sum != e.OldSHA256 {
				return fmt.Errorf("恢复材料被改动（哈希不匹配）: %s", e.Path)
			}
		}
	}

	// 逆序恢复：与回滚一致，先处理后写入的文件。
	restored, removed := 0, 0
	var failures []error
	for i := len(entries) - 1; i >= 0; i-- {
		e := entries[i]
		dst := filepath.Join(root, filepath.FromSlash(e.Path))
		if e.Existed {
			if err := upRestoreFile(e.Old, dst, e.Mode); err != nil {
				failures = append(failures, fmt.Errorf("%s: %w", e.Path, err))
				continue
			}
			restored++
			continue
		}
		if err := os.Remove(dst); err != nil && !errors.Is(err, fs.ErrNotExist) {
			failures = append(failures, fmt.Errorf("%s: %w", e.Path, err))
			continue
		}
		removed++
	}
	if len(failures) > 0 {
		return fmt.Errorf("恢复未完成（%d 项失败，恢复材料仍保留在 %s，可修复后重试）: %w", len(failures), absWork, errors.Join(failures...))
	}
	if err := os.RemoveAll(absWork); err != nil {
		return fmt.Errorf("文件已恢复，但清理恢复目录失败: %w", err)
	}
	fmt.Fprintf(out, "恢复完成：写回 %d 个文件，删除 %d 个新建文件，已清理恢复目录 %s\n", restored, removed, absWork)
	return nil
}

// upPathWithin 报告 p 是否位于 base 目录内（解析符号链接前的词法判断）。
func upPathWithin(base, p string) bool {
	rel, err := filepath.Rel(base, p)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return false
	}
	return true
}

// upRestoreFile 把备份文件原子写回目标路径（同目录临时文件 + rename）。
func upRestoreFile(src, dst string, mode fs.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".nexadmin-recover-")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if err := tmp.Close(); err != nil {
		_ = os.Remove(name)
		return err
	}
	defer func() { _ = os.Remove(name) }()
	if err := market.CopyFile(src, name); err != nil {
		return err
	}
	if mode == 0 {
		mode = 0644
	}
	if err := os.Chmod(name, mode); err != nil {
		return err
	}
	return os.Rename(name, dst)
}

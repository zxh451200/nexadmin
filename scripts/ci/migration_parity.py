#!/usr/bin/env python3
"""迁移三方言一致性检查：对比 mysql / mariadb / postgres 迁移目录解析出的表、列与索引。

不执行 SQL、不连数据库——按顺序解析 CREATE TABLE、ALTER TABLE（ADD/DROP/MODIFY/CHANGE/
RENAME COLUMN、ADD/DROP INDEX|KEY|CONSTRAINT）、CREATE INDEX、DROP INDEX 语句，
跨文件累积成每个引擎的最终表结构，再比较表集合、列集合与索引集合。
不比对列类型表达式（各引擎类型名本就不同，且长度/默认值表达存在方言差异）。

用法：python3 scripts/ci/migration_parity.py [--root DIR]
退出码：发现漂移返回 1，迁移目录缺失返回 2。
"""

import argparse
import re
import sys
from pathlib import Path

ENGINES = ("mysql", "mariadb", "postgres")

CREATE_TABLE_RE = re.compile(
    r"^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`\"\[]?)(\w+)\1\s*\(", re.IGNORECASE)
ALTER_TABLE_RE = re.compile(
    r"^ALTER\s+TABLE\s+(?:ONLY\s+)?([`\"\[]?)(\w+)\1\s+(.+)$", re.IGNORECASE | re.DOTALL)
CREATE_INDEX_RE = re.compile(
    r"^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"
    r"([`\"\[]?)(\w+)\1\s+ON\s+(?:ONLY\s+)?([`\"\[]?)(\w+)\3", re.IGNORECASE)
DROP_INDEX_RE = re.compile(
    r"^DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([`\"\[]?)(\w+)\1"
    r"(?:\s+ON\s+([`\"\[]?)(\w+)\3)?", re.IGNORECASE)

IDENT = r"([`\"\[]?)(\w+)\1"
# 列定义里以这些关键字开头的条目是表级约束/索引，不是列
NON_COLUMN_HEADS = {
    "PRIMARY", "UNIQUE", "KEY", "INDEX", "CONSTRAINT", "FOREIGN",
    "CHECK", "EXCLUDE", "FULLTEXT", "SPATIAL",
}
# ALTER TABLE ... ADD 后面跟这些关键字时是索引/约束而不是列
ADD_INDEX_HEADS = {"CONSTRAINT", "INDEX", "KEY", "UNIQUE", "PRIMARY", "FOREIGN", "FULLTEXT", "SPATIAL", "CHECK"}


def strip_comments(sql: str) -> str:
    """去掉 -- 行注释与 /* */ 块注释，保留字符串/标识符引号内的内容。"""
    out = []
    i, n = 0, len(sql)
    quote = None
    while i < n:
        c = sql[i]
        if quote:
            out.append(c)
            if c == quote:
                if i + 1 < n and sql[i + 1] == quote:
                    out.append(sql[i + 1])
                    i += 2
                    continue
                quote = None
            i += 1
            continue
        if c in "'\"`":
            quote = c
            out.append(c)
            i += 1
            continue
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j < 0 else j
            continue
        if sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        out.append(c)
        i += 1
    return "".join(out)


def split_statements(sql: str) -> list:
    """按分号切分语句，忽略引号内的分号。"""
    stmts, cur = [], []
    quote = None
    for c in sql:
        if quote:
            cur.append(c)
            if c == quote:
                quote = None
            continue
        if c in "'\"`":
            quote = c
            cur.append(c)
            continue
        if c == ";":
            s = "".join(cur).strip()
            if s:
                stmts.append(s)
            cur = []
            continue
        cur.append(c)
    s = "".join(cur).strip()
    if s:
        stmts.append(s)
    return stmts


def split_top_level(text: str, sep: str = ",") -> list:
    """按顶层分隔符切分（括号内与引号内的分隔符不算）。"""
    parts, cur = [], []
    depth = 0
    quote = None
    for c in text:
        if quote:
            cur.append(c)
            if c == quote:
                quote = None
            continue
        if c in "'\"`":
            quote = c
            cur.append(c)
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
        if c == sep and depth == 0:
            parts.append("".join(cur))
            cur = []
            continue
        cur.append(c)
    parts.append("".join(cur))
    return parts


def body_of_create(stmt: str, start: int) -> str:
    """取 CREATE TABLE ... ( <body> ) 中与首个左括号配对的括号内容。"""
    depth = 0
    quote = None
    for i in range(start, len(stmt)):
        c = stmt[i]
        if quote:
            if c == quote:
                quote = None
            continue
        if c in "'\"`":
            quote = c
            continue
        if c == "(":
            depth += 1
            if depth == 1:
                begin = i + 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return stmt[begin:i]
    return stmt[start + 1:]


def ident_at(text: str):
    m = re.match(r"^\s*" + IDENT, text)
    if not m:
        return None
    return m.group(2).lower()


def new_table() -> dict:
    return {"cols": [], "indexes": set()}


def add_column(table: dict, col: str) -> None:
    if col not in table["cols"]:
        table["cols"].append(col)


def remove_column(table: dict, col: str) -> None:
    table["cols"] = [c for c in table["cols"] if c != col]


def apply_alter(schema: dict, table_name: str, actions: str) -> None:
    table = schema.setdefault(table_name, new_table())
    for raw in split_top_level(actions):
        action = raw.strip()
        if not action:
            continue
        head = action.split(None, 1)[0].upper()
        rest = action[len(head):].strip()
        if head == "ADD":
            sub = rest.split(None, 1)[0].upper() if rest else ""
            if sub in ADD_INDEX_HEADS:
                m = re.match(
                    r"^(?:(?:UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:INDEX|KEY|CONSTRAINT)\s+"
                    r"(?:IF\s+NOT\s+EXISTS\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
                if m:
                    table["indexes"].add(m.group(2).lower())
                continue
            m = re.match(r"^(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
            if m:
                add_column(table, m.group(2).lower())
        elif head == "DROP":
            sub = rest.split(None, 1)[0].upper() if rest else ""
            if sub in ("INDEX", "KEY"):
                m = re.match(r"^(?:INDEX|KEY)\s+(?:IF\s+EXISTS\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
                if m:
                    table["indexes"].discard(m.group(2).lower())
            elif sub in ("CONSTRAINT", "FOREIGN", "CHECK", "PRIMARY"):
                m = re.match(
                    r"^(?:CONSTRAINT|FOREIGN\s+KEY|CHECK|PRIMARY\s+KEY)\s+"
                    r"(?:IF\s+EXISTS\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
                if m:
                    table["indexes"].discard(m.group(2).lower())
            else:
                m = re.match(r"^(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
                if m:
                    remove_column(table, m.group(2).lower())
        elif head == "MODIFY":
            m = re.match(r"^(?:COLUMN\s+)?([`\"\[]?)(\w+)\1", rest, re.IGNORECASE)
            if m:
                add_column(table, m.group(2).lower())
        elif head in ("CHANGE", "RENAME"):
            if head == "RENAME":
                m = re.match(r"^(?:COLUMN\s+)?([`\"\[]?)(\w+)\1\s+TO\s+([`\"\[]?)(\w+)\3", rest, re.IGNORECASE)
            else:
                m = re.match(r"^(?:COLUMN\s+)?([`\"\[]?)(\w+)\1\s+([`\"\[]?)(\w+)\3", rest, re.IGNORECASE)
            if m:
                old, new = m.group(2).lower(), m.group(4).lower()
                if old in table["cols"]:
                    table["cols"] = [new if c == old else c for c in table["cols"]]
                else:
                    add_column(table, new)


def apply_statement(schema: dict, stmt: str) -> None:
    stmt = stmt.strip()
    if not stmt:
        return
    m = CREATE_TABLE_RE.match(stmt)
    if m:
        name = m.group(2).lower()
        body = body_of_create(stmt, m.end() - 1)
        table = new_table()
        for item in split_top_level(body):
            item = item.strip()
            if not item:
                continue
            col = ident_at(item)
            if not col or col.upper() in NON_COLUMN_HEADS:
                continue
            add_column(table, col)
        schema[name] = table
        return
    m = ALTER_TABLE_RE.match(stmt)
    if m:
        apply_alter(schema, m.group(2).lower(), m.group(3))
        return
    m = CREATE_INDEX_RE.match(stmt)
    if m:
        index_name, table_name = m.group(2).lower(), m.group(4).lower()
        schema.setdefault(table_name, new_table())["indexes"].add(index_name)
        return
    m = DROP_INDEX_RE.match(stmt)
    if m:
        index_name = m.group(2).lower()
        table_name = (m.group(4) or "").lower()
        if table_name:
            if table_name in schema:
                schema[table_name]["indexes"].discard(index_name)
        else:
            for table in schema.values():
                table["indexes"].discard(index_name)


def parse_sql(schema: dict, sql: str) -> None:
    for stmt in split_statements(strip_comments(sql)):
        apply_statement(schema, stmt)


def load_engine(mig_dir: Path, engine: str) -> dict:
    d = mig_dir / engine
    if not d.is_dir():
        # MariaDB 允许回退到 mysql 目录（与运行时规则一致）
        if engine == "mariadb" and (mig_dir / "mysql").is_dir():
            d = mig_dir / "mysql"
        else:
            return {}
    schema = {}
    for f in sorted(d.glob("*.sql")):
        parse_sql(schema, f.read_text(encoding="utf-8", errors="replace"))
    return schema


def compare(per_engine: dict) -> list:
    drift = []
    all_tables = sorted({t for schema in per_engine.values() for t in schema})
    for t in all_tables:
        for e in ENGINES:
            if t not in per_engine[e]:
                drift.append(f"表 {t}: {e} 缺失")
        have = [e for e in ENGINES if t in per_engine[e]]
        if len(have) < 2:
            continue
        base = have[0]
        for e in have[1:]:
            a, b = per_engine[base][t], per_engine[e][t]
            only_a = [c for c in a["cols"] if c not in b["cols"]]
            only_b = [c for c in b["cols"] if c not in a["cols"]]
            if only_a:
                drift.append(f"表 {t}: {base} 有而 {e} 缺列 {only_a}")
            if only_b:
                drift.append(f"表 {t}: {e} 有而 {base} 缺列 {only_b}")
            idx_a = sorted(a["indexes"] - b["indexes"])
            idx_b = sorted(b["indexes"] - a["indexes"])
            if idx_a:
                drift.append(f"表 {t}: {base} 有而 {e} 缺索引 {idx_a}")
            if idx_b:
                drift.append(f"表 {t}: {e} 有而 {base} 缺索引 {idx_b}")
    return drift


def run(root: Path) -> int:
    mig = root / "migrations" / "framework"
    if not mig.is_dir():
        print(f"migration parity: {mig} 不存在", file=sys.stderr)
        return 2

    per_engine = {e: load_engine(mig, e) for e in ENGINES}
    drift = compare(per_engine)
    if drift:
        print(f"migration parity: 发现 {len(drift)} 处方言漂移")
        for d in drift:
            print("  " + d)
        return 1
    n = sum(len(v) for v in per_engine.values())
    print(f"migration parity: 三方言一致（{len({t for s in per_engine.values() for t in s})} 张表，共 {n} 份解析）")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=".", help="仓库根目录")
    args = ap.parse_args()
    return run(Path(args.root))


if __name__ == "__main__":
    sys.exit(main())

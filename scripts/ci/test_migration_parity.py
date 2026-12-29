import io
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path

import migration_parity as mp


def write_migrations(root: Path, files: dict) -> Path:
    """files: {engine: {filename: sql}} -> 返回 root/migrations/framework"""
    mig = root / "migrations" / "framework"
    for engine, items in files.items():
        d = mig / engine
        d.mkdir(parents=True, exist_ok=True)
        for name, sql in items.items():
            (d / name).write_text(sql, encoding="utf-8")
    return mig


class ParseTests(unittest.TestCase):
    def test_create_table_columns_skip_constraints(self):
        schema = {}
        mp.parse_sql(schema, """
            -- 注释
            CREATE TABLE IF NOT EXISTS `sys_demo` (
              `id` BIGINT NOT NULL,
              `name` VARCHAR(64) DEFAULT 'a,b',
              `amount` DECIMAL(10, 2),
              PRIMARY KEY (`id`),
              UNIQUE KEY uk_name (`name`)
            );
        """)
        self.assertEqual(schema["sys_demo"]["cols"], ["id", "name", "amount"])
        self.assertEqual(schema["sys_demo"]["indexes"], set())

    def test_alter_add_drop_modify_change_multiline(self):
        schema = {}
        mp.parse_sql(schema, """
            CREATE TABLE t (id BIGINT, old_name VARCHAR(10), gone INT);
            ALTER TABLE t
              ADD COLUMN a INT NOT NULL DEFAULT 0,
              ADD COLUMN IF NOT EXISTS b TEXT,
              DROP COLUMN gone;
            ALTER TABLE `t` CHANGE COLUMN old_name new_name VARCHAR(20);
            ALTER TABLE t MODIFY COLUMN a BIGINT;
        """)
        self.assertEqual(schema["t"]["cols"], ["id", "new_name", "a", "b"])

    def test_alter_rename_column(self):
        schema = {}
        mp.parse_sql(schema, """
            CREATE TABLE t (id BIGINT, a INT);
            ALTER TABLE t RENAME COLUMN a TO b;
        """)
        self.assertEqual(schema["t"]["cols"], ["id", "b"])

    def test_indexes_create_and_drop_both_dialects(self):
        schema = {}
        # mysql 风格：DROP INDEX ... ON table
        mp.parse_sql(schema, """
            CREATE TABLE t (id BIGINT);
            CREATE UNIQUE INDEX uk_t ON t (id);
            ALTER TABLE t ADD INDEX idx_a (id);
            DROP INDEX uk_t ON t;
            ALTER TABLE t DROP KEY idx_a;
        """)
        self.assertEqual(schema["t"]["indexes"], set())
        # postgres 风格：DROP INDEX 不带 ON table
        schema2 = {}
        mp.parse_sql(schema2, """
            CREATE TABLE t (id BIGINT);
            CREATE INDEX idx_b ON t (id);
            DROP INDEX idx_b;
        """)
        self.assertEqual(schema2["t"]["indexes"], set())

    def test_statements_split_ignores_semicolon_in_string(self):
        schema = {}
        mp.parse_sql(schema, """
            CREATE TABLE t (id BIGINT, note VARCHAR(10) DEFAULT 'a;b');
            ALTER TABLE t ADD COLUMN extra INT;
        """)
        self.assertEqual(schema["t"]["cols"], ["id", "note", "extra"])

    def test_alter_across_files_accumulates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mig = write_migrations(root, {
                "mysql": {
                    "001_create.sql": "CREATE TABLE t (id BIGINT);",
                    "002_add.sql": "ALTER TABLE t ADD COLUMN a INT;",
                    "003_more.sql": "ALTER TABLE t ADD COLUMN b INT; ALTER TABLE t DROP COLUMN a;",
                }
            })
            schema = mp.load_engine(mig, "mysql")
            self.assertEqual(schema["t"]["cols"], ["id", "b"])


class ParityTests(unittest.TestCase):
    def run_main(self, files):
        with tempfile.TemporaryDirectory() as tmp:
            write_migrations(Path(tmp), files)
            out, err = io.StringIO(), io.StringIO()
            with redirect_stdout(out), redirect_stderr(err):
                code = mp.run(Path(tmp))
            return code, out.getvalue() + err.getvalue()

    def test_parity_ok(self):
        base = {
            "mysql": {"001.sql": "CREATE TABLE t (id BIGINT, a INT);\nCREATE INDEX idx_t ON t (a);\nALTER TABLE t ADD COLUMN b INT;"},
            "mariadb": {"001.sql": "CREATE TABLE t (id BIGINT, a INT, b INT);\nCREATE INDEX idx_t ON t (a);"},
            "postgres": {"001.sql": "CREATE TABLE t (id BIGINT, a INT);\nALTER TABLE t ADD COLUMN b INT;\nCREATE INDEX idx_t ON t (a);"},
        }
        code, output = self.run_main(base)
        self.assertEqual(code, 0, output)

    def test_detects_alter_column_drift(self):
        files = {
            "mysql": {"001.sql": "CREATE TABLE t (id BIGINT);\nALTER TABLE t ADD COLUMN b INT;"},
            "mariadb": {"001.sql": "CREATE TABLE t (id BIGINT);\nALTER TABLE t ADD COLUMN b INT;"},
            "postgres": {"001.sql": "CREATE TABLE t (id BIGINT);"},
        }
        code, output = self.run_main(files)
        self.assertEqual(code, 1)
        self.assertIn("缺列", output)
        self.assertIn("b", output)

    def test_detects_drop_column_drift(self):
        files = {
            "mysql": {"001.sql": "CREATE TABLE t (id BIGINT, old INT);\nALTER TABLE t DROP COLUMN old;"},
            "mariadb": {"001.sql": "CREATE TABLE t (id BIGINT, old INT);\nALTER TABLE t DROP COLUMN old;"},
            "postgres": {"001.sql": "CREATE TABLE t (id BIGINT, old INT);"},
        }
        code, output = self.run_main(files)
        self.assertEqual(code, 1)
        self.assertIn("old", output)

    def test_detects_index_drift(self):
        files = {
            "mysql": {"001.sql": "CREATE TABLE t (id BIGINT, a INT);\nCREATE INDEX idx_a ON t (a);"},
            "mariadb": {"001.sql": "CREATE TABLE t (id BIGINT, a INT);\nCREATE INDEX idx_a ON t (a);"},
            "postgres": {"001.sql": "CREATE TABLE t (id BIGINT, a INT);"},
        }
        code, output = self.run_main(files)
        self.assertEqual(code, 1)
        self.assertIn("缺索引", output)
        self.assertIn("idx_a", output)

    def test_detects_missing_table(self):
        files = {
            "mysql": {"001.sql": "CREATE TABLE t (id BIGINT);\nCREATE TABLE only_mysql (id BIGINT);"},
            "mariadb": {"001.sql": "CREATE TABLE t (id BIGINT);\nCREATE TABLE only_mysql (id BIGINT);"},
            "postgres": {"001.sql": "CREATE TABLE t (id BIGINT);"},
        }
        code, output = self.run_main(files)
        self.assertEqual(code, 1)
        self.assertIn("only_mysql", output)
        self.assertIn("postgres 缺失", output)

    def test_missing_migrations_dir_returns_2(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = io.StringIO()
            with redirect_stderr(out):
                code = mp.run(Path(tmp))
            self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()

import json
import os
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest


ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / "supabase" / "tests" / "operator_benefit_task5_local_identity.py"
COMPATIBILITY = ROOT / "supabase" / "tests" / "operator_benefit_task5_compatibility.sh"


class LocalIdentityCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.repo = self.root / "wrong-repository-basename"
        (self.repo / "supabase").mkdir(parents=True)
        (self.repo / "supabase" / "config.toml").write_text(
            'project_id = "configured-stack"\n[db]\nport = 65432\n', encoding="utf-8"
        )
        self.bin = self.root / "bin"
        self.bin.mkdir()
        self.log = self.root / "commands.log"
        self.status = {
            "API_URL": "http://127.0.0.1:65431",
            "DB_URL": "postgresql://postgres:hidden@127.0.0.1:65432/postgres",
        }
        self.labels = {
            "com.docker.compose.project": "configured-stack",
            "com.supabase.cli.project": "configured-stack",
            "com.supabase.cli.workdir": str(self.repo.resolve()),
        }
        self.write_shims()

    def tearDown(self):
        self.temp.cleanup()

    def executable(self, name, body):
        path = self.bin / name
        path.write_text("#!/usr/bin/env python3\n" + textwrap.dedent(body), encoding="utf-8")
        path.chmod(0o700)
        return path

    def write_shims(self):
        self.cli = self.executable("supabase-shim", """
            import os, sys
            from pathlib import Path
            Path(os.environ["COMMAND_LOG"]).open("a").write("supabase " + " ".join(sys.argv[1:]) + "\\n")
            if sys.argv[1] == "status":
                print(Path(os.environ["STATUS_JSON"]).read_text())
            sys.exit(0)
        """)
        self.docker = self.executable("docker-shim", """
            import os, sys
            from pathlib import Path
            Path(os.environ["COMMAND_LOG"]).open("a").write("docker " + " ".join(sys.argv[1:]) + "\\n")
            if sys.argv[1] == "ps":
                print(Path(os.environ["PS_NAMES"]).read_text(), end="")
            elif sys.argv[1] == "inspect":
                print(Path(os.environ["INSPECT_JSON"]).read_text())
            else:
                sys.exit(91)
        """)
        self.status_path = self.root / "status.json"
        self.ps_path = self.root / "ps.txt"
        self.inspect_path = self.root / "inspect.json"
        self.refresh_fixtures()

    def refresh_fixtures(self):
        self.status_path.write_text(json.dumps(self.status), encoding="utf-8")
        self.ps_path.write_text(
            "supabase_db_wrong-repository-basename\n"
            "supabase_db_decoy\n"
            "supabase_db_configured-stack\n",
            encoding="utf-8",
        )
        self.container_id = "a" * 64
        self.inspect_path.write_text(json.dumps([{
            "Id": self.container_id,
            "Name": "/supabase_db_configured-stack",
            "Config": {"Labels": self.labels},
            "State": {"Running": True},
        }]), encoding="utf-8")

    def environment(self):
        return {
            **os.environ,
            "COMMAND_LOG": str(self.log),
            "STATUS_JSON": str(self.status_path),
            "PS_NAMES": str(self.ps_path),
            "INSPECT_JSON": str(self.inspect_path),
        }

    def run_helper(self):
        return subprocess.run(
            ["python3", str(HELPER), "--repo", str(self.repo),
             "--cli", str(self.cli), "--docker", str(self.docker)],
            text=True, capture_output=True, env=self.environment(), timeout=10,
        )

    def test_exact_configured_identity_ignores_basename_and_other_running_candidates(self):
        result = self.run_helper()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), self.container_id)
        self.assertNotIn("hidden", result.stdout + result.stderr)

    def test_mismatched_config_label_fails_closed_without_exec(self):
        self.labels["com.supabase.cli.project"] = "other-stack"
        self.refresh_fixtures()
        result = self.run_helper()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr.strip(), "Task 5 compatibility: local stack identity mismatch")
        self.assertNotIn("docker exec", self.log.read_text())

    def test_mismatched_cli_database_url_fails_closed_without_exec(self):
        self.status["DB_URL"] = "postgresql://postgres:hidden@127.0.0.1:7777/postgres"
        self.refresh_fixtures()
        result = self.run_helper()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stderr.strip(), "Task 5 compatibility: local stack identity mismatch")
        self.assertNotIn("docker exec", self.log.read_text())

    def test_duplicate_exact_running_names_fail_closed_without_exec(self):
        self.ps_path.write_text(
            "supabase_db_configured-stack\nsupabase_db_configured-stack\n", encoding="utf-8"
        )
        result = self.run_helper()
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("docker exec", self.log.read_text())

    def test_invalid_project_id_fails_before_commands(self):
        (self.repo / "supabase" / "config.toml").write_text(
            'project_id = "configured stack"\n[db]\nport = 65432\n', encoding="utf-8"
        )
        result = self.run_helper()
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.log.exists())

    def test_compatibility_shell_stops_before_sql_when_cli_identity_mismatches(self):
        self.status["DB_URL"] = "postgresql://postgres:hidden@127.0.0.1:7777/postgres"
        self.refresh_fixtures()
        env = self.environment()
        env.update({
            "OPERATOR_TASK5_SUPABASE": str(self.cli),
            "OPERATOR_TASK5_DOCKER": str(self.docker),
        })
        result = subprocess.run(
            ["bash", str(COMPATIBILITY)], cwd=ROOT, text=True,
            capture_output=True, env=env, timeout=20,
        )
        self.assertNotEqual(result.returncode, 0)
        commands = self.log.read_text()
        self.assertIn("supabase start", commands)
        self.assertNotIn("db reset", commands)
        self.assertNotIn("docker exec", commands)


if __name__ == "__main__":
    unittest.main()

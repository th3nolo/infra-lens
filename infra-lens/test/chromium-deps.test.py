"""CLI tests; no network, no checkout builds."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CLI = Path(__file__).resolve().parents[1] / "bin" / "chromium-deps.py"
V8 = "450dd82220f9cbf0b8a414349c57be72f6913604"
MOUNT = "src/v8"
PREFIX = "vars = {'chromium_git':'https://chromium.googlesource.com','v8_revision':'" + V8 + "'}\n"
EXPR = "Var('chromium_git') + '/v8/v8.git' + '@' + Var('v8_revision')"
DEPS = PREFIX + "deps = {'src/v8': " + EXPR + "}\n"


class ChromiumDepsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.email", "test@example.test")
        self.git("config", "user.name", "Smoke test")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", self.repo, *args], text=True).strip()

    def snapshot(self, source):
        (self.repo / "DEPS").write_text(source, encoding="utf-8")
        self.git("add", "DEPS")
        self.git("commit", "--allow-empty", "-qm", "Track DEPS")
        return self.git("rev-parse", "HEAD")

    def query(self, pin, mount=MOUNT):
        run = subprocess.run([sys.executable, "-I", CLI, self.repo, "--revision", pin,
                              "--mount", mount], text=True, check=True, capture_output=True)
        return json.loads(run.stdout)

    def test_pinned_read_ignores_dirty_working_copy(self):
        pin = self.snapshot(DEPS)
        (self.repo / "DEPS").write_text(DEPS.replace(V8, "f" * 40), encoding="utf-8")
        result = self.query(pin)
        self.assertEqual(result["status"], "declared")
        self.assertEqual(result["consumerCommit"], pin)
        self.assertEqual(result["blob"], self.git("rev-parse", pin + ":DEPS"))
        self.assertEqual(result["sourceCommit"], V8)
        self.assertEqual(result["repositoryUrl"], "https://chromium.googlesource.com/v8/v8.git")
        self.assertEqual(result["mountLine"], 2)
        self.assertEqual(result["variableLines"], {"chromium_git": 1, "v8_revision": 1})

    def test_literal_libcxx_mount_and_prebuilt_artifact_are_distinct(self):
        libcxx = "src/third_party/libc++/src"
        artifact = "src/third_party/node/linux"
        upstream = "https://chromium.googlesource.com/external/github.com/llvm/llvm-project/libcxx.git"
        pin = self.snapshot("deps = " + repr({
            libcxx: upstream + "@" + V8,
            artifact: {"dep_type": "gcs", "bucket": "chromium-nodejs", "objects": []},
        }))
        source = self.query(pin, libcxx)
        self.assertEqual(source["repositoryUrl"], upstream)
        self.assertEqual(source["sourceCommit"], V8)
        self.assertEqual(self.query(pin, artifact)["status"], "unknown")
        for mount in ("src/../libc++", "src/./libc++", "src/libc%2b%2b", "src/libc++/../src", "/src/libc++", "src//libc++"):
            with self.subTest(mount=mount):
                bad = subprocess.run([sys.executable, "-I", CLI, self.repo, "--revision", pin,
                                      "--mount", mount], text=True, capture_output=True)
                self.assertEqual(bad.returncode, 2)
                self.assertIn("literal safe", bad.stderr)
                self.assertFalse(bad.stdout)

    def test_wrong_mount_and_short_or_missing_pin_cannot_pass(self):
        pin = self.snapshot(DEPS)
        self.assertEqual(self.query(pin, "src/bogus")["reason"], "mount-not-in-literal-deps")
        self.assertEqual(self.query("0" * 40)["status"], "unknown")
        self.assertEqual(self.query(self.snapshot(DEPS.replace(V8, V8[:8])))["status"], "unknown")

    def test_condition_mutation_duplicate_and_platform_override_cannot_pass(self):
        cases = [
            (PREFIX + "deps={'src/v8':{'url':" + EXPR + ",'condition':'checkout_x'}}", "conditional-mount"),
            (DEPS + "deps['src/v8']='anything'\n", "non-declarative-statement"),
            (DEPS + "deps={}\n", "reassignment-or-helper-shadowing"),
            (DEPS + "deps_os={'mac':{}}\n", "platform-overrides-present"),
            (DEPS.replace("deps = {", "deps = {'src/v8':'wrong',"), "nonliteral-or-duplicate-key"),
            (DEPS.replace("vars = {", "vars = {'v8_revision':'different',"), "nonliteral-or-duplicate-key"),
            (DEPS.replace("'src/v8':", "**x, 'src/v8':"), "dictionary-unpacking"),
            (DEPS.replace(EXPR, "'https://user@example.com/v8.git@" + V8 + "'"),
             "not-an-exact-https-commit-pin"),
        ]
        for source, reason in cases:
            with self.subTest(reason=reason):
                self.assertEqual(self.query(self.snapshot(source))["reason"], reason)

    def test_url_record_and_source_budget(self):
        source = PREFIX + "deps = {'src/v8':{'url':" + EXPR + ",'dep_type':'git'}}"
        self.assertEqual(self.query(self.snapshot(source))["sourceCommit"], V8)
        big = DEPS + "#" + ("a" * 1024 * 1024)
        self.assertEqual(self.query(self.snapshot(big))["reason"], "source-budget-exceeded")

    def test_missing_committed_blob_is_unknown(self):
        pin = self.snapshot(DEPS)
        blob = self.git("rev-parse", pin + ":DEPS")
        (self.repo / ".git" / "objects" / blob[:2] / blob[2:]).unlink()
        result = self.query(pin)
        self.assertEqual(result["status"], "unknown")
        self.assertEqual(result["reason"], "git-metadata-or-blob-unavailable")

    def test_repository_code_is_not_executed(self):
        side_effect = self.repo / "unexpected"
        bad = DEPS + "arbitrary = open(" + repr(str(side_effect)) + ", 'w')\n"
        self.assertEqual(self.query(self.snapshot(bad))["reason"], "unsupported-call")
        self.assertFalse(side_effect.exists())

    @unittest.skipIf(os.name == "nt", "Git symlinks need platform-specific privileges")
    def test_tracked_symlink_not_followed(self):
        self.snapshot(DEPS)
        (self.repo / "DEPS").unlink()
        (self.repo / "DEPS").symlink_to("/does-not-exist")
        self.git("add", "DEPS")
        self.git("commit", "-qm", "Make DEPS a symlink")
        self.assertEqual(self.query(self.git("rev-parse", "HEAD"))["reason"], "missing-or-nonregular-deps")


if __name__ == "__main__":
    unittest.main()

import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from privacy_check import Scanner, Terms, scan_worktrees


class PlaceholderNameTests(unittest.TestCase):
    def test_missing_name_marker_is_not_a_private_identity(self) -> None:
        for value in ("UNKNOWN", "unknown", " Unknown "):
            with self.subTest(value=value):
                terms = Terms()
                terms.add_name(value)
                self.assertTrue(terms.empty())
                terms.add_person(value)
                self.assertTrue(terms.empty())

    def test_names_containing_the_marker_still_get_checked(self) -> None:
        for value in ("UNKNOWN WEAVING", "UNKNOWN123"):
            with self.subTest(value=value):
                terms = Terms()
                terms.add_name(value)
                self.assertIn(value, terms.phrases)

    def test_distinctive_names_remain_private(self) -> None:
        terms = Terms()
        terms.add_person("FREEMONT DRIVER")
        self.assertIn("FREEMONT DRIVER", terms.phrases)
        self.assertIn("FREEMONT", terms.phrases)


class WorktreePrivacyTests(unittest.TestCase):
    def test_unstaged_and_untracked_comments_in_other_worktrees_are_reported_without_names(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = root / "first"
            second = root / "other checkout"
            subprocess.run(["git", "init", "-q", str(first)], check=True)
            (first / "example.cs").write_text("// Example\n", encoding="utf-8")
            subprocess.run(["git", "-C", str(first), "add", "example.cs"], check=True)
            subprocess.run(["git", "-C", str(first), "-c", "user.name=Test", "-c", "user.email=test@example.org",
                            "commit", "-qm", "test"], check=True)
            subprocess.run(["git", "-C", str(first), "worktree", "add", "-q", "--detach", str(second)], check=True)
            for path in (second / "example.cs", second / "draft.cs"):
                path.write_text("// Freemont Mills\n", encoding="utf-8")
            with patch("privacy_check.load_private_terms", return_value=((re.compile("Freemont Mills"), None), [])), \
                    patch("privacy_check.git", side_effect=lambda *args: subprocess.check_output(["git", "-C", str(first), *args])):
                scanner = Scanner()
                self.assertEqual(scan_worktrees(scanner), 2)
            self.assertEqual(len(scanner.problems), 2)
            for name in ("example.cs", "draft.cs"):
                self.assertTrue(any(f"[other checkout] {name}:1" in p for p in scanner.problems))
            self.assertNotIn("Freemont", str(scanner.problems))


if __name__ == "__main__":
    unittest.main()

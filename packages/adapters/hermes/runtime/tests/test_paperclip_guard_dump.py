"""Refus des gros vidages de fichier par le terminal dans un run Paperclip (rétro tokens 12/12)."""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

PLUGIN = Path(__file__).resolve().parents[2] / "plugins" / "paperclip-guard"
sys.path.insert(0, str(PLUGIN))

import pg_dump  # noqa: E402  # type: ignore[import-not-found]
import pg_guard  # noqa: E402  # type: ignore[import-not-found]

# {big} : 500 lignes, {small} : 50 lignes, {missing} : absent ; chemins absolus ou relatifs au workdir.
REFUSED = [
    "cat {big}",
    "cat -n {big}",
    "cat big.txt",
    "cd {dir} && cat big.txt",
    "cat {small} {big}",
    "cat < {big}",
    "cat *.txt",
    "rtk cat {big}",
    "cat {big} 2>&1",
    "cat {big} 2>/dev/null",
    "cat {big} | head -n 300",
    "cat {big} | head -300",
    "cat {big} | tee /dev/null",
    "head -n 300 {big}",
    "head -300 {big}",
    "head -n300 {big}",
    "head --lines=400 {big}",
    "tail -n 300 {big}",
    "tail -n +100 {big}",
    "tail -400 {big}",
    "sed -n '1,400p' {big}",
    "sed -n -e '10,300p' {big}",
    "sed -n '100,$p' {big}",
    "ls; cat {big}",
    "echo début\ncat {big}\necho fin",
]
ALLOWED = [
    "cat {small}",
    "cat {missing}",
    "cat <<'EOF' > {dir}/note.md\ncat {big}\nhead -n 900 {big}\nEOF",
    "cat <<EOF\nbonjour\nEOF",
    "cat > {dir}/out.txt",
    "cat {big} > {dir}/copy.txt",
    "cat {big} >> {dir}/copy.txt",
    "cat {big} > /dev/null 2>&1",
    "cat {big} | grep TODO",
    "cat {big} | wc -l",
    "cat {big} | jq .",
    "cat {big} | awk '{{print $1}}'",
    "cat {big} | head -n 50",
    "cat {big} | head",
    "cat {big} | tail -n 20",
    "cat {small} | head -n 500",
    "head -n 200 {big}",
    "head {big}",
    "head -c 100000 {big}",
    "head -n 500 {small}",
    "head -n 500 {big} | tail -n 20",
    "head -n 500 {big} | grep x",
    "tail -n 100 {big}",
    "tail -f {big}",
    "tail -n 500 -f {big}",
    "tail -F -n 500 {big}",
    "tail -n +400 {big}",
    "sed -n '1,200p' {big}",
    "sed -n '450,$p' {big}",
    "sed -n '1,400p' {small}",
    "sed 's/a/b/' {big} | grep b",
    "sed -i 's/a/b/' {big}",
    "sed -n '/TODO/p' {big}",
    "x=$(cat {big})",
    "diff <(cat {big}) {small}",
    "git log --oneline | head -n 500",
    "wc -l {big}",
    "grep -n TODO {big}",
    "pc comment MON-1 'cat {big}'",
    "git commit -m \"cat {big} et head -n 500 {big}\"",
    "cat 'unterminated",
]


class DumpTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        (self.dir / "big.txt").write_text("".join(f"ligne {i}\n" for i in range(500)))
        (self.dir / "small.txt").write_text("".join(f"ligne {i}\n" for i in range(50)))
        self.paths = {"big": str(self.dir / "big.txt"), "small": str(self.dir / "small.txt"),
                      "missing": str(self.dir / "absent.txt"), "dir": str(self.dir)}

    def check(self, command: str):
        return pg_dump.check("terminal", {"command": command.format(**self.paths), "workdir": str(self.dir)})

    def test_vidages_refuses(self):
        for command in REFUSED:
            with self.subTest(command=command):
                refusal = self.check(command)
                self.assertIsNotNone(refusal)
                self.assertIn("read_file", refusal[1])
                self.assertIn("search_files", refusal[1])

    def test_lectures_bornees_admises(self):
        for command in ALLOWED:
            with self.subTest(command=command):
                self.assertIsNone(self.check(command))

    def test_hors_terminal_ou_commande_absente(self):
        self.assertIsNone(pg_dump.check("read_file", {"path": self.paths["big"]}))
        self.assertIsNone(pg_dump.check("terminal", {"command": None}))
        self.assertIsNone(pg_dump.check("terminal", {}))

    def test_chemin_relatif_suit_terminal_cwd(self):
        self.assertIsNotNone(pg_dump.check("terminal", {"command": "cat big.txt"}, env={"TERMINAL_CWD": str(self.dir)}))

    def test_fichier_illisible_laisse_passer(self):
        locked = self.dir / "locked.txt"
        locked.write_text("x\n" * 500)
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o600)
        try:
            locked.open("rb").close()
            self.skipTest("lecture permise (root)")
        except PermissionError:
            pass
        self.assertIsNone(self.check(f"cat {locked}"))

    def test_seulement_dans_un_run_paperclip(self):
        args = {"command": f"cat {self.paths['big']}"}
        home = {"HERMES_HOME": str(self.dir / "home")}
        for key in ("PAPERCLIP_TASK_ID", "PAPERCLIP_RUN_ID"):
            with self.subTest(key=key):
                blocked = pg_guard.evaluate("terminal", args, env={key: "x", **home})
                self.assertEqual(blocked["action"], "block")
        self.assertIsNone(pg_guard.evaluate("terminal", args, env=home))
        log = (self.dir / "home" / "logs" / "paperclip-guard.jsonl").read_text()
        self.assertIn(pg_dump.MOTIF, log)



if __name__ == "__main__":
    unittest.main()

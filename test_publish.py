"""端到端测试，运行 python3 test_publish.py。"""

import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest


HERE = Path(__file__).resolve().parent
START = '<script type="application/json">'
TEMPLATE = "@@STYLE@@@@ICONS@@@@ART@@@@IMPORT@@@@APP@@" + START + "@@BOOK@@</script>"


class PublishTest(unittest.TestCase):
    def setUp(self):
        scratch = HERE / "pack-test"
        if not scratch.exists():
            scratch.mkdir()
            self.addCleanup(scratch.rmdir)
        folder = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        kit = self.root / "kit"
        kit.mkdir()
        shutil.copy(HERE / "publish.py", kit)
        (kit / "shell.html").write_text(TEMPLATE, encoding="utf-8")
        for asset in ("style.css", "icons.svg", "island.svg", "import.js", "app.js"):
            (kit / asset).write_bytes((asset + " @@BOOK@@ \\1\r\n").encode())
        self.source = self.root / "章节 源"
        self.source.mkdir()
        self.file = self.source / "2 青叶.md"
        self.file.write_bytes("\ufeff# 第 2 章　青叶\r\n\r\n首行\r\n续行\r\n***\r\n末段".encode())
        self.out = self.root / "build" / "读书.html"
        self.command = [sys.executable, "kit/publish.py", "--source", self.source.name,
                        "--out", "build/读书.html", "--id", "test-1", "--title", "R&D </script>",
                        "--author", "甲", "--volume", "Vol. I"]

    def build(self, success=True):
        run = subprocess.run(self.command, cwd=self.root, capture_output=True, timeout=8)
        self.assertEqual(run.returncode == 0, success, run.stderr.decode())
        return run.stderr.decode()

    def test_empty(self):
        self.command = [sys.executable, "kit/publish.py", "--empty", "--out", "build/读书.html", "--id", "same-id"]
        self.build()
        out = self.out.read_text().partition(START)[2].split("</script>")[0]
        self.assertEqual(json.loads(out), {"id": "same-id"})
        self.command.append("--watch")
        self.assertIn("--watch", self.build(False))

    def test_round_trip(self):
        body = '</ScRiPt><script>恶意内容</script>&\u2028B\u2029C @@APP@@ \\1'
        (self.source / "10-Chapter.MD").write_text("## The End\n\n" + body, encoding="utf-8")
        self.build()
        assets, _, tail = self.out.read_bytes().decode().partition(START)
        expected = "".join(name + " @@BOOK@@ \\1\r\n"
                           for name in ("style.css", "icons.svg", "island.svg", "import.js", "app.js"))
        self.assertEqual(assets, expected)
        self.assertTrue(tail.endswith("</script>"))
        data = tail[:-len("</script>")]
        self.assertFalse(set("<>&\u2028\u2029").intersection(data))
        self.assertEqual(json.loads(data), {
            "id": "test-1", "title": "R&D </script>", "volume": "Vol. I", "author": "甲",
            "chapters": [{"title": "第 2 章　青叶", "blocks": ["首行\n续行", "***", "末段"]},
                         {"title": "The End", "blocks": [body]}]})
        before = self.out.stat()
        self.build()
        self.assertEqual(before.st_ino, self.out.stat().st_ino)
        self.assertEqual(before.st_mtime_ns, self.out.stat().st_mtime_ns)

    def test_errors_keep_last_good_html(self):
        self.build()
        original = self.out.read_bytes()
        extra = self.source / "3.md"
        for invalid in ("", "#   \n\n无标题", "漏掉标题的正文\n# 新章\n正文", "## 只有分场\n***",
                        "# 新章\n内容\n## 第二个标题\n内容", "## 第 2 章　青叶\n文字",
                        "# 新章\n首行\n续行\n***\n末段"):
            with self.subTest(invalid=invalid):
                extra.write_text(invalid, encoding="utf-8")
                self.assertIn(extra.name, self.build(False))
                self.assertEqual(self.out.read_bytes(), original)
        extra.write_bytes(b"\xff")
        self.assertIn("UTF-8", self.build(False))
        extra.unlink()
        (self.root / "kit" / "shell.html").write_text(TEMPLATE.replace("@@BOOK@@", ""))
        self.assertIn("@@BOOK@@", self.build(False))
        self.file.unlink()
        self.assertIn(".md", self.build(False))
        self.assertEqual(self.out.read_bytes(), original)

    def test_watch(self):
        def until(condition):
            deadline = time.monotonic() + 8
            while not condition():
                self.assertLess(time.monotonic(), deadline)
                self.assertIsNone(child.poll())
                time.sleep(0.05)

        log = self.root / "watch.log"
        with log.open("wb") as stream, subprocess.Popen(
                self.command + ["--watch"], cwd=self.root, stdout=stream, stderr=stream) as child:
            try:
                until(self.out.exists)
                original = self.out.read_bytes()
                self.file.write_bytes(b"")
                until(lambda: "未更新" in log.read_text(encoding="utf-8"))
                self.assertEqual(original, self.out.read_bytes())
                self.file.write_bytes(b"## Untitled\n\nNew paragraph.")
                until(lambda: b"New paragraph." in self.out.read_bytes())
            finally:
                child.send_signal(signal.SIGINT)
                try:
                    child.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    child.kill()
            self.assertEqual(child.returncode, 0)


if __name__ == "__main__":
    unittest.main()

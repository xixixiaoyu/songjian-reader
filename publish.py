#!/usr/bin/env python3
"""构建独立的离线阅读器，可选附带一个目录中的 Markdown 章节。"""

import argparse
import json
from pathlib import Path
import re
import sys
import tempfile
import time


HERE = Path(__file__).resolve().parent
ASSETS = {"@@STYLE@@": "style.css", "@@ICONS@@": "icons.svg", "@@ART@@": "island.svg",
          "@@IMPORT@@": "import.js", "@@APP@@": "app.js"}


def natural_key(path):
    parts = re.split(r"(\d+)", path.name.casefold())
    return [int(p) if p.isdecimal() else p for p in parts], path.name


def snapshot(source):
    files = [p for p in source.iterdir() if p.suffix.casefold() == ".md" and p.is_file()]
    if not files:
        raise ValueError(f"{source} 中没有 .md 章节")
    result = []
    for path in sorted(files, key=natural_key):
        stat = path.stat()
        result.append((path, stat.st_ino, stat.st_size, stat.st_mtime_ns))
    return result


def read_chapter(path):
    try:
        text = path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError as e:
        raise ValueError(f"{path.name} 不是有效的 UTF-8 文本") from e
    first, _, body = text.strip().partition("\n")
    heading = re.fullmatch(r"#{1,2}\s+(\S.*)", first)
    if not heading:
        raise ValueError(f"{path.name} 首行必须是 # 标题 或 ## 标题")
    blocks, paragraph = [], []
    for line in body.split("\n") + [""]:
        token = line.strip()
        if re.match(r"^#{1,2}\s+", token):
            raise ValueError(f"{path.name} 有多个章节标题，请每章使用一个文件")
        if token and token != "***":
            paragraph.append(line)
            continue
        if paragraph:
            blocks.append("\n".join(paragraph).strip())
            paragraph.clear()
        if token:
            blocks.append(token)
    if not any(b != "***" for b in blocks):
        raise ValueError(f"{path.name} 没有正文")
    return {"title": heading[1].strip(), "blocks": blocks}


def read_chapters(state):
    chapters, titles, bodies = [], {}, {}
    for path, *_ in state:
        chapter = read_chapter(path)
        title = " ".join(chapter["title"].casefold().split())
        body = tuple(chapter["blocks"])
        if title in titles:
            raise ValueError(f"{path.name} 与 {titles[title]} 的章名重复")
        if body in bodies:
            raise ValueError(f"{path.name} 与 {bodies[body]} 的正文重复")
        titles[title] = bodies[body] = path.name
        chapters.append(chapter)
    return chapters


def render(book):
    # 防止书名或正文中的 </script> 提前结束 JSON 数据块。
    data = json.dumps(book, ensure_ascii=False, separators=(",", ":"))
    safe = data.translate({ord(c): f"\\u{ord(c):04x}" for c in "<>&\u2028\u2029"})
    shell = (HERE / "shell.html").read_bytes().decode("utf-8")
    values = {key: (HERE / name).read_bytes().decode("utf-8") for key, name in ASSETS.items()}
    values["@@BOOK@@"] = safe
    if "@@PDF@@" in shell:
        values["@@PDF@@"] = (HERE / "pdfcore/bundle.js").read_text(encoding="utf-8")
        values["@@PDFCSS@@"] = (HERE / "pdfcore/layer.css").read_text(encoding="utf-8")
    for key in values:
        if key not in shell:
            raise ValueError(f"shell.html 缺少 {key}")
    # 只替换模板本身的标记，保留素材与正文中的同名字符串及反斜杠。
    return re.sub("|".join(values), lambda m: values[m[0]], shell).encode("utf-8")


def publish(args, state):
    chapters = [] if args.empty else read_chapters(state)
    payload = dict(id=args.id)
    if chapters:
        payload.update(title=args.title, volume=args.volume, author=args.author, chapters=chapters)
    html = render(payload)
    out = args.out
    if out.exists() and out.read_bytes() == html:
        print(f"未变化，保留 {out}（{len(chapters)} 章）", flush=True)
        return
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        path = Path(temp) / out.name
        path.write_bytes(html)
        if not args.empty and snapshot(args.source) != state:
            raise ValueError("构建期间源文件有变化，请重试")
        path.replace(out)
    print(f"已生成 {out}（{len(chapters)} 章）", flush=True)


def watch(args):
    print("正在跟踪章节变化，更新后请重新打开 HTML。按 Ctrl+C 停止。", flush=True)
    previous = pending = error = None
    while True:
        try:
            state = snapshot(args.source)
            # 首次立即构建，后续等待两次扫描一致，避开编辑器写入的中间状态。
            if state != previous and (pending is None or state == pending):
                publish(args, state)
                previous = state
            pending, error = state, None
        except (ValueError, OSError) as e:
            if str(e) != error:
                print(f"未更新，{e}", file=sys.stderr, flush=True)
            error = str(e)
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--source", type=Path, help="章节目录，按文件名自然排序，每章一个 .md 文件")
    mode.add_argument("--empty", action="store_true", help="不附带书籍，保留指定书架标识")
    parser.add_argument("--out", type=Path, required=True, help="输出的 HTML 路径")
    parser.add_argument("--title", default="", help="书名")
    parser.add_argument("--volume", default="", help="卷名")
    parser.add_argument("--author", default="", help="作者")
    parser.add_argument("--id", required=True, help="阅读进度标识。同一本书追更时保持不变")
    parser.add_argument("--watch", action="store_true", help="在前台跟踪源目录变化并重新生成 HTML")
    args = parser.parse_args()
    if not args.id.strip() or (not args.empty and not args.title.strip()):
        parser.error("须指定书架标识，随书打包还须指定书名")
    if args.empty and (args.watch or args.title or args.author or args.volume):
        parser.error("空书架不接受 --watch 或书稿信息")
    if args.out.suffix.casefold() not in {".html", ".htm"} or args.out.resolve() == HERE / "shell.html":
        parser.error("输出必须是独立的 HTML 文件")
    try:
        if args.watch:
            watch(args)
        else:
            publish(args, None if args.empty else snapshot(args.source))
    except (ValueError, OSError) as e:
        parser.error(str(e))
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()

"""The text layer of scanned PDF pages as printed lines with their place on the page.

Usage: python -I pdf-text-layer.py <file.pdf> <page> [<page> ...]   (pages count from 1)
Writes JSON: { "<page>": { "width": points, "height": points, "lines": [ { "text", "left", "baseline", "size" } ] } }
Needs the pypdf package. The PDF is read as data only.
"""
import json
import sys

from pypdf import PdfReader


def page_lines(page):
    chunks = []

    def visit(text, cm, tm, font_dict, font_size):
        if not text.strip():
            return
        x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
        y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
        size = abs(tm[3] * cm[3]) or abs(tm[0] * cm[0]) or 10.0
        chunks.append((x, y, size, text))

    page.extract_text(visitor_text=visit)
    lines = []
    for x, y, size, text in chunks:
        line = lines[-1] if lines else None
        # Chunks of one printed line share a baseline; a new baseline starts a new line.
        if line is None or abs(line["baseline"] - y) > max(line["size"], size) * 0.5:
            line = {"left": x, "baseline": y, "size": size, "parts": []}
            lines.append(line)
        line["left"] = min(line["left"], x)
        line["size"] = max(line["size"], size)
        line["parts"].append(text)
    result = []
    for line in lines:
        text = "".join(line["parts"]).replace("\n", " ")
        # A soft hyphen marks a word divided at the end of the line: the print shows a hyphen.
        text = text.replace("\u00ad", "-")
        text = " ".join(text.split())
        if text:
            result.append({"text": text, "left": line["left"], "baseline": line["baseline"], "size": line["size"]})
    return result


def main():
    reader = PdfReader(sys.argv[1])
    out = {}
    for number in sys.argv[2:]:
        page = reader.pages[int(number) - 1]
        box = page.mediabox
        out[number] = {"width": float(box.width), "height": float(box.height), "lines": page_lines(page)}
    sys.stdout.reconfigure(encoding="utf-8")
    json.dump(out, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()

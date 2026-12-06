"""Build self-contained blueprint pages.

Edit files in docs/_src/ then run:  python build.py
Each page in _src/pages/ gets the shared CSS + JS inlined, so every output
HTML file works on its own (can be sent to someone as a single file).
"""
from pathlib import Path

ROOT = Path(__file__).parent
SRC = ROOT / "_src"

FONTS = ('<link rel="preconnect" href="https://fonts.googleapis.com">'
         '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
         '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700'
         '&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">')


def main():
    css = (SRC / "style.css").read_text(encoding="utf-8")
    js = (SRC / "decisions-data.js").read_text(encoding="utf-8") + "\n" + (SRC / "app.js").read_text(encoding="utf-8")
    head = FONTS + "\n<style>\n" + css + "\n</style>"
    scripts = "<script>\n" + js.replace("</script", "<\\/script") + "\n</script>"
    for page in sorted((SRC / "pages").glob("*.html")):
        html = page.read_text(encoding="utf-8")
        html = html.replace("<!--CB:HEAD-->", head).replace("<!--CB:SCRIPTS-->", scripts)
        (ROOT / page.name).write_text(html, encoding="utf-8")
        print("built", page.name, f"{len(html)//1024} KB")


if __name__ == "__main__":
    main()

"""Extract legacy styles verbatim, in cascade order, for incremental React migration."""
from pathlib import Path

root = Path(__file__).resolve().parents[2]
source = (root / "legacy" / "CM_Centre_R48_Export_Corrections.html").read_text(encoding="utf-8")
# Only real style elements outside embedded JS strings (which occur after the
# initial app markup and in later scripts). HTMLParser respects script context.
from html.parser import HTMLParser


class Styles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_style = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "style":
            self.in_style = True

    def handle_endtag(self, tag):
        if tag == "style":
            self.in_style = False

    def handle_data(self, data):
        if self.in_style:
            self.parts.append(data)


parser = Styles()
parser.feed(source)
destination = root.parent / "frontend" / "src" / "styles" / "legacy.css"
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text("/* Extracted from the original HTML in cascade order. */\n" + "\n".join(parser.parts), encoding="utf-8")
print(f"Extracted {len(parser.parts)} style segments to {destination}")

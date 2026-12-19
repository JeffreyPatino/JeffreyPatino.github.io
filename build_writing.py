#!/usr/bin/env python3
"""Deterministic static generator for Markdown articles in content/posts/.

Usage:
    python3 build_writing.py          # Rebuild writing/*.html and homepage cards
    python3 build_writing.py --check  # Exit non-zero if generated files are out of sync
"""

import glob
import html as html_lib
import os
import re
import sys

POSTS_DIR = os.path.join(os.path.dirname(__file__), "content", "posts")
OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "writing")
TEMPLATE_PATH = os.path.join(os.path.dirname(__file__), "templates", "article_template.html")
INDEX_PATH = os.path.join(os.path.dirname(__file__), "index.html")

HEADING_RE = re.compile(r"^(#{1,4})\s+(.*)$")
FENCE_RE = re.compile(r"^```([a-zA-Z0-9_-]*)\s*$")
HR_RE = re.compile(r"^(?:-{3,}|\*{3,}|_{3,})\s*$")
UL_RE = re.compile(r"^[-*]\s+(.*)$")
OL_RE = re.compile(r"^(\d+)\.\s+(.*)$")
TABLE_SEP_RE = re.compile(r"^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$")


def parse_frontmatter(content):
    frontmatter = {}
    body = content
    if content.startswith("---"):
        parts = content.split("---", 2)
        if len(parts) >= 3:
            fm_text = parts[1].strip()
            body = parts[2].strip()
            current_key = None
            for line in fm_text.split("\n"):
                line = line.rstrip()
                if not line or line.startswith("#"):
                    continue
                if ":" in line and not line.startswith(" "):
                    key, val = line.split(":", 1)
                    key = key.strip()
                    val = val.strip()
                    if val.startswith("[") and val.endswith("]"):
                        items = [item.strip().strip("'\"") for item in val[1:-1].split(",")]
                        frontmatter[key] = [i for i in items if i]
                    elif not val:
                        frontmatter[key] = []
                        current_key = key
                    else:
                        frontmatter[key] = val.strip("'\"")
                elif line.startswith("  - ") and current_key:
                    item = line.replace("  - ", "").strip().strip("'\"")
                    if isinstance(frontmatter[current_key], list):
                        frontmatter[current_key].append(item)
    return frontmatter, body


def render_inline(text):
    """Render inline code, links, bold, and italic with proper HTML escaping."""
    code_tokens = {}

    def stash_code(match):
        key = f"@@CODE{len(code_tokens)}@@"
        code_tokens[key] = f"<code>{html_lib.escape(match.group(1), quote=False)}</code>"
        return key

    escaped = re.sub(r"`([^`]+)`", stash_code, text)
    escaped = html_lib.escape(escaped, quote=False)

    def render_link(match):
        label = match.group(1)
        href = match.group(2).strip()
        safe_href = html_lib.escape(href, quote=True)
        if href.startswith(("http://", "https://")):
            return f'<a href="{safe_href}" target="_blank" rel="noopener noreferrer">{label}</a>'
        return f'<a href="{safe_href}">{label}</a>'

    escaped = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", render_link, escaped)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"(?<!\*)\*([^*]+?)\*(?!\*)", r"<em>\1</em>", escaped)

    for key, snippet in code_tokens.items():
        escaped = escaped.replace(key, snippet)

    return escaped


def split_table_row(line):
    row = line.strip()
    if row.startswith("|"):
        row = row[1:]
    if row.endswith("|"):
        row = row[:-1]
    return [cell.strip() for cell in row.split("|")]


def is_table_start(lines, idx):
    if idx + 1 >= len(lines):
        return False
    return "|" in lines[idx] and bool(TABLE_SEP_RE.match(lines[idx + 1].strip()))


def is_block_start(lines, idx):
    stripped = lines[idx].strip()
    if not stripped:
        return True
    if FENCE_RE.match(stripped) or HR_RE.match(stripped) or HEADING_RE.match(stripped):
        return True
    if stripped.startswith("> ") or stripped == ">":
        return True
    if UL_RE.match(stripped) or OL_RE.match(stripped):
        return True
    if is_table_start(lines, idx):
        return True
    return False


def consume_fenced_code(lines, idx):
    match = FENCE_RE.match(lines[idx].strip())
    lang = match.group(1) or "text"
    idx += 1
    code_lines = []
    while idx < len(lines) and not lines[idx].strip().startswith("```"):
        code_lines.append(lines[idx])
        idx += 1
    if idx < len(lines):
        idx += 1  # consume closing fence
    code_escaped = html_lib.escape("\n".join(code_lines).strip("\n"), quote=False)
    return f'<pre><code class="language-{html_lib.escape(lang, quote=True)}">{code_escaped}</code></pre>', idx


def simple_md_to_html(md_text):
    """Deterministic, zero-dependency Markdown-to-HTML parser supporting GFM tables, lists, code, and HRs."""
    lines = md_text.replace("\r\n", "\n").split("\n")
    out = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        # Fenced code block
        if FENCE_RE.match(stripped):
            code_html, i = consume_fenced_code(lines, i)
            out.append(code_html)
            continue

        # Horizontal rule
        if HR_RE.match(stripped):
            out.append("<hr>")
            i += 1
            continue

        # Heading
        heading_match = HEADING_RE.match(stripped)
        if heading_match:
            level = len(heading_match.group(1))
            out.append(f"<h{level}>{render_inline(heading_match.group(2).strip())}</h{level}>")
            i += 1
            continue

        # GFM pipe table
        if is_table_start(lines, i):
            headers = split_table_row(lines[i])
            i += 2  # skip header and separator
            body_rows = []
            while i < n and lines[i].strip() and "|" in lines[i]:
                body_rows.append(split_table_row(lines[i]))
                i += 1
            thead = "".join(f"<th>{render_inline(h)}</th>" for h in headers)
            tbody_rows = []
            for row in body_rows:
                padded = row + [""] * max(0, len(headers) - len(row))
                cells = "".join(f"<td>{render_inline(c)}</td>" for c in padded[: len(headers)])
                tbody_rows.append(f"<tr>{cells}</tr>")
            table_html = (
                '<div class="article__table-wrap">'
                f"<table><thead><tr>{thead}</tr></thead>"
                f"<tbody>{''.join(tbody_rows)}</tbody></table>"
                "</div>"
            )
            out.append(table_html)
            continue

        # Blockquote
        if stripped.startswith("> ") or stripped == ">":
            quote_lines = []
            while i < n and (lines[i].strip().startswith("> ") or lines[i].strip() == ">"):
                quote_lines.append(lines[i].strip()[1:].strip())
                i += 1
            out.append(f"<blockquote><p>{render_inline(' '.join(quote_lines))}</p></blockquote>")
            continue

        # Unordered list
        if UL_RE.match(stripped):
            items = []
            while i < n:
                m = UL_RE.match(lines[i].strip())
                if not m:
                    break
                item_parts = [render_inline(m.group(1).strip())]
                i += 1
                while i < n and lines[i].strip() and not is_block_start(lines, i):
                    item_parts.append(render_inline(lines[i].strip()))
                    i += 1
                items.append(f"<li>{' '.join(item_parts)}</li>")
            out.append("<ul>\n" + "\n".join(items) + "\n</ul>")
            continue

        # Ordered list (supports inline code blocks and continuation paragraphs within an item)
        if OL_RE.match(stripped):
            items = []
            while i < n:
                m = OL_RE.match(lines[i].strip())
                if not m:
                    break
                first_text = render_inline(m.group(2).strip())
                extra_blocks = []
                i += 1

                # Attach continuation lines, fenced code blocks, or follow-up prose belonging to this item
                while i < n:
                    cur = lines[i].strip()
                    if not cur:
                        # Look ahead: if next non-blank line is another numbered item, keep same <ol>
                        j = i + 1
                        while j < n and not lines[j].strip():
                            j += 1
                        if j < n and OL_RE.match(lines[j].strip()):
                            i = j
                            break
                        # Otherwise end of list
                        break
                    if FENCE_RE.match(cur):
                        code_html, i = consume_fenced_code(lines, i)
                        extra_blocks.append(code_html)
                        continue
                    if is_block_start(lines, i):
                        break
                    # Follow-up explanation line right after a code block inside the item
                    if extra_blocks:
                        para_lines = []
                        while i < n and lines[i].strip() and not is_block_start(lines, i):
                            para_lines.append(lines[i].strip())
                            i += 1
                        extra_blocks.append(f"<p>{render_inline(' '.join(para_lines))}</p>")
                    else:
                        first_text += " " + render_inline(cur)
                        i += 1

                if extra_blocks:
                    item_body = f"<p>{first_text}</p>\n" + "\n".join(extra_blocks)
                    items.append(f"<li>\n{item_body}\n</li>")
                else:
                    items.append(f"<li>{first_text}</li>")

            out.append("<ol>\n" + "\n".join(items) + "\n</ol>")
            continue

        # Standard paragraph
        para_lines = []
        while i < n and lines[i].strip() and not is_block_start(lines, i):
            para_lines.append(lines[i].strip())
            i += 1
        out.append(f"<p>{render_inline(' '.join(para_lines))}</p>")

    return "\n".join(out)


def build(check_mode=False):
    os.makedirs(POSTS_DIR, exist_ok=True)
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    if not os.path.exists(TEMPLATE_PATH):
        print(f"Error: Template not found at {TEMPLATE_PATH}", file=sys.stderr)
        sys.exit(1)

    with open(TEMPLATE_PATH, "r", encoding="utf-8") as f:
        template = f.read()

    md_files = sorted(glob.glob(os.path.join(POSTS_DIR, "*.md")))
    posts = []
    out_of_sync = []

    for filepath in md_files:
        with open(filepath, "r", encoding="utf-8") as f:
            raw_content = f.read()

        fm, body = parse_frontmatter(raw_content)
        title = fm.get("title", "Untitled")
        subtitle = fm.get("subtitle", "")
        date = fm.get("date", "Undated")
        slug = fm.get("slug", os.path.splitext(os.path.basename(filepath))[0])
        reading_time = fm.get("reading_time", "5 min")
        tags = fm.get("tags", [])
        summary = fm.get("summary", "")

        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",")]

        body_html = simple_md_to_html(body)
        tags_html = "".join(
            f'<span class="portfolio__tech">{html_lib.escape(t, quote=False)}</span>' for t in tags
        )

        description = summary or subtitle or title
        canonical_url = f"https://jeffreypatino.github.io/writing/{slug}.html"

        post_html = template
        post_html = post_html.replace("{{TITLE}}", html_lib.escape(title, quote=True))
        post_html = post_html.replace("{{SUBTITLE}}", html_lib.escape(subtitle, quote=False))
        post_html = post_html.replace("{{DESCRIPTION}}", html_lib.escape(description, quote=True))
        post_html = post_html.replace("{{CANONICAL_URL}}", html_lib.escape(canonical_url, quote=True))
        post_html = post_html.replace("{{DATE}}", html_lib.escape(date, quote=False))
        post_html = post_html.replace("{{READING_TIME}}", html_lib.escape(reading_time, quote=False))
        post_html = post_html.replace("{{TAGS_HTML}}", tags_html)
        post_html = post_html.replace("{{CONTENT}}", body_html)

        out_path = os.path.join(OUTPUT_DIR, f"{slug}.html")
        existing = None
        if os.path.exists(out_path):
            with open(out_path, "r", encoding="utf-8") as f:
                existing = f.read()

        if check_mode:
            if existing != post_html:
                out_of_sync.append(f"writing/{slug}.html")
        elif existing != post_html:
            with open(out_path, "w", encoding="utf-8") as f:
                f.write(post_html)
            print(f"Generated writing/{slug}.html")
        else:
            print(f"Up to date: writing/{slug}.html")

        posts.append(
            {
                "title": title,
                "subtitle": subtitle,
                "date": date,
                "slug": slug,
                "reading_time": reading_time,
                "tags_html": tags_html,
                "summary": summary,
                "filepath": filepath,
            }
        )

    posts.sort(key=lambda x: x["date"], reverse=True)

    cards_html = []
    if not posts:
        cards_html.append(
            """
        <article class="portfolio__card writing__card">
            <div class="portfolio__content">
                <div class="portfolio__info">
                    <h3 class="portfolio__title">Technical Deep Dives Coming Soon</h3>
                    <p class="portfolio__description">Detailed security analysis, reverse engineering breakdowns, and system architecture explorations will be posted here.</p>
                </div>
            </div>
        </article>
        """.strip()
        )
    else:
        for p in posts:
            card = f"""
            <article class="portfolio__card writing__card">
                <div class="portfolio__content">
                    <div class="portfolio__info">
                        <span class="writing__date"><i class="uil uil-calendar-alt"></i> {html_lib.escape(p['date'], quote=False)} &bull; {html_lib.escape(p['reading_time'], quote=False)} read</span>
                        <h3 class="portfolio__title">{html_lib.escape(p['title'], quote=False)}</h3>
                        <p class="portfolio__description">{html_lib.escape(p['summary'] or p['subtitle'], quote=False)}</p>
                        <div class="portfolio__technologies">
                            {p['tags_html']}
                        </div>
                        <a href="writing/{html_lib.escape(p['slug'], quote=True)}.html" class="portfolio__demo">
                            Read Deep Dive <i class="uil uil-arrow-right"></i>
                        </a>
                    </div>
                </div>
            </article>
            """
            cards_html.append(card.strip())

    writing_cards_block = "\n".join(cards_html)

    if os.path.exists(INDEX_PATH):
        with open(INDEX_PATH, "r", encoding="utf-8") as f:
            index_content = f.read()

        start_marker = "<!--==================== WRITING CARDS START ====================-->"
        end_marker = "<!--==================== WRITING CARDS END ====================-->"

        if start_marker in index_content and end_marker in index_content:
            pattern = re.escape(start_marker) + r".*?" + re.escape(end_marker)
            replacement = f"{start_marker}\n{writing_cards_block}\n{end_marker}"
            new_index_content = re.sub(pattern, replacement, index_content, flags=re.DOTALL)
            if check_mode:
                if new_index_content != index_content:
                    out_of_sync.append("index.html (writing cards)")
            elif new_index_content != index_content:
                with open(INDEX_PATH, "w", encoding="utf-8") as f:
                    f.write(new_index_content)
                print("Updated writing section cards in index.html")
            else:
                print("Up to date: index.html writing cards")
        else:
            print("Notice: Start/End markers for writing cards not yet added to index.html.")

    if check_mode:
        if out_of_sync:
            print(
                "Writing output is out of sync: "
                + ", ".join(out_of_sync)
                + ". Run `python3 build_writing.py`.",
                file=sys.stderr,
            )
            sys.exit(1)
        print("Writing articles and index.html cards are in sync.")


if __name__ == "__main__":
    build(check_mode="--check" in sys.argv)

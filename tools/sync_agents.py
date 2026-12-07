#!/usr/bin/env python3
""".claude/agents/*.md 의 직원 정보를 office.html 안의 직원 목록에 그대로 옮겨 적는다.

직원 파일을 고치거나 새로 만든 뒤에 이렇게 실행하세요:
    python3 tools/sync_agents.py
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AGENTS_DIR = ROOT / ".claude" / "agents"
OFFICE = ROOT / "office.html"
FIELDS = ["name", "korean_name", "department", "description", "bubble"]
BLOCK = re.compile(
    r'(<script id="agents-data" type="application/json">)(.*?)(</script>)', re.S
)


def read_frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    m = re.match(r"^---\s*\n(.*?)\n---\s*(\n|$)", text, re.S)
    if not m:
        raise ValueError(f"{path.name}: 맨 위에 --- 로 감싼 정보 칸이 없어요")
    data = {}
    for line in m.group(1).splitlines():
        if ":" not in line or line.startswith((" ", "\t", "#")):
            continue
        key, value = line.split(":", 1)
        data[key.strip()] = value.strip().strip('"').strip("'")
    missing = [f for f in FIELDS if not data.get(f)]
    if missing:
        raise ValueError(f"{path.name}: 빠진 항목 {', '.join(missing)}")
    return data


def load_agents() -> list:
    agents = []
    for path in sorted(AGENTS_DIR.glob("*.md")):
        fm = read_frontmatter(path)
        item = {f: fm[f] for f in FIELDS}
        item["file"] = f".claude/agents/{path.name}"
        agents.append(item)
    names = [a["name"] for a in agents]
    dupes = {n for n in names if names.count(n) > 1}
    if dupes:
        raise ValueError(f"이름이 겹치는 직원이 있어요: {', '.join(sorted(dupes))}")
    return agents


def main() -> int:
    agents = load_agents()
    html = OFFICE.read_text(encoding="utf-8")
    if not BLOCK.search(html):
        print("office.html 에서 직원 목록 칸(agents-data)을 찾지 못했어요", file=sys.stderr)
        return 1
    payload = json.dumps(agents, ensure_ascii=False, indent=1).replace("</", "<\\/")
    html = BLOCK.sub(lambda m: m.group(1) + "\n" + payload + "\n" + m.group(3), html, count=1)
    OFFICE.write_text(html, encoding="utf-8")
    print(f"office.html 에 직원 {len(agents)}명을 반영했어요.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

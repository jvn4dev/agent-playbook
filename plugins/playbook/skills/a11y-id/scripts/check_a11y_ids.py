#!/usr/bin/env python3
"""접근성 ID 상수 파일 검사기 + 등록표 행 생성기.

  check_a11y_ids.py --file <상수 파일> [--repo DIR] [--base REF] [--csv OUT]

- 문법 검사: --base(기본 HEAD) 이후 상수 파일에 새로 생긴 ID 문자열만 본다.
- 중복 검사: 파일 전체에서 글자가 완전히 같은 고정 ID.
- 직접 쓴 문자열 검사: --base 이후 뷰에 `accessibilityIdentifier("...")` 처럼 상수 없이 붙인 줄.
- --csv: 새 ID 를 등록표 행으로 써 준다. key_source·state·view·file 은 사람이 채운다.
문제가 있으면 종료 코드 1.
"""
import argparse
import csv
import re
import subprocess
import sys
from pathlib import Path

ROLES = ["Button", "Tab", "Option", "Swatch", "Toggle", "Slider", "Field", "Picker",
         "Cell", "Handle", "Area", "Link", "Label"]
BARE = {"root", "dimArea", "swatch"}
STRING = re.compile(r'"((?:[^"\\]|\\.)*)"')
INTERP = re.compile(r'\\\((?:[^()]|\([^()]*\))*\)')
SEGMENT = re.compile(r'^[A-Za-z0-9]+$')
RAW_USE = re.compile(r'\.(accessibilityIdentifier|a11y[A-Za-z]*)\(\s*"')
COLUMNS = ["id", "screen", "section", "control", "key_source", "role", "state",
           "view", "file", "shared", "status", "note"]


def git(repo, *args):
    return subprocess.run(["git", "-C", str(repo), "-c", "core.quotepath=off", *args], capture_output=True, text=True).stdout


def added_lines(repo, base, path=None):
    """[(file, line_no, text)] for lines added since base (working tree and untracked files included)."""
    args = ["diff", "-U0", base, "--"] + ([path] if path else ["*.swift"])
    out, cur, num = [], None, 0
    for line in git(repo, *args).splitlines():
        if line.startswith("+++ "):
            cur = line[6:] if line.startswith("+++ b/") else None
        elif line.startswith("@@"):
            match = re.search(r"\+(\d+)", line)
            num = int(match.group(1)) if match else 0
        elif line.startswith("+") and cur:
            out.append((cur, num, line[1:]))
            num += 1
    for name in git(repo, "ls-files", "--others", "--exclude-standard", "--", path or "*.swift").splitlines():
        out += [(name, num, text) for num, text in enumerate((repo / name).read_text().splitlines(), 1)]
    return out


def normalize(literal):
    """`\\(prefix).backButton` -> `{}.backButton`. Returns None for non-ID strings."""
    text = INTERP.sub("{}", literal)
    if not text or " " in text or "/" in text or "%" in text:
        return None
    return text


def check_grammar(text):
    parts = text.split(".")
    if len(parts) == 1:
        return None  # screen / popup / key name
    for part in parts:
        fixed = part.replace("{}", "")
        if fixed and not SEGMENT.match(fixed):
            return "영문·숫자 외 글자"
    if not 2 <= len(parts) <= 4:
        return "자리 수(2~4)"
    candidates = parts[1:]
    has_role = any(seg in BARE or any(seg.endswith(role) for role in ROLES) for seg in candidates)
    if not has_role:
        return "역할 접미어 없음"
    return None


def role_of(parts):
    for seg in reversed(parts):
        if seg in ("root", "dimArea"):
            return seg, seg
        if seg == "swatch":
            return "Swatch", seg
        for role in ROLES:
            if seg.endswith(role):
                return role, seg
    return "", ""


def to_row(text):
    display = text
    parts = text.split(".")
    if parts[0] == "{}":
        # 두 자리면 {prefix}.control, 그보다 길면 {screen}.section.control 로 본다. 틀리면 사람이 고친다.
        display = ("{prefix}" if len(parts) == 2 else "{screen}") + text[2:]
    display = display.replace(".{}", ".{key}")
    display = re.sub(r"\{\}", "{key}", display)
    segs = display.split(".")
    role, control = role_of(segs)
    idx = segs.index(control) if control in segs else len(segs) - 1
    screen = segs[0]
    section = segs[1] if idx >= 2 else ""
    return {"id": display, "screen": screen, "section": section, "control": control,
            "key_source": "TODO" if "{key}" in display else "", "role": role, "state": "",
            "view": "", "file": "", "shared": "Y" if display.startswith("{") else "",
            "status": "구현", "note": ""}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", required=True, help="저장소 기준 상수 파일 경로")
    parser.add_argument("--repo", default=".")
    parser.add_argument("--base", default="HEAD")
    parser.add_argument("--csv")
    args = parser.parse_args()
    repo = Path(args.repo).resolve()
    source = (repo / args.file).read_text()
    problems = []

    seen = {}
    for num, line in enumerate(source.splitlines(), 1):
        if line.lstrip().startswith("//"):
            continue
        for literal in STRING.findall(line.split("//")[0]):
            text = normalize(literal)
            if text and "." in text and "{}" not in text:
                if text in seen:
                    problems.append(f"중복 ID: {text} ({args.file}:{seen[text]} 과 :{num})")
                else:
                    seen[text] = num

    new_ids = []
    for _, num, line in added_lines(repo, args.base, args.file):
        if line.lstrip().startswith("//"):
            continue
        for literal in STRING.findall(line.split("///")[0].split(" // ")[0]):
            text = normalize(literal)
            if text is None:
                continue
            error = check_grammar(text)
            if error:
                problems.append(f"문법({error}): {literal} ({args.file}:{num})")
            elif "." in text:
                new_ids.append(text)

    for path, num, line in added_lines(repo, args.base):
        if path != args.file and RAW_USE.search(line):
            problems.append(f"상수 없이 문자열을 직접 씀: {path}:{num}: {line.strip()}")

    if args.csv:
        out = Path(args.csv)
        out.parent.mkdir(parents=True, exist_ok=True)
        with out.open("w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.DictWriter(handle, fieldnames=COLUMNS)
            writer.writeheader()
            for text in dict.fromkeys(new_ids):
                writer.writerow(to_row(text))
        print(f"등록표 행 {len(dict.fromkeys(new_ids))}개 → {out}")

    print(f"새 ID {len(new_ids)}개, 문제 {len(problems)}건")
    for problem in problems:
        print(" -", problem)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

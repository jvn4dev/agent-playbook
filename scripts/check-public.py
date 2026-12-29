#!/usr/bin/env python3
"""공개 저장소에 올리면 안 되는 것이 섞였는지 찾는다. 찾으면 1로 끝난다.

사용: check-public.py [--history]
  기본        지금 파일(추적 중이거나 새로 만든 것)
  --history   모든 커밋의 파일 내용, 커밋 메시지, 작성자까지. push 전에 훅이 돌린다

회사 이름, 동료, 티켓 접두어처럼 나만 아는 단어는 저장소 밖
~/.config/agent-playbook/denylist.txt 에 한 줄에 정규식 하나씩 적는다. 대소문자는 가리지 않는다.
"""
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
DENYLIST = pathlib.Path.home() / ".config/agent-playbook/denylist.txt"
RULES = [
    ("비밀 키", r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    ("GitHub 토큰", r"\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})"),
    ("AWS 키", r"\b(AKIA|ASIA)[0-9A-Z]{16}\b"),
    ("Google 키", r"\bAIza[0-9A-Za-z_-]{35}"),
    ("Slack 토큰·웹훅", r"\bxox[abeoprs]-[0-9A-Za-z-]{10,}|hooks\.slack\.com/services/[A-Z0-9]"),
    ("AI·도구 키", r"\b(sk|lin_api|figd|ol_api)[-_][A-Za-z0-9_-]{20,}"),
    ("JWT", r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ"),
    ("값이 적힌 비밀 설정", r"(?i)\b(password|passwd|secret|token|api_?key)\b[\"']?\s*[:=]\s*[\"'][^\"'\s$<{]{8,}[\"']"),
    ("이메일", r"\b[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com|anthropic\.com|example\.(?:com|org))[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|net|org|io|kr|dev|app|co)\b"),
    ("전화번호", r"\b01[016789][- ]?\d{3,4}[- ]?\d{4}\b"),
    ("내 홈 경로", r"/(?:Users|home)/(?!dev/|me/|you/|<)[a-z][A-Za-z0-9._-]+"),
    ("Slack ID", r"\b[CGTUW](?=[A-Z]*\d)[A-Z0-9]{8,10}\b"),
    ("기기·문서 UUID", r"\b[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\b"),
]


def git(*args: str, data: bytes = b"") -> bytes:
    return subprocess.run(["git", "-C", str(ROOT), *args], input=data, stdout=subprocess.PIPE, check=True).stdout


def load_rules():
    rules = [(name, re.compile(pattern)) for name, pattern in RULES]
    if DENYLIST.exists():
        for line in DENYLIST.read_text().splitlines():
            if line.strip() and not line.startswith("#"):
                rules.append(("금지어", re.compile(line.strip(), re.I)))
    else:
        print(f"알림: 금지어 목록이 없음 ({DENYLIST})", file=sys.stderr)
    return rules


def working_files():
    for name in git("ls-files", "-z", "--cached", "--others", "--exclude-standard").decode().split("\0"):
        path = ROOT / name
        if name and path.is_file() and not path.is_symlink():
            yield name, path.read_bytes()


def history():
    names = {}
    for line in git("rev-list", "--objects", "--all").decode().splitlines():
        sha, _, name = line.partition(" ")
        if name:
            names[sha] = name
    out = git("cat-file", "--batch", data="\n".join(names).encode() + b"\n") if names else b""
    pos = 0
    while pos < len(out):
        end = out.index(b"\n", pos)
        sha, kind, size = out[pos:end].decode().split()
        body = out[end + 1:end + 1 + int(size)]
        pos = end + 2 + int(size)
        if kind == "blob":
            yield f"{names[sha]} ({sha[:7]})", body
    if names:
        for entry in git("log", "--all", "--format=%h%x00%an <%ae> %cn <%ce>%n%B%x01").decode().split("\x01"):
            if entry.strip():
                sha, _, text = entry.strip().partition("\0")
                yield f"커밋 {sha}", text.encode()


def main() -> int:
    if set(sys.argv[1:]) - {"--history"}:
        print(__doc__, file=sys.stderr)
        return 2
    rules = load_rules()
    sources = list(working_files()) + (list(history()) if "--history" in sys.argv else [])
    found = 0
    for name, body in sources:
        for rule, pattern in rules:
            if pattern.search(name):
                found += 1
                print(f"{name}: 파일 이름 [{rule}]")
        if b"\0" in body:
            continue
        for number, line in enumerate(body.decode(errors="replace").splitlines(), 1):
            for rule, pattern in rules:
                match = pattern.search(line)
                if match:
                    found += 1
                    print(f"{name}:{number}: [{rule}] {match.group(0)[:60]}")
    print(f"검사한 항목 {len(sources)}개, 걸린 곳 {found}개", file=sys.stderr)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env bash
# install.sh: 이 저장소를 Claude Code와 Codex에 연결한다. 여러 번 돌려도 결과가 같다.
set -euo pipefail

usage() {
  cat <<'USAGE'
사용: ./install.sh [--with-external] [--dry-run]
      ./install.sh --uninstall [--dry-run]
  --with-external  guides/plugins.md의 외부 플러그인도 설치한다 (Claude Code)
  --dry-run        바꾸지 않고 할 일만 보여 준다
  --uninstall      이 스크립트가 연결한 것만 되돌린다. 외부 플러그인은 남긴다
USAGE
}

WITH_EXTERNAL=0; DRY_RUN=0; UNINSTALL=0
for arg in "$@"; do
  case "$arg" in
    --with-external) WITH_EXTERNAL=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
HOME_LINK="$HOME/agent-playbook"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
CODEX_DIR="${CODEX_HOME:-$HOME/.codex}"
MARKET=jvn4dev
MODS="context-check task-progress next-step work-map memo"
EXTERNAL_MARKETS="anthropics/claude-plugins-official Q00/ouroboros cursor/plugins"
EXTERNAL_PLUGINS="swift-lsp@claude-plugins-official context7@claude-plugins-official figma@claude-plugins-official
  vercel@claude-plugins-official frontend-design@claude-plugins-official ouroboros@ouroboros pstack@cursor-plugins"
IMPORT_LINE='@~/agent-playbook/AGENTS.md'

CODEX_BIN="$(command -v codex || true)"
CODEX_APP=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex
if [[ -z "$CODEX_BIN" && -x "$CODEX_APP" ]]; then CODEX_BIN="$CODEX_APP"; fi

say() { printf '  %s\n' "$*"; }
run() { if [[ $DRY_RUN == 1 ]]; then say "할 일: $*"; else "$@"; fi; }

# 플러그인 하나가 실패해도 나머지는 계속한다
try() {
  local output
  if [[ $DRY_RUN == 1 ]]; then say "할 일: $*"; return 0; fi
  if output="$("$@" 2>&1)"; then say "완료: ${*:2}"; else say "실패: ${*:2}"; printf '%s\n' "$output" | sed 's/^/    /'; FAILED=1; fi
}
FAILED=0

link() { # link <원본> <위치>
  if [[ "$(readlink "$2" || true)" == "$1" ]]; then say "그대로: $2"; return 0; fi
  if [[ -e "$2" || -L "$2" ]]; then say "건너뜀: $2 가 이미 있음. 쓰려면 직접 합친다 (원본 $1)"; return 0; fi
  run mkdir -p "$(dirname "$2")"
  run ln -s "$1" "$2"
  [[ $DRY_RUN == 1 ]] || say "연결: $2"
}
unlink_ours() { if [[ "$(readlink "$2" || true)" == "$1" ]]; then run rm "$2"; [[ $DRY_RUN == 1 ]] || say "해제: $2"; fi; }

add_import() {
  local file="$CLAUDE_DIR/CLAUDE.md"
  if grep -qxF "$IMPORT_LINE" "$file" 2>/dev/null; then say "그대로: $file"; return 0; fi
  if [[ $DRY_RUN == 1 ]]; then say "할 일: $file 끝에 '$IMPORT_LINE' 추가"; return 0; fi
  mkdir -p "$CLAUDE_DIR"
  if [[ -s "$file" && -n "$(tail -c1 "$file")" ]]; then printf '\n' >> "$file"; fi
  printf '%s\n' "$IMPORT_LINE" >> "$file"
  say "추가: $file"
}
remove_import() {
  local file="$CLAUDE_DIR/CLAUDE.md" rest
  grep -qxF "$IMPORT_LINE" "$file" 2>/dev/null || return 0
  if [[ $DRY_RUN == 1 ]]; then say "할 일: $file 에서 '$IMPORT_LINE' 제거"; return 0; fi
  rest="$(grep -vxF "$IMPORT_LINE" "$file" || true)"
  if [[ -n "$rest" ]]; then printf '%s\n' "$rest" > "$file"; else rm "$file"; fi
  say "제거: $file 의 import"
}

# CLAUDE_CODE_PLUGIN_DIRS로 이미 불러오는 모드를 또 설치하면 화면에 두 번 나온다
loaded_from_dir() {
  local dirs
  dirs="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1])).get("env",{}).get("CLAUDE_CODE_PLUGIN_DIRS",""))' "$CLAUDE_DIR/settings.json" 2>/dev/null || true)"
  [[ ":${CLAUDE_CODE_PLUGIN_DIRS:-}:$dirs:" == *"/$1:"* ]]
}

install_all() {
  local name
  echo "저장소"
  if [[ "$ROOT" != "$(cd "$HOME_LINK" 2>/dev/null && pwd -P || true)" ]]; then link "$ROOT" "$HOME_LINK"; fi
  if git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then run git -C "$ROOT" config core.hooksPath .githooks; fi

  echo "Claude Code"
  add_import
  if command -v claude >/dev/null; then
    try claude plugin marketplace add "$ROOT"
    for name in playbook $MODS; do
      if loaded_from_dir "$name"; then say "건너뜀: $name (CLAUDE_CODE_PLUGIN_DIRS로 이미 불러오는 중)"; else try claude plugin install "$name@$MARKET"; fi
    done
    if [[ $WITH_EXTERNAL == 1 ]]; then
      for name in $EXTERNAL_MARKETS; do try claude plugin marketplace add "$name"; done
      for name in $EXTERNAL_PLUGINS; do try claude plugin install "$name"; done
      link "$HOME_LINK/claude/rules/pstack-models.md" "$CLAUDE_DIR/rules/pstack-models.md"
    fi
  else
    say "건너뜀: claude 명령이 없음"
  fi

  echo "Codex"
  link "$HOME_LINK/AGENTS.md" "$CODEX_DIR/AGENTS.md"
  if [[ -n "$CODEX_BIN" ]]; then
    try "$CODEX_BIN" plugin marketplace add "$ROOT"
    try "$CODEX_BIN" plugin add "playbook@$MARKET"
  else
    say "건너뜀: codex 명령이 없음"
  fi

  cat <<'NEXT'

다음
  Claude Code 새 세션: /playbook:start
  Codex 새 스레드:     $ 를 눌러 playbook:start 선택
  프로젝트마다:        ~/agent-playbook/scripts/link-project.sh <프로젝트 폴더>
NEXT
}

uninstall_all() {
  local name installed
  echo "Claude Code"
  remove_import
  unlink_ours "$HOME_LINK/claude/rules/pstack-models.md" "$CLAUDE_DIR/rules/pstack-models.md"
  if command -v claude >/dev/null; then
    installed="$(claude plugin list --json 2>/dev/null || true)"
    for name in playbook $MODS; do
      if [[ "$installed" == *"\"$name@$MARKET\""* ]]; then try claude plugin uninstall "$name@$MARKET"; fi
    done
    if [[ "$(claude plugin marketplace list --json 2>/dev/null || true)" == *"\"$MARKET\""* ]]; then try claude plugin marketplace remove "$MARKET"; fi
  fi
  echo "Codex"
  unlink_ours "$HOME_LINK/AGENTS.md" "$CODEX_DIR/AGENTS.md"
  if [[ -n "$CODEX_BIN" ]] && grep -qF "[marketplaces.$MARKET]" "$CODEX_DIR/config.toml" 2>/dev/null; then
    try "$CODEX_BIN" plugin remove "playbook@$MARKET"
    try "$CODEX_BIN" plugin marketplace remove "$MARKET"
  fi
  echo "저장소"
  unlink_ours "$ROOT" "$HOME_LINK"
  say "저장소 폴더와 기록은 그대로 둠: $ROOT"
}

if [[ $UNINSTALL == 1 ]]; then uninstall_all; else install_all; fi
exit "$FAILED"

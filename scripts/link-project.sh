#!/usr/bin/env bash
# link-project.sh: 프로젝트의 기록과 프로필을 비공개 기록 저장소에 연결한다. 여러 번 돌려도 결과가 같다.
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
사용: link-project.sh [--claude-memory] [프로젝트 폴더]
  기록 저장소(기본 ~/agent-notes)에 <프로젝트>/{memory,features,plans,handoff}와 profile.md를 만들고
  프로젝트의 모든 워크트리에 .agents/notes, .agents/profile.md로 연결한다. git에서는 로컬로만 제외한다.
  --claude-memory  Claude Code의 자동 기억도 같은 곳에 저장한다 (.claude/settings.local.json)
  AGENT_NOTES=<폴더>  기록 저장소 위치를 바꾼다
USAGE
  exit 2
}

CLAUDE_MEMORY=0; PROJECT=.
for arg in "$@"; do
  case "$arg" in
    --claude-memory) CLAUDE_MEMORY=1 ;;
    -*) usage ;;
    *) PROJECT="$arg" ;;
  esac
done

say() { printf '%s\n' "$*"; }
git -C "$PROJECT" rev-parse --git-dir >/dev/null 2>&1 || { say "git 저장소가 아님: $PROJECT" >&2; exit 1; }

PLAYBOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
NOTES="${AGENT_NOTES:-$HOME/agent-notes}"
COMMON="$(git -C "$PROJECT" rev-parse --path-format=absolute --git-common-dir)"
# 폴더 이름은 기기마다 다를 수 있어 원격 저장소 이름을 쓴다
NAME="$(git -C "$PROJECT" remote get-url origin 2>/dev/null || true)"
if [[ -z "$NAME" ]]; then if [[ "$(basename "$COMMON")" == .git ]]; then NAME="$(dirname "$COMMON")"; else NAME="$COMMON"; fi; fi
NAME="${NAME%/}"; NAME="${NAME##*[/:]}"; NAME="${NAME%.git}"
TARGET="$NOTES/$NAME"

if [[ ! -d "$NOTES/.git" ]]; then
  mkdir -p "$NOTES"; git init -q -b main "$NOTES"
  say "기록 저장소를 만들었음: $NOTES"
  say "  비공개 원격 연결: gh repo create agent-notes --private --source '$NOTES'"
fi
mkdir -p "$TARGET/memory" "$TARGET/features" "$TARGET/plans" "$TARGET/handoff"
if [[ ! -e "$TARGET/memory/MEMORY.md" ]]; then
  printf '# 기억 색인\n\n한 줄에 하나씩 `- [이름](파일.md): 언제 읽어야 하는지`를 쓴다.\n' > "$TARGET/memory/MEMORY.md"
fi

exclude() {
  local file="$COMMON/info/exclude"
  git -C "$1" check-ignore -q "$2" 2>/dev/null && return 0
  mkdir -p "$COMMON/info"; printf '/%s\n' "$2" >> "$file"
}
link() { # link <워크트리> <상대 경로> <원본>
  local path="$1/$2"
  if [[ "$(readlink "$path" || true)" == "$3" ]]; then return 0; fi
  if [[ -e "$path" || -L "$path" ]]; then say "건너뜀: $path 가 이미 있음 (원본 $3)"; return 0; fi
  mkdir -p "$(dirname "$path")"; ln -s "$3" "$path"
  exclude "$1" "$2"
  say "연결: $path"
}
use_shared_memory() {
  local file="$1/.claude/settings.local.json" memory="$TARGET/memory"
  if [[ "$memory" == "$HOME/"* ]]; then memory="~/${memory#"$HOME/"}"; fi
  mkdir -p "$1/.claude"
  python3 -I - "$file" "$memory" <<'PY'
import json, os, sys
path, memory = sys.argv[1:]
data = json.load(open(path)) if os.path.exists(path) else {}
if data.get("autoMemoryDirectory") != memory:
    data["autoMemoryDirectory"] = memory
    with open(path, "w") as out:
        json.dump(data, out, ensure_ascii=False, indent=2)
        out.write("\n")
    print("자동 기억 위치 변경:", path)
PY
  exclude "$1" .claude/settings.local.json
}

while IFS= read -r tree; do
  if [[ ! -e "$tree/.git" ]]; then continue; fi
  link "$tree" .agents/notes "$TARGET"
  if ! git -C "$tree" ls-files --error-unmatch .agents/profile.md >/dev/null 2>&1; then
    if [[ ! -e "$TARGET/profile.md" ]]; then
      cp "$PLAYBOOK/plugins/playbook/skills/start/references/profile-template.md" "$TARGET/profile.md"
      say "프로필 양식을 만들었음. 값을 채운다: $TARGET/profile.md"
    fi
    link "$tree" .agents/profile.md "$TARGET/profile.md"
  fi
  if [[ $CLAUDE_MEMORY == 1 ]]; then use_shared_memory "$tree"; fi
done < <(git -C "$PROJECT" worktree list --porcelain | sed -n 's/^worktree //p')

say "기록: $TARGET"

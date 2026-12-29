#!/usr/bin/env bash
# ios-sim.sh: iOS 앱을 시뮬레이터에서 빌드·구동·관찰·정리하는 검증 헬퍼. 사용법은 ../SKILL.md.
set -euo pipefail

log() { printf '[ios-sim] %s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

usage() {
  cat >&2 <<'USAGE'
사용: ios-sim.sh <command> [args]
  init                  설정 양식 만들기
  build                 시뮬레이터용 빌드 (새 run을 시작한다)
  up                    boot + install + log start + launch
  boot | install | launch
  doctor                설정·설치본·프로세스가 이 run의 것인지 읽기 전용 점검
  open <url>            딥링크 + OS 확인 알럿 자동 수락
  tap <axe 옵션>        --label '텍스트' | --id <identifier> | -x <x> -y <y>
  press <x> <y> [초]    길게 누르기(기본 1초)
  type '<text>'         커서가 있는 입력란에 입력. 한국어 자판이면 한글, 영어 자판이면 영문
  swipe up|down|left|right
  ui [raw]              화면의 접근성 라벨 목록(raw면 전체 JSON)
  tabs                  하단 탭 선택 상태 (홈=1 검색=0 …)
  shot <name>           스크린샷
  log start|stop        앱 로그
  defaults …            앱 UserDefaults read/write/delete
  grant <service>       권한 부여 (photos, camera, …)
  cleanup               이 run이 켠 것만 정리. 증거는 남긴다
  prune                 오래된 run 폴더 삭제 (이름에 티켓 ID가 있으면 남긴다)
  evidence              증거 폴더 경로
설정: .agents/ios-sim.conf 또는 .agents/notes/ios-sim.conf. 같은 이름의 환경변수가 우선한다. 동시에 여러 개를 돌리면 SIM_RUN_ID와 SIM_UDID를 나눈다.
USAGE
  exit 2
}

[[ $# -ge 1 ]] || usage
COMMAND="$1"; shift

PROJECT_ROOT="${SIM_ROOT:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)}"
CONFIG="${SIM_CONFIG:-$PROJECT_ROOT/.agents/ios-sim.conf}"
# 비공개 기록 저장소를 연결한 프로젝트는 설정도 거기에 둬서 다른 기기로 따라가게 한다
if [[ -z "${SIM_CONFIG:-}" && ! -f "$CONFIG" && -d "$PROJECT_ROOT/.agents/notes" ]]; then CONFIG="$PROJECT_ROOT/.agents/notes/ios-sim.conf"; fi

cmd_init() {
  [[ -e "$CONFIG" ]] && die "이미 있음: $CONFIG"
  mkdir -p "$(dirname "$CONFIG")"
  cat > "$CONFIG" <<'CONF'
# SIM_WORKSPACE나 SIM_PROJECT 중 하나를 쓴다
SIM_WORKSPACE=MyApp.xcworkspace
SIM_PROJECT=
SIM_SCHEME=MyApp-Debug
SIM_CONFIGURATION=Debug
SIM_BUNDLE_ID=com.example.myapp.dev
# .app 이름
SIM_PRODUCT=MyApp
# 비우면 가장 새 iOS의 꺼져 있는 iPhone을 고른다
SIM_UDID=
# tabs가 읽을 탭 이름. 비우면 화면의 탭을 모두 보여 준다
SIM_TABS=
CONF
  log "만들었음: $CONFIG. 값을 채운 뒤 build"
}
if [[ "$COMMAND" == init ]]; then cmd_init; exit 0; fi

# 설정 파일은 실행하지 않고 정해진 키만 읽는다. 남의 저장소에 든 파일이 명령을 실행하지 못하게 한다.
load_config() {
  [[ -f "$CONFIG" ]] || die "설정 없음: $CONFIG (ios-sim.sh init)"
  local line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    key="${line%%=*}"; value="${line#*=}"
    key="${key//[[:space:]]/}"
    value="${value#"${value%%[![:space:]]*}"}"; value="${value%"${value##*[![:space:]]}"}"
    value="${value%\"}"; value="${value#\"}"
    case "$key" in
      SIM_WORKSPACE|SIM_PROJECT|SIM_SCHEME|SIM_CONFIGURATION|SIM_BUNDLE_ID|SIM_PRODUCT|SIM_UDID|SIM_TABS|SIM_OPEN_LABEL|SIM_KEEP_DAYS|SIM_LAUNCH_WAIT|SIM_DERIVED|SIM_EVIDENCE_ROOT) ;;
      *) die "모르는 설정: $key ($CONFIG)" ;;
    esac
    [[ -n "${!key:-}" ]] || printf -v "$key" '%s' "$value"
  done < "$CONFIG"
}
load_config
for required in SIM_SCHEME SIM_BUNDLE_ID SIM_PRODUCT; do [[ -n "${!required:-}" ]] || die "설정에 $required 가 필요함"; done

SIM_CONFIGURATION="${SIM_CONFIGURATION:-Debug}"
SIM_KEEP_DAYS="${SIM_KEEP_DAYS:-14}"
SIM_LAUNCH_WAIT="${SIM_LAUNCH_WAIT:-8}"
SIM_DERIVED="${SIM_DERIVED:-$HOME/Library/Developer/Xcode/DerivedData/$SIM_PRODUCT-verify}"
SIM_DERIVED="${SIM_DERIVED/#\~/$HOME}"
SIM_EVIDENCE_ROOT="${SIM_EVIDENCE_ROOT:-$PROJECT_ROOT/.agents/verify}"
SIM_EVIDENCE_ROOT="${SIM_EVIDENCE_ROOT/#\~/$HOME}"
APP="$SIM_DERIVED/Build/Products/$SIM_CONFIGURATION-iphonesimulator/$SIM_PRODUCT.app"

# 에이전트의 셸은 명령마다 환경변수를 잃는다. build가 연 run을 파일에 적어 두고 나머지 명령이 이어 쓴다.
CURRENT="$SIM_EVIDENCE_ROOT/.current-run"
if [[ -z "${SIM_RUN_ID:-}" ]]; then
  if [[ "$COMMAND" != build && -f "$CURRENT" ]]; then SIM_RUN_ID="$(cat "$CURRENT")"; else SIM_RUN_ID="$(date +%Y%m%d-%H%M%S)"; fi
fi
EVIDENCE="$SIM_EVIDENCE_ROOT/$SIM_RUN_ID"
STATE="$EVIDENCE/run.state"

ignore_evidence() {
  local rel="${SIM_EVIDENCE_ROOT#"$PROJECT_ROOT"/}" exclude
  [[ "$rel" != "$SIM_EVIDENCE_ROOT" ]] || return 0
  git -C "$PROJECT_ROOT" check-ignore -q "$rel" 2>/dev/null && return 0
  exclude="$(git -C "$PROJECT_ROOT" rev-parse --path-format=absolute --git-path info/exclude 2>/dev/null)" || return 0
  mkdir -p "$(dirname "$exclude")"
  printf '/%s/\n' "$rel" >> "$exclude"
  log "증거 폴더를 로컬 제외 목록에 넣음: /$rel/"
}

state_get() { grep -E "^$1=" "$STATE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
state_set() { grep -vE "^$1=" "$STATE" > "$STATE.tmp" 2>/dev/null || true; printf '%s=%s\n' "$1" "$2" >> "$STATE.tmp"; mv "$STATE.tmp" "$STATE"; }

pick_udid() {
  xcrun simctl list devices available -j | python3 -I -c '
import json, re, sys
best = []
for runtime, devices in json.load(sys.stdin)["devices"].items():
    found = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not found: continue
    for device in devices:
        name = device["name"]
        if name.startswith("iPhone"):
            # 화면이 두 개인 접이식 모델은 스크린샷이 검게 나올 수 있어 번호가 붙은 일반 모델을 먼저 고른다
            best.append((bool(re.match(r"iPhone \d", name)), device["state"] == "Shutdown", int(found[1]), int(found[2]), name.endswith("Pro"), device["udid"]))
if best: print(max(best)[-1])'
}

need_axe() { command -v axe >/dev/null || die "axe 없음. brew install cameroncooke/axe/axe"; }
sim_state() { xcrun simctl list devices | grep "$SIM_UDID" | sed -E 's/.*\((Booted|Shutdown|Shutting Down)\).*/\1/' || true; }
executable() { /usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$APP/Info.plist" 2>/dev/null || echo "$SIM_PRODUCT"; }
running_pid() { pgrep -f "$SIM_UDID.*/$SIM_PRODUCT.app/$(executable)" | sed -n 1p || true; }

take_shot() {
  xcrun simctl io "$SIM_UDID" screenshot "$1" >/dev/null 2>&1
  [[ "${SIM_SHOT_FULL:-0}" == 1 ]] && return 0
  local width; width="$(sips -g pixelWidth "$1" 2>/dev/null | awk '/pixelWidth/{print $2}')"
  if [[ -n "$width" && "$width" -gt 800 ]]; then sips --resampleWidth $((width / 2)) "$1" >/dev/null 2>&1 || true; fi
}

cmd_prune() {
  [[ -d "$SIM_EVIDENCE_ROOT" ]] || return 0
  local dir name
  while IFS= read -r dir; do
    name="$(basename "$dir")"
    if [[ -z "$dir" || "$name" =~ [A-Z]+-[0-9]+ || "$dir" == "$EVIDENCE" ]]; then continue; fi
    rm -rf "$dir"; log "prune: $name (${SIM_KEEP_DAYS}일 지남)"
  done < <(find "$SIM_EVIDENCE_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime +"$SIM_KEEP_DAYS" 2>/dev/null)
}

# 빌드가 Package.resolved를 바꾸거나 지울 수 있다. 빌드 전 내용으로 되돌리되, Xcode가 켜져 있으면 덮어쓰이므로 알리기만 한다.
restore_resolved() {
  local file="$1" snapshot="$2"
  if [[ -f "$snapshot" ]] && ! cmp -s "$snapshot" "$file"; then
    if pgrep -x Xcode >/dev/null; then log "주의: 빌드가 Package.resolved를 바꿈. Xcode를 끈 뒤 'cp $snapshot $file'"; return 0; fi
    cp "$snapshot" "$file"; log "Package.resolved를 빌드 전 내용으로 되돌림"
  fi
  rm -f "$snapshot"
}

cmd_build() {
  cmd_prune
  local container=() resolved logf="$EVIDENCE/build.log" snapshot="$EVIDENCE/Package.resolved.prebuild"
  if [[ -n "${SIM_WORKSPACE:-}" ]]; then
    container=(-workspace "$SIM_WORKSPACE"); resolved="$PROJECT_ROOT/$SIM_WORKSPACE/xcshareddata/swiftpm/Package.resolved"
  elif [[ -n "${SIM_PROJECT:-}" ]]; then
    container=(-project "$SIM_PROJECT"); resolved="$PROJECT_ROOT/$SIM_PROJECT/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
  else
    die "설정에 SIM_WORKSPACE나 SIM_PROJECT가 필요함"
  fi
  if [[ -f "$resolved" ]]; then cp "$resolved" "$snapshot"; fi
  log "빌드: $SIM_SCHEME (로그 $logf)"
  # -sdk는 주지 않는다. 워치 타깃까지 iOS SDK로 강제되어 링크가 실패한다.
  ( cd "$PROJECT_ROOT" && xcodebuild "${container[@]}" -scheme "$SIM_SCHEME" -configuration "$SIM_CONFIGURATION" \
      -destination "platform=iOS Simulator,id=$SIM_UDID" -derivedDataPath "$SIM_DERIVED" build > "$logf" 2>&1 ) || true
  restore_resolved "$resolved" "$snapshot"
  grep -q "\*\* BUILD SUCCEEDED \*\*" "$logf" || { grep -E "error:|BUILD FAILED" "$logf" | head -20 >&2; die "빌드 실패: $logf"; }
  [[ -d "$APP" ]] || die "산출물 없음: $APP (SIM_PRODUCT 확인)"
  tail -200 "$logf" > "$logf.tmp" && mv "$logf.tmp" "$logf"
  log "BUILD SUCCEEDED"
}

cmd_boot() {
  local state; state="$(sim_state)"
  [[ -n "$state" ]] || die "시뮬레이터 없음: $SIM_UDID (xcrun simctl list devices available)"
  if [[ "$state" == Booted ]]; then
    [[ -n "$(state_get booted_by_us)" ]] || state_set booted_by_us 0
  else
    xcrun simctl boot "$SIM_UDID"; state_set booted_by_us 1
  fi
  xcrun simctl bootstatus "$SIM_UDID" -b >/dev/null
  log "시뮬레이터 준비됨: $SIM_UDID"
}

cmd_install() {
  [[ -d "$APP" ]] || die "앱 없음: $APP. 먼저 build"
  xcrun simctl install "$SIM_UDID" "$APP"
  xcrun simctl get_app_container "$SIM_UDID" "$SIM_BUNDLE_ID" >/dev/null || die "설치 확인 실패 (SIM_BUNDLE_ID 확인)"
  log "설치됨: $SIM_BUNDLE_ID"
}

cmd_launch() {
  xcrun simctl terminate "$SIM_UDID" "$SIM_BUNDLE_ID" 2>/dev/null || true
  local out pid
  out="$(xcrun simctl launch "$SIM_UDID" "$SIM_BUNDLE_ID" "$@")"
  pid="${out##*: }"
  state_set app_pid "$pid"; state_set launched_by_us 1
  sleep "$SIM_LAUNCH_WAIT"
  kill -0 "$pid" 2>/dev/null || die "실행 직후 종료됨(pid $pid). app.log 확인"
  take_shot "$EVIDENCE/00-launch.png"
  log "실행됨 pid=$pid, $EVIDENCE/00-launch.png"
}

cmd_up() { cmd_boot; cmd_install; cmd_log start; cmd_launch; }

cmd_doctor() {
  local ok=1 state installed ours pid
  log "Xcode: $(xcodebuild -version 2>/dev/null | sed -n 1p)"
  state="$(sim_state)"; log "시뮬레이터 $SIM_UDID: ${state:-없음}"; [[ "$state" == Booted ]] || ok=0
  if installed="$(xcrun simctl get_app_container "$SIM_UDID" "$SIM_BUNDLE_ID" 2>/dev/null)"; then
    ours="$(shasum "$APP/$(executable)" 2>/dev/null | cut -d' ' -f1)"
    if [[ -n "$ours" && "$ours" == "$(shasum "$installed/$(executable)" | cut -d' ' -f1)" ]]; then log "설치본 = 로컬 산출물"; else log "FAIL: 설치된 앱이 로컬 산출물과 다름"; ok=0; fi
  else log "FAIL: 앱 미설치"; ok=0; fi
  pid="$(running_pid)"; log "앱 프로세스: ${pid:-없음}"; [[ -n "$pid" ]] || ok=0
  if command -v axe >/dev/null; then log "axe: $(axe --version 2>/dev/null | sed -n 1p)"; else log "FAIL: axe 없음 (brew install cameroncooke/axe/axe)"; ok=0; fi
  log "증거: $EVIDENCE"
  if [[ "$ok" == 1 ]]; then log "DOCTOR OK"; else die "DOCTOR FAIL"; fi
}

accept_open_alert() {
  need_axe
  local tries=0 label tree
  while (( tries < 4 )); do
    tree="$(axe describe-ui --udid "$SIM_UDID" 2>/dev/null || true)"
    for label in "${SIM_OPEN_LABEL:-열기}" Open; do
      if grep -q "\"AXLabel\" : \"$label\"" <<< "$tree"; then
        axe tap --label "$label" --tap-style physical --udid "$SIM_UDID" >/dev/null 2>&1 || true
        log "OS 확인 알럿 '$label' 탭"; sleep 2; tries=$((tries + 1)); continue 2
      fi
    done
    return 0
  done
  die "OS 확인 알럿이 닫히지 않음"
}

cmd_open() {
  [[ $# -ge 1 ]] || die "사용: open <url>"
  xcrun simctl openurl "$SIM_UDID" "$1"
  sleep 2; accept_open_alert; sleep 2
  log "openurl: $1 (pid $(running_pid))"
}

# AXe의 기본 탭 방식은 SwiftUI 버튼에 전달되지 않는다. 실제 터치로 누른다.
cmd_tap() { need_axe; [[ $# -ge 1 ]] || die "사용: tap --label '텍스트' | --id <identifier> | -x <x> -y <y>"; axe tap "$@" --tap-style physical --udid "$SIM_UDID" >/dev/null; sleep 1; }
cmd_press() { need_axe; [[ $# -ge 2 ]] || die "사용: press <x> <y> [초]"; axe touch -x "$1" -y "$2" --down --up --delay "${3:-1}" --udid "$SIM_UDID" >/dev/null; sleep 1; }

# AXe는 US 자판의 키만 친다. 한국어 자판에서는 두벌식 키로 바꿔 치면 한글이 된다.
hangul_keys() {
  python3 -I - "$1" <<'PY'
import sys, unicodedata
LEAD = "r R s e E f a q Q t T d w W c z x v g".split()
VOWEL = "k o i O j p u P h hk ho hl y n nj np nl b m ml l".split()
TAIL = [""] + "r R rt s sw sg e f fr fa fq ft fx fv fg a q qt t T d w c z x v g".split()
for char in unicodedata.normalize("NFC", sys.argv[1]):
    code = ord(char) - 0xAC00
    if 0 <= code < 11172:
        char = LEAD[code // 588] + VOWEL[code % 588 // 28] + TAIL[code % 28]
    print(char, end="")
PY
}

cmd_type() {
  need_axe; [[ $# -ge 1 ]] || die "사용: type '<text>'"
  axe type "$(hangul_keys "$1")" --udid "$SIM_UDID" >/dev/null
  sleep 1
  local tree; tree="$(axe describe-ui --udid "$SIM_UDID" 2>/dev/null || true)"
  grep -qF -- "$1" <<< "$tree" || log "주의: 화면에서 '$1' 을 찾지 못함. 시뮬레이터 자판과 글자의 언어가 다른지 확인"
}

cmd_swipe() {
  need_axe
  case "${1:-}" in
    up) set -- 200 600 200 250 ;; down) set -- 200 250 200 600 ;; left) set -- 350 450 50 450 ;; right) set -- 50 450 350 450 ;;
    *) die "사용: swipe up|down|left|right" ;;
  esac
  axe swipe --start-x "$1" --start-y "$2" --end-x "$3" --end-y "$4" --udid "$SIM_UDID"; sleep 1
}

cmd_ui() {
  need_axe
  if [[ "${1:-}" == raw ]]; then axe describe-ui --udid "$SIM_UDID"; return; fi
  axe describe-ui --udid "$SIM_UDID" 2>/dev/null | grep -oE '"AXLabel" : "[^"]+"' | sed -E 's/"AXLabel" : //' | sort -u
}

cmd_tabs() {
  need_axe
  axe describe-ui --udid "$SIM_UDID" 2>/dev/null | python3 -I -c '
import json, sys
wanted = [name.strip() for name in sys.argv[1].split(",") if name.strip()]
out = []
def walk(node):
    if node.get("type") == "RadioButton" and (not wanted or node.get("AXLabel") in wanted):
        out.append(str(node.get("AXLabel")) + "=" + str(node.get("AXValue")))
    for child in node.get("children") or []: walk(child)
for root in json.load(sys.stdin): walk(root)
print(" ".join(out) or "탭바 없음(모달이나 푸시 화면)")' "${SIM_TABS:-}"
}

cmd_shot() { [[ $# -ge 1 ]] || die "사용: shot <name>"; take_shot "$EVIDENCE/$1.png"; log "스크린샷: $EVIDENCE/$1.png"; }

cmd_log() {
  local file="$EVIDENCE/app.log" pid
  case "${1:-}" in
    start)
      pid="$(state_get log_pid)"; if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
      xcrun simctl spawn "$SIM_UDID" log stream --level info --style compact --predicate "process == \"$(executable)\"" > "$file" 2>&1 &
      state_set log_pid "$!" ;;
    stop)
      pid="$(state_get log_pid)"
      if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; state_set log_pid ""; fi
      # Error/Fault 등급과 그 이어지는 줄만 남긴다. 전체가 필요하면 SIM_LOG_FULL=1.
      if [[ -f "$file" && "${SIM_LOG_FULL:-0}" != 1 ]]; then
        awk '/^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9:.]+ /{keep=($3=="E"||$3=="F")} keep' "$file" > "$file.tmp" && mv "$file.tmp" "$file"
      fi ;;
    *) die "사용: log start|stop" ;;
  esac
}

# 번들 ID로 부르면 앱 컨테이너 밖의 다른 파일을 본다
cmd_defaults() {
  [[ $# -ge 1 ]] || die "사용: defaults read [key] | write <key> <value> | delete <key>"
  local container; container="$(xcrun simctl get_app_container "$SIM_UDID" "$SIM_BUNDLE_ID" data)"
  xcrun simctl spawn "$SIM_UDID" defaults "$1" "$container/Library/Preferences/$SIM_BUNDLE_ID" "${@:2}"
}
cmd_grant() { [[ $# -ge 1 ]] || die "사용: grant <photos|camera|…>"; xcrun simctl privacy "$SIM_UDID" grant "$1" "$SIM_BUNDLE_ID"; }
cmd_evidence() { echo "$EVIDENCE"; }

cmd_cleanup() {
  cmd_log stop
  if [[ "$(state_get launched_by_us)" == 1 ]]; then xcrun simctl terminate "$SIM_UDID" "$SIM_BUNDLE_ID" 2>/dev/null || true; fi
  if [[ "$(state_get booted_by_us)" == 1 ]]; then xcrun simctl shutdown "$SIM_UDID" 2>/dev/null || true; log "시뮬레이터 종료(이 run이 켠 것)"; fi
  if [[ -f "$CURRENT" && "$(cat "$CURRENT")" == "$SIM_RUN_ID" ]]; then rm -f "$CURRENT"; fi
  log "증거는 남아 있음: $EVIDENCE"
}

case "$COMMAND" in
  build|boot|install|launch|up|doctor|open|tap|press|type|swipe|ui|tabs|shot|log|defaults|grant|cleanup|prune|evidence) ;;
  *) usage ;;
esac

mkdir -p "$EVIDENCE"; touch "$STATE"; ignore_evidence
[[ "$COMMAND" == cleanup || "$COMMAND" == evidence || "$COMMAND" == prune ]] || printf '%s' "$SIM_RUN_ID" > "$CURRENT"
SIM_UDID="${SIM_UDID:-$(state_get udid)}"; SIM_UDID="${SIM_UDID:-$(pick_udid)}"
[[ -n "$SIM_UDID" ]] || die "쓸 수 있는 iPhone 시뮬레이터가 없음"
state_set udid "$SIM_UDID"
"cmd_$COMMAND" "$@"

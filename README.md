# agent-playbook

Claude Code와 Codex에서 함께 쓰는 내 개발 방식, 스킬, 모드, 교훈 모음이다. 새 기기에서 이 저장소 하나만 받으면 같은 방식으로 일할 수 있다.

실서비스 iOS·Android 앱을 만들며 쓰던 것에서 회사와 제품에 묶인 내용을 걷어 냈다. 일하는 순서와 원칙은 [guides/methodology.md](guides/methodology.md)에 있다.

## 새 기기에서

```bash
git clone https://github.com/jvn4dev/agent-playbook ~/agent-playbook
~/agent-playbook/install.sh
```

외부 플러그인까지 설치하려면 `--with-external`, 바꾸지 않고 미리 보려면 `--dry-run`, 되돌리려면 `--uninstall`을 붙인다. 이미 있는 파일은 덮어쓰지 않는다.

| | Claude Code | Codex |
| --- | --- | --- |
| 스킬 | `playbook` 플러그인 | `playbook` 플러그인 |
| 모드 | 플러그인 5개 | 없음 (Claude Code 전용) |
| 공통 지침 | `~/.claude/CLAUDE.md`에 import 한 줄 | `~/.codex/AGENTS.md` 링크 |
| 부르는 법 | `/playbook:start ABC-123` | `$`를 눌러 `playbook:start` 선택 |

### 스킬만 쓰고 싶을 때

```bash
# Claude Code
claude plugin marketplace add jvn4dev/agent-playbook && claude plugin install playbook@jvn4dev
# Codex
codex plugin marketplace add jvn4dev/agent-playbook && codex plugin add playbook@jvn4dev
```

이렇게 설치한 기기에서 새 버전을 받을 때:

```bash
# Claude Code
claude plugin marketplace update jvn4dev && claude plugin update playbook@jvn4dev
# Codex
codex plugin marketplace upgrade jvn4dev && codex plugin add playbook@jvn4dev
```

### Claude Code 클라우드 세션 (claude.ai/code)

내 컴퓨터에 설치한 플러그인과 지침은 클라우드 세션에 따라가지 않는다. 아래는 공식 문서를 보고 적은 방법이고 아직 직접 돌려 보지 않았다.

- 스킬: [claude.ai/customize/plugins](https://claude.ai/customize/plugins)에서 마켓플레이스 `jvn4dev/agent-playbook`을 추가하고 새 세션을 연다.
- 공통 지침: 환경의 setup script에 아래를 넣는다.

```bash
#!/bin/bash
git clone --depth 1 https://github.com/jvn4dev/agent-playbook ~/agent-playbook
mkdir -p ~/.claude && cp ~/agent-playbook/AGENTS.md ~/.claude/CLAUDE.md
```

## 새 프로젝트에서

```bash
~/agent-playbook/scripts/link-project.sh <프로젝트 폴더>
```

비공개 기록 저장소(`~/agent-notes`)에 그 프로젝트의 기억·계획·상태 문서 폴더를 만들고 `.agents/notes`로 연결한다. 함께 만들어지는 `.agents/profile.md`에 브랜치 규칙, 빌드 명령, 이슈 상태 이름을 채우면 스킬이 그 값을 읽는다. 자세한 내용은 [guides/notes.md](guides/notes.md)에 있다.

## 들어 있는 것

### 스킬 (`plugins/playbook`)

| 스킬 | 하는 일 |
| --- | --- |
| `start` | 티켓을 재현, 수정, 화면 검증, 커밋, PR, 병합, dev 빌드, QA 전달까지 처리한다 |
| `cm` | 이번 세션의 변경을 `[티켓] prefix: 한국어 요약`으로 커밋한다 |
| `create-pr` | 30초 안에 읽히는 PR을 만든다 |
| `done` | draft PR을 올리고, 병합을 막는 결함이 없어질 때까지 리뷰와 수정을 반복한다 |
| `verify-ios-sim` | 시뮬레이터에서 앱을 직접 조작해 증거를 남긴다 |
| `a11y-id` | UI 자동화용 접근성 ID를 붙이고 등록표를 만든다 |
| `event-log` | 분석 이벤트를 설계하고 심고 문서로 남긴다 |
| `erd` | 티켓을 공수가 든 설계 문서 초안으로 만든다 |
| `explain` | 변경을 누구나 이해하는 한 문장으로 요약한다 |
| `handoff` | 다음 세션이 이어받을 상태 문서를 고쳐 쓴다 |

### 모드 (Claude Code 화면을 바꾸는 플러그인)

| 모드 | 하는 일 |
| --- | --- |
| `context-check` | 컨텍스트 사용률, 캐시 남은 시간, 구독 한도를 막대로 보여 준다 |
| `task-progress` | 지금 하는 일과 진행률을 로딩 바로 보여 준다 |
| `next-step` | 턴이 끝날 때 다음에 시킬 만한 일 3개를 제안한다 |
| `work-map` | `/work-map`. 세션에서 읽고 고친 파일의 관계를 그래프로 그린다 |
| `memo` | `/memo`. 세션 옆에 메모와 할 일을 적고 바로 보낸다 |

### 그 밖

| 위치 | 내용 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 두 도구가 함께 읽는 공통 지침 |
| [guides/](guides) | 개발 방식, 브랜치 흐름, 기록 분리, 외부 플러그인 |
| [memory/](memory/MEMORY.md) | 여러 프로젝트에서 통하는 교훈 23개 |
| [claude/](claude) | 예시 설정, `pstack` 모델 배정 |

## 고칠 때

- 원본은 이 저장소다. `~/agent-playbook`에서 고치고 push한 뒤, 다른 기기에서는 `git pull`을 받는다.
- 로컬로 설치한 Claude Code는 새 세션이나 `/reload-plugins`에서 바로 반영된다. Codex는 복사본을 쓰므로 `install.sh`를 다시 돌린다.
- 공개 저장소이므로 회사 이름, 동료, 티켓 번호, 내부 주소를 쓰지 않는다. push 전에 `scripts/check-public.py`가 기록 전체를 검사한다. 나만 아는 금지어는 저장소 밖 `~/.config/agent-playbook/denylist.txt`에 한 줄에 하나씩 적는다. 저장소에 없는 파일이니 새 기기로는 직접 옮긴다.
- 새 기기에서 고치기 전에 커밋 이메일을 GitHub noreply 주소로 둔다. 개인 이메일로 커밋하면 검사가 push를 막는다.

```bash
git -C ~/agent-playbook config user.email 77430059+jvn4dev@users.noreply.github.com
```

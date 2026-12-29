# 기억과 계획을 AI 도구 밖에 두기

AI 도구마다 기억을 두는 곳이 다르다. Claude Code의 자동 기억은 그 기기의 `~/.claude/projects/` 아래에 있고 Codex는 읽지 않는다. 기기나 모델을 바꾸면 하던 일이 이어지지 않는다.

그래서 기록을 Git 저장소 두 개에 나눠 두고, 두 도구가 같은 파일을 읽게 한다.

| | `agent-playbook` (공개) | `agent-notes` (비공개) |
| --- | --- | --- |
| 담는 것 | 어느 프로젝트에서나 통하는 스킬, 지침, 교훈 | 프로젝트의 사실, 기능 상태, 계획, 인수인계, 프로필 |
| 위치 | `~/agent-playbook` | `~/agent-notes/<프로젝트>/` |
| 읽는 길 | 플러그인과 공통 지침 | 프로젝트의 `.agents/notes` 링크 |

## 프로젝트 연결

```bash
~/agent-playbook/scripts/link-project.sh <프로젝트 폴더>
```

- `~/agent-notes`가 없으면 만들고, 아래 구조와 링크를 준비한다.
- 프로젝트의 모든 워크트리에 연결한다. 나중에 만든 워크트리에는 한 번 더 돌린다.
- 링크는 `.git/info/exclude`에만 적으므로 프로젝트 저장소에는 흔적이 남지 않는다.

```
~/agent-notes/<프로젝트>/
├── profile.md     스킬이 읽는 프로젝트 값 (.agents/profile.md로 연결된다)
├── memory/        사실 하나에 파일 하나. MEMORY.md가 색인
├── features/      기능별 현재 상태. handoff 스킬이 고쳐 쓴다
├── plans/         설계와 계획
└── handoff/       끝나지 않은 작업의 날짜별 메모
```

처음 한 번은 비공개 원격을 연결한다.

```bash
gh repo create agent-notes --private --source ~/agent-notes
git -C ~/agent-notes add <파일> && git -C ~/agent-notes commit -m "docs: 기록 시작" && git -C ~/agent-notes push -u origin main
```

회사 일을 적는다면 개인 계정에 두어도 되는지 회사 규칙을 먼저 확인한다.

## 다른 기기에서

```bash
git clone https://github.com/<계정>/agent-notes ~/agent-notes
~/agent-playbook/scripts/link-project.sh <프로젝트 폴더>
```

프로젝트 폴더 이름이 달라도 원격 저장소 이름으로 찾으므로 같은 기록에 연결된다.

## Claude Code의 자동 기억도 같은 곳에

```bash
~/agent-playbook/scripts/link-project.sh --claude-memory <프로젝트 폴더>
```

`.claude/settings.local.json`에 `autoMemoryDirectory`를 적어, Claude Code가 스스로 남기는 기억도 `memory/`에 쌓이게 한다. 예전 기억은 옮기지 않으니 필요하면 직접 복사한다.

## 쓰는 규칙

- 세션을 시작할 때 `memory/MEMORY.md` 색인과 해당 `features/<기능>.md`를 읽는다.
- 상태 문서는 덧붙이지 않고 고쳐 쓴다. 모든 문장이 지금 맞아야 한다.
- 비공개 저장소에도 비밀번호와 토큰은 쓰지 않는다.
- 여러 프로젝트에서 통하는 교훈이 되면 회사와 제품 내용을 걷어 내고 `~/agent-playbook/memory/`로 옮긴다.

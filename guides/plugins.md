# 함께 쓰는 플러그인과 도구

직접 만든 것은 이 저장소의 `plugins/`에 있다. 아래는 다른 사람이 만든 것이라 복사하지 않고 설치 방법만 적는다.

## Claude Code 플러그인

`./install.sh --with-external`이 한 번에 설치한다.

| 플러그인 | 마켓플레이스 | 쓰는 곳 |
| --- | --- | --- |
| `swift-lsp` | [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) | Swift 정의와 참조 찾기 |
| `context7` | 〃 | 라이브러리 최신 문서 조회 |
| `figma` | 〃 | 시안 읽기, 시안과 코드 사이 변환 |
| `vercel` | 〃 | 웹 배포와 로그 |
| `frontend-design` | 〃 | 웹 화면 디자인 |
| `ouroboros` | [Q00/ouroboros](https://github.com/Q00/ouroboros) | 모호한 요구를 질문으로 좁혀 스펙으로 만들고 실행·평가 |
| `pstack` | [cursor/plugins](https://github.com/cursor/plugins) | 재현부터 증거까지 따르는 작업 절차, 여러 모델 리뷰 |

하나씩 설치할 때:

```bash
claude plugin marketplace add Q00/ouroboros
claude plugin install ouroboros@ouroboros
```

`pstack`이 역할마다 어떤 모델을 쓸지는 `claude/rules/pstack-models.md`에 있다.

## 명령줄 도구와 MCP

| 도구 | 설치 | 쓰는 곳 |
| --- | --- | --- |
| [GitHub CLI](https://cli.github.com) | `brew install gh` | PR, CI. 거의 모든 스킬이 쓴다 |
| [AXe](https://github.com/cameroncooke/AXe) | `brew install cameroncooke/axe/axe` | 시뮬레이터 탭, 입력, 접근성 트리 |
| [REA](https://github.com/morluto/rea) | `claude mcp add --scope user rea -- npx -y rea-agents mcp` | 앱과 바이너리 분석 |
| [find-skills](https://github.com/vercel-labs/skills) | `npx skills add vercel-labs/skills@find-skills -g` | 공개 스킬 검색 |

## 커넥터

이슈(Linear), 메신저(Slack), 문서(Outline), 시안(Figma), 브라우저(Chrome)는 계정마다 직접 로그인해 연결한다. 로그인 정보는 이 저장소에 두지 않는다.

# 기억 색인

한 줄에 하나씩, 여러 프로젝트에서 통하는 교훈만 둔다. 작업 주제와 맞는 줄이 있으면 그 파일을 읽는다. 특정 프로젝트의 사실은 비공개 기록(`.agents/notes/memory/`)에 쓴다.

## 판단

- [design-spec-scope](design-spec-scope.md): 간격·색 같은 디자인 수정은 사용자가 짚은 두 요소 사이만 바꾼다
- [domain-state-over-entry-point](domain-state-over-entry-point.md): 광고·결제·소유·권한 조건은 진입 경로가 아니라 서버 상태나 도메인 상태로 판정한다
- [verify-platform-limits](verify-platform-limits.md): "이 플랫폼에서는 불가능하다"고 기억만으로 단정하지 않는다. 되는 앱이 있으면 내 전제가 틀린 것이다

## 설계

- [no-singleton](no-singleton.md): 새 매니저는 싱글톤 대신 의존성 주입이나 이벤트 버스로 만든다

## 검증

- [ios-e2e-tool-selection](ios-e2e-tool-selection.md): iOS 화면 검증 도구는 확인할 대상에 맞춰 고른다
- [verify-rendered-artifacts](verify-rendered-artifacts.md): 시각 산출물은 렌더링해서 잘림과 겹침을 확인한 뒤 완료라고 말한다

## Git

- [worktree-cwd-reset](worktree-cwd-reset.md): 에이전트의 셸은 작업 폴더가 바뀔 수 있다. 워크트리 명령은 매번 절대 경로로 cd한다

## Swift

- [swift-uncancellable-api-timeout](swift-uncancellable-api-timeout.md): 취소할 수 없는 동기 API에 타임아웃을 걸 때 withThrowingTaskGroup 경주를 쓰지 않는다

## SwiftUI

- [swiftui-alert-in-pushed-hosting](swiftui-alert-in-pushed-hosting.md): push한 UIHostingController 안의 .alert(isPresented:)가 iOS 26에서 화면 갱신을 멈추게 할 수 있다
- [swiftui-disabled-double-dim](swiftui-disabled-double-dim.md): .disabled()가 이미 흐리게 만든다. 같은 조건으로 색까지 흐리면 두 번 흐려진다
- [uihostingcontroller-needs-addchild](uihostingcontroller-needs-addchild.md): UIHostingController는 view만 붙이지 말고 부모 뷰컨트롤러에 addChild로 등록한다

## iOS

- [apns-token-needs-permission](apns-token-needs-permission.md): iOS 26.6 실측: 알림 권한을 묻기 전에는 APNs 토큰 콜백이 오지 않았다

## Xcode

- [xcode-new-file-registration](xcode-new-file-registration.md): 새 파일은 동기화 그룹이 아니면 직접 등록해야 하고, xcodeproj gem은 동기화 그룹 예외를 지울 수 있다
- [xcode-owned-files](xcode-owned-files.md): Xcode가 켜져 있을 때 Package.resolved를 밖에서 고치면 되덮인다
- [xcode-stale-build-after-rebase](xcode-stale-build-after-rebase.md): 리베이스 뒤 "Cannot find X in scope"는 프로젝트 파일이 아니라 낡은 빌드 캐시 때문일 수 있다
- [xcodebuild-recipes](xcodebuild-recipes.md): xcodebuild에서 자주 틀리는 것: -sdk 금지, 파이프와 종료 코드, 테스트 호스트 불일치

## 성능

- [grid-scroll-performance](grid-scroll-performance.md): 그리드 스크롤이 끊기면 재평가, 마스크 합성, 원본 디코드 순으로 본다

## 다국어

- [new-strings-workflow](new-strings-workflow.md): 새 문구는 기존 키부터 찾고, 없으면 원문과 키 목록을 넘긴다

## 협업

- [issue-tracker-auto-transitions](issue-tracker-auto-transitions.md): 이슈 도구의 GitHub 연동은 상태와 담당자를 먼저 바꾼다. 바꾼 뒤 다시 확인한다
- [linear-attachment-download](linear-attachment-download.md): Linear 첨부는 응답의 서명 주소를 그대로 바로 받는다. 5분이면 만료된다
- [outline-patch-tables](outline-patch-tables.md): Outline 문서를 부분 수정할 때 표 근처는 깨질 수 있다. 정확히 복사하고 바로 다시 읽는다
- [team-message-tone](team-message-tone.md): 팀에 공유하는 글은 짧아도 친근한 해요체로 쓴다

## 도구

- [claude-code-mod-pitfalls](claude-code-mod-pitfalls.md): Claude Code 모드를 만들 때 걸린 함정: 등록, 테스트 킷, 도구 결과 형식, 커넥터 연결 시점

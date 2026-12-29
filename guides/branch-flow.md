# dev 배포용 브랜치가 있는 저장소의 브랜치 흐름

`develop`에 push하면 dev에 배포되고 `main`이 운영인 저장소에서 따른다. 서버와 어드민이 보통 이렇다.

- 브랜치는 `origin/main`에서 하나만 딴다. `-main`이나 `-develop`이 붙은 복제 브랜치를 만들지 않고, cherry-pick으로 옮기지 않는다.
- dev 테스트는 그 브랜치를 `develop`에 합쳐서 한다.
- 테스트가 끝나면 같은 브랜치를 그대로 `main`에 PR해서 배포한다.
- dev 테스트 중에 고친 것도 같은 브랜치에 커밋하고 `develop`에 다시 합친다. 그러면 `main` PR에 자동으로 들어간다.
- **작업 브랜치에 `develop`을 병합하지 않는다.** `develop`에는 `main`에 없는 미배포 변경이 쌓여 있어 `main` PR이 오염된다. GitHub의 "Resolve conflicts"도 `develop`을 브랜치로 끌어오니 쓰지 않는다. 충돌은 로컬 임시 브랜치(`origin/develop`에 작업 브랜치를 병합한 것)에서 풀어 `develop`에만 넣는다.
- `develop`에만 있는 코드에 기대는 작업이면 `main`에서 시작할 수 없다. 작업 전에 알린다.
- 번호가 붙는 DB 마이그레이션 파일은 `develop`과 `main` 양쪽의 마지막 번호보다 크게 잡는다.

**이유:** 예전에는 `develop`에서 따서 PR을 내고, `main`용 브랜치를 새로 따서 cherry-pick했다. 같은 변경이 두 브랜치와 두 PR로 갈라져 관리하기 어려웠다. `main`에서 따면 브랜치에 내 커밋만 있어 하나로 양쪽에 갈 수 있다.

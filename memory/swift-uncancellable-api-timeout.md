---
name: swift-uncancellable-api-timeout
description: 취소할 수 없는 동기 API에 타임아웃을 걸 때 withThrowingTaskGroup 경주를 쓰지 않는다
type: Swift
---

`VNImageRequestHandler.perform`처럼 동기이고 취소할 수 없는 API를 `async`로 감쌀 때, `withThrowingTaskGroup`으로 작업과 타임아웃을 경주시키지 않는다.

**이유:** 태스크 그룹은 throw로 빠져나갈 때도 모든 자식이 끝나기를 기다린다. "5초 타임아웃"이 실제로는 작업이 끝나는 7~10초에 뜬다.

**적용:** continuation을 잠금으로 보호하는 객체에 넣고, 성공·실패·타임아웃·취소 중 먼저 온 것 하나만 resume한다.

```swift
try await withTaskCancellationHandler {
    try await withCheckedThrowingContinuation { continuation in
        state.set(continuation)
        DispatchQueue.global(qos: .userInitiated).async { state.finish(Result { try work() }) }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { state.finish(.failure(TimeoutError())) }
    }
} onCancel: {
    state.finish(.failure(CancellationError()))
}
```

백그라운드 작업 자체는 끝까지 돈다. 그 사실을 주석으로 남긴다.

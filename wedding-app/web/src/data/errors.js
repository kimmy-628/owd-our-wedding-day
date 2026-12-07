// 앱이 구분해서 안내해야 하는 실패들. 어떤 실패도 조용히 넘기지 않는다.

/** 짝꿍이 먼저 수정했거나 지웠음 — latest 에 최신 기록(없으면 null) */
export class ConflictError extends Error {
  constructor(latest = null) {
    super('짝꿍이 먼저 수정했어요. 최신 내용을 불러왔어요.');
    this.name = 'ConflictError';
    this.latest = latest;
  }
}

/** 로그인이 풀렸음 → 로그인 화면으로 */
export class AuthError extends Error {
  constructor(message = '로그인이 풀렸어요. 다시 로그인해 주세요.') {
    super(message);
    this.name = 'AuthError';
  }
}

/** 인터넷 연결 문제 → 입력값은 그대로 두고 다시 시도 */
export class NetworkError extends Error {
  constructor(message = '인터넷 연결을 확인하고 다시 시도해 주세요.') {
    super(message);
    this.name = 'NetworkError';
  }
}

/** 입력값이 규칙에 맞지 않음 (서버가 거절한 이유를 그대로 보여 줌) */
export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

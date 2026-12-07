// Supabase 를 연결하면 "우리 공간"(실제 모드)으로, 비워 두면 "체험 모드"로 동작합니다.
// 값은 Supabase 대시보드 > Project Settings > API Keys 에서 복사하세요.
// 공개 키(sb_publishable_… 또는 예전 anon 키)만 넣으세요. secret 키(sb_secret_…)·service_role 키는 절대 넣으면 안 됩니다.
export const CONFIG = {
  supabaseUrl: '',        // 예: 'https://abcdefgh.supabase.co'
  supabaseAnonKey: '',    // 예: 'sb_publishable_...' (Publishable key)
  // 스크린샷 자동 채우기: false = 무료 (폰 안에서 글자 인식), true = AI (Supabase 서버 함수 + AI 키 필요, 더 정확)
  screenshotAI: false,
};

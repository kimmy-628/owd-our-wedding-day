// Netlify 빌드 때 환경 변수로 web/src/config.js 를 채워요.
// SUPABASE_URL · SUPABASE_PUBLISHABLE_KEY 가 없으면 그대로 둬요 (체험 모드).
import { readFileSync, writeFileSync } from 'node:fs';
const url = (process.env.SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_PUBLISHABLE_KEY || '').trim();
const ai = /^(1|true|yes)$/i.test(process.env.OWD_SCREENSHOT_AI || '');
const file = new URL('../web/src/config.js', import.meta.url);
if (!url || !key) {
  // GitHub Pages 처럼 진짜 앱을 올리는 곳에서는 키가 없으면 멈춰요 (체험 모드가 실제 주소에 올라가지 않게)
  if (process.env.OWD_REQUIRE_CONFIG) { console.error('SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY 가 없어요. 저장소 Settings → Secrets and variables → Actions → Variables 에 넣어 주세요'); process.exit(1); }
  console.log('SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY 없음 → 체험 모드로 올려요'); process.exit(0);
}
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) { console.error('SUPABASE_URL 모양이 이상해요: https://xxxx.supabase.co'); process.exit(1); }
if (/^sb_secret_|service_role/.test(key)) { console.error('secret 키는 넣으면 안 돼요. Publishable key(sb_publishable_…)를 넣어 주세요'); process.exit(1); }
let s = readFileSync(file, 'utf8');
s = s.replace(/supabaseUrl:\s*'[^']*'/, `supabaseUrl: ${JSON.stringify(url).replace(/"/g, "'")}`)
     .replace(/supabaseAnonKey:\s*'[^']*'/, `supabaseAnonKey: ${JSON.stringify(key).replace(/"/g, "'")}`)
     .replace(/screenshotAI:\s*(true|false)/, `screenshotAI: ${ai}`);
writeFileSync(file, s);
console.log('config.js 를 채웠어요 (주소:', url, ')');

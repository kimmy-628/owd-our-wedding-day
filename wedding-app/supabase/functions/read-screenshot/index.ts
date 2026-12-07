// Supabase Edge Function: 대회 결과 스크린샷 → JSON 글자
// 배포: supabase functions deploy read-screenshot
// 비밀값: supabase secrets set ANTHROPIC_API_KEY=sk-ant-...   (앱 코드·config.js 에는 절대 넣지 않아요)
// 로그인한 사람만, 자기 커플 공간 멤버일 때만 쓸 수 있어요.
import { createClient } from 'npm:@supabase/supabase-js@2';

// web/src/lib/screenshot.js 의 READ_PROMPT 와 같아야 해요 (tests/unit/screenshot.test.mjs 가 확인)
const READ_PROMPT = `배드민턴 대회 결과 화면 스크린샷입니다 (여러 장이면 같은 사람의 한 대회 결과를 이어서 찍은 것).
화면에 보이는 글자만 그대로 읽어서 아래 JSON 하나로만 답하세요. 설명·코드블록 없이 JSON 만.
보이지 않거나 잘린 값은 추측하지 말고 null. 잘려서 일부만 보이면 보이는 만큼 적고 "cut": true.
{
  "tournament": { "name": string|null, "cut": boolean, "date": "YYYY-MM-DD"|null, "host": string|null, "venue": string|null },
  "player_label": string|null,          // 화면 맨 위 선수 이름 (예: "김하나/이두리")
  "division": { "event": string|null, "ages": string|null, "grade": string|null, "final_rank": string|null },
                                        // 예: "종목 : 혼복 20,30 초심" → event "혼복", ages "20,30", grade "초심". "최종순위 : 미입상" → final_rank "미입상"
  "matches": [                          // 경기 카드마다 하나 (같은 경기가 두 장에 겹치면 한 번만)
    { "time": "HH:MM"|null, "court_game": string|null,   // 예: "1코트 2경기"
      "stage": string|null,                               // 예: "예선1조", "본선-준결승", "본선-8강", "결승"
      "left":  { "club": string|null, "names": [string], "scores": [number] },
      "right": { "club": string|null, "names": [string], "scores": [number] } }
  ]
}
scores 는 세트별 점수 (한 세트면 [21]). 왼쪽/오른쪽은 화면에 보이는 그대로.`;

const MAX_IMAGES = 4;
const MAX_BYTES = 4_500_000;   // 한 장 base64 기준
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ message: 'POST 만 돼요' }, 405);
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return json({ message: '로그인이 필요해요' }, 401);

  let body: { couple_id?: string; images?: { media_type?: string; data?: string }[] };
  try { body = await req.json(); } catch { return json({ message: '요청을 읽지 못했어요' }, 400); }
  const { data: member } = await sb.rpc('is_member', { cid: body.couple_id });
  if (member !== true) return json({ message: '우리 공간 멤버만 쓸 수 있어요' }, 403);
  const images = (body.images ?? []).slice(0, MAX_IMAGES).filter((i) => typeof i.data === 'string' && i.data.length < MAX_BYTES
    && ['image/jpeg', 'image/png', 'image/webp'].includes(i.media_type ?? ''));
  if (!images.length) return json({ message: '사진을 1~4장 올려 주세요' }, 400);

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: Deno.env.get('OWD_VISION_MODEL') ?? 'claude-sonnet-5-5',
      max_tokens: 2000,
      messages: [{ role: 'user', content: [
        ...images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })),
        { type: 'text', text: READ_PROMPT },
      ] }],
    }),
  });
  if (!r.ok) return json({ message: `사진을 읽지 못했어요 (오류 ${r.status})` }, 502);
  const out = await r.json();
  const text = (out.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('');
  return json({ text });
});

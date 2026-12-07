# supabase/migrations/0001~ 파일을 이어 붙여 supabase/setup_all.sql 하나로 만든다 (처음 설치용)
import glob, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
parts = sorted(glob.glob('supabase/migrations/0*.sql'))
head = ('-- OWD 처음 설치용: 이 파일 하나만 Supabase SQL Editor 에 붙여 넣고 Run 하면 끝이에요.\n'
        '-- (supabase/migrations/ 의 ' + ', '.join(os.path.basename(p)[:4] for p in parts) + ' 을 순서대로 이어 붙인 것)\n'
        '-- 이미 설치한 프로젝트에는 다시 실행하지 마세요. 새로 생긴 migrations 파일만 실행하면 돼요.\n\n')
body = ''.join(f'\n-- ===== {os.path.basename(p)} =====\n' + open(p, encoding='utf-8').read() for p in parts)
open('supabase/setup_all.sql', 'w', encoding='utf-8').write(head + body)
print(len(parts), 'files →', 'supabase/setup_all.sql')

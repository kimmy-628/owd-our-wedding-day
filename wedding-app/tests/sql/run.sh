#!/usr/bin/env bash
# 로컬 Postgres 에 빈 DB 를 만들고 Supabase 흉내 + 마이그레이션 + 권한 검사를 돌린다.
# 사용법: PGHOST=/tmp PGPORT=5433 PGUSER=postgres tests/sql/run.sh
set -eo pipefail
cd "$(dirname "$0")/../.."
DB=wedding_test_$$
createdb -E UTF8 -T template0 --locale=C.UTF-8 "$DB"
trap 'dropdb --if-exists "$DB" >/dev/null 2>&1 || true' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/supabase_stub.sql
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f supabase/setup_all.sql   # = migrations 0001~ 를 이어 붙인 처음 설치 파일
psql -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/rls_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
psql -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/owd_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
psql -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/products_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
psql -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/retro_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
psql -v ON_ERROR_STOP=1 -d "$DB" -f tests/sql/events_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'

-- ============================================================
--  2026년 버들초 오이반 — 졸업생 안부방
--  Supabase 초기 설정 SQL (supabase-setup.sql)
-- ------------------------------------------------------------
--  사용 방법
--   1. Supabase 프로젝트 대시보드 > 왼쪽 "SQL Editor" > New query
--   2. 이 파일의 내용을 전부 복사해서 붙여넣기
--   3. Run (실행) 버튼 클릭 → "Success" 가 나오면 끝!
--
--  ※ 여러 번 다시 실행해도 안전하게 작성했어요.
-- ============================================================


-- ------------------------------------------------------------
-- 1. 테이블 만들기
-- ------------------------------------------------------------

-- (1) 안부 글
create table if not exists public.posts (
  id          uuid primary key default gen_random_uuid(),
  author      text not null check (char_length(trim(author)) between 1 and 20),
  stage       text not null default '중학교' check (stage in ('중학교', '고등학교', '성인')),
  tag         text not null default '안부' check (char_length(tag) between 1 and 20),
  content     text not null check (char_length(trim(content)) between 1 and 500),
  hearts      integer not null default 0 check (hearts >= 0),
  is_teacher  boolean not null default false,
  created_at  timestamptz not null default now()
);

-- 이미 만들어 둔 posts 테이블에도 stage 컬럼을 더해요. (여러 번 실행해도 안전)
alter table public.posts
  add column if not exists stage text not null default '중학교'
  check (stage in ('중학교', '고등학교', '성인'));

-- (2) 댓글(답글)
create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references public.posts(id) on delete cascade,
  author      text not null check (char_length(trim(author)) between 1 and 20),
  content     text not null check (char_length(trim(content)) between 1 and 300),
  is_teacher  boolean not null default false,
  created_at  timestamptz not null default now()
);


-- ------------------------------------------------------------
-- 2. 조회를 빠르게 해 주는 인덱스
-- ------------------------------------------------------------
create index if not exists posts_created_at_idx
  on public.posts (created_at desc);

create index if not exists comments_post_id_created_at_idx
  on public.comments (post_id, created_at asc);


-- ------------------------------------------------------------
-- 3. 행 수준 보안(RLS) 켜기
-- ------------------------------------------------------------
alter table public.posts    enable row level security;
alter table public.comments enable row level security;


-- ------------------------------------------------------------
-- 4. 접근 정책
-- ------------------------------------------------------------
--  ※ 이 안부방은 '우리 반 입장 비밀번호'를 브라우저에서 확인하는
--    가벼운 잠금장치예요. 비밀번호를 아는 사람은 누구나 읽고 쓸 수 있어요.
--    전화번호·집 주소·사진 같은 민감한 개인정보는 올리지 않도록 안내해 주세요.

-- ── posts (안부 글) ──
drop policy if exists "posts_select_all" on public.posts;
create policy "posts_select_all"
  on public.posts for select
  to anon, authenticated
  using (true);

drop policy if exists "posts_insert_all" on public.posts;
create policy "posts_insert_all"
  on public.posts for insert
  to anon, authenticated
  with check (true);

-- 공감(hearts) 숫자 업데이트용
drop policy if exists "posts_update_all" on public.posts;
create policy "posts_update_all"
  on public.posts for update
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists "posts_delete_all" on public.posts;
create policy "posts_delete_all"
  on public.posts for delete
  to anon, authenticated
  using (true);

-- ── comments (댓글) ──
drop policy if exists "comments_select_all" on public.comments;
create policy "comments_select_all"
  on public.comments for select
  to anon, authenticated
  using (true);

drop policy if exists "comments_insert_all" on public.comments;
create policy "comments_insert_all"
  on public.comments for insert
  to anon, authenticated
  with check (true);

drop policy if exists "comments_delete_all" on public.comments;
create policy "comments_delete_all"
  on public.comments for delete
  to anon, authenticated
  using (true);


-- ------------------------------------------------------------
-- 5. 권한 부여
-- ------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.posts    to anon, authenticated;
grant select, insert, update, delete on public.comments to anon, authenticated;


-- ------------------------------------------------------------
-- 6. (선택) 확인용 쿼리 — 주석을 풀고 실행해 보세요.
--    빈 테이블 두 개가 오류 없이 나오면 정상이에요.
-- ------------------------------------------------------------
-- select * from public.posts    order by created_at desc limit 5;
-- select * from public.comments order by created_at asc  limit 10;

-- (참고) 이 사이트는 15초마다 자동으로 새 글을 다시 불러와요.
--        Supabase Realtime(실시간 구독)은 따로 쓰지 않아도 돼요.
--        실시간 구독을 켜고 싶다면 아래 주석을 풀어 실행하세요.
-- alter publication supabase_realtime add table public.posts, public.comments;

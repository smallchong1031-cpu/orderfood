-- 揪呷團 資料庫結構
-- 使用方式：登入 Neon 專案的 Dashboard，打開左側選單的 "SQL Editor"，貼上整份檔案內容執行一次即可。

create extension if not exists pgcrypto;

create table if not exists menus (
  id uuid primary key default gen_random_uuid(),
  store_name text not null,
  items jsonb not null default '[]'::jsonb,
  image text,
  store_phone text,
  store_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists groups (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid references menus(id) on delete set null,
  store_name text not null,
  group_name text not null,
  creator_name text not null,
  payer_name text,
  payer_contact text,
  payer_qr_image text,
  status text not null default 'open' check (status in ('open', 'closed', 'cancelled')),
  cancel_reason text,
  member_orders jsonb not null default '{}'::jsonb,
  paid_status jsonb not null default '{}'::jsonb,
  extra_charges jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  -- 自動結單的時間。開團時預設 3 小時後，在團的頁面可以改（例如改成隔天早上）。
  close_at timestamptz
);

create table if not exists payment_profiles (
  name text primary key,
  contact text,
  qr_image text,
  line_url text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_groups_status on groups (status);
create index if not exists idx_groups_created_at on groups (created_at desc);
create index if not exists idx_menus_created_at on menus (created_at desc);

-- 記住機器人被加入的 LINE 群組，自動結單時才知道要把帳單推到哪裡
create table if not exists line_targets (
  target_id text primary key,
  target_type text not null,
  updated_at timestamptz not null default now()
);

-- ====== 升級用：已經建好資料庫的話，只要執行下面這一行 ======
alter table groups add column if not exists close_at timestamptz;

-- ====== 付款回報與確認（2026-12 新增，可重複執行）======
-- payment_claims：欠款的人按「我已付款」的時間（暱稱 → 時間），等先付款人確認。
-- payment_rejects：先付款人按「還沒收到」的紀錄，欠款的人會看到提醒。
-- payer_confirmed：先付款人是否本人處理過這團（沒有時畫面標「暫定」）。
-- 「待確認」刻意不放進 paid_status，現有畫面會把 paid_status 任何有值的人當成已付款。
alter table groups add column if not exists payment_claims jsonb not null default '{}'::jsonb;
alter table groups add column if not exists payment_rejects jsonb not null default '{}'::jsonb;
alter table groups add column if not exists payer_confirmed boolean not null default false;

-- ====== 記帳系統用：結單時把「追蹤對象」的份額另外存一份 ======
-- groups 結單 2 天後就會被清掉，但信用卡帳單要好幾週後才到，
-- 所以記帳需要的資料（日期、店家、總額、付款人、我的份）要另外保存。
-- 只存環境變數 LEDGER_TRACK_NAMES 裡列出的人，其他隊員的資料不會留下來。
create table if not exists ledger_shares (
  group_id uuid not null,
  person text not null,
  store_name text not null,
  group_name text not null,
  payer_name text,
  grand_total integer not null,
  share integer not null,
  items jsonb not null default '[]'::jsonb,
  closed_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (group_id, person)
);
create index if not exists idx_ledger_shares_closed_at on ledger_shares (closed_at desc);

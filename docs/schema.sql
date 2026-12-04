-- roister schema (Neon Postgres). Run once in the Neon SQL editor on an empty database.
-- Reconstructed from the live database's information_schema / pg_constraint.
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  status text not null default 'draft' check (status in ('draft','uploaded','processing','completed','failed')),
  stage text not null default 'import',
  paused boolean not null default false,
  error text,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table uploaded_files (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  kind text not null check (kind in ('csv','icp')),
  filename text not null, size_bytes integer not null, columns jsonb, row_count integer,
  created_at timestamptz not null default now(),
  unique (campaign_id, kind)
);
create table campaign_attachments (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  kind text not null check (kind in ('csv','icp')),
  content bytea not null,
  primary key (campaign_id, kind)
);
create table icp_profiles (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null unique references campaigns(id) on delete cascade,
  raw_text text not null, profile jsonb,
  created_at timestamptz not null default now()
);
create table qualification_prompts (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  kind text not null check (kind in ('company','title')),
  version integer not null, content text not null,
  created_at timestamptz not null default now(),
  unique (campaign_id, kind, version)
);
create table company_evaluations (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references campaigns(id) on delete cascade,
  company_key text not null, company_name text,
  classification text check (classification in ('fit','no_fit','insufficient_data')),
  reason text, confidence real, prompt_version integer, evaluated_at timestamptz,
  unique (campaign_id, company_key)
);
create table leads (
  id bigserial primary key,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  row_number integer not null, raw jsonb not null,
  email text, email_norm text, first_name text, last_name text, title text, seniority text, department text,
  company_name text, company_key text, company_website text, company_domain text,
  clean_first_name text, clean_company_name text,
  status text not null default 'imported', rejection_reason text,
  company_fit text, company_reason text, title_fit text, title_reason text, title_confidence real,
  unique (campaign_id, row_number)
);
create index leads_campaign_status on leads (campaign_id, status);
create index leads_campaign_email on leads (campaign_id, email_norm);
create index leads_campaign_company on leads (campaign_id, company_key);
create table processing_jobs (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null unique references campaigns(id) on delete cascade,
  stage text not null default 'import', status text not null default 'pending',
  processed integer not null default 0, total integer not null default 0,
  errors jsonb not null default '[]'::jsonb, lock_until timestamptz,
  updated_at timestamptz not null default now()
);
create table processing_batches (
  id bigserial primary key,
  campaign_id uuid not null references campaigns(id) on delete cascade,
  stage text not null, size integer not null,
  succeeded integer not null default 0, failed integer not null default 0,
  created_at timestamptz not null default now()
);
create table app_settings (
  id integer primary key default 1 check (id = 1),
  batch_size integer not null default 10,
  concurrency integer not null default 5
);
insert into app_settings (id) values (1) on conflict do nothing;

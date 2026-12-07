-- ============================================================================
-- PEGASUS Migration 118 — Deal Rooms: Secure Document Vault, Invitations & NDA
-- IDEMPOTENT. Safe to run multiple times.
-- Run AFTER 016_deal_room_collaboration.sql (and 045_security_hardening.sql).
--
-- Delivers the production backing for paid Pro/Gold Capital Workspaces:
--   1. Private Storage bucket `deal-docs` (50 MB max, strict MIME allowlist —
--      no HTML/SVG/JS) with participant + NDA-aware Storage RLS.
--   2. Deal Room NDA controls (`require_nda`, `nda_text`) and immutable audit
--      ledger (`deal_room_nda_acceptances`).
--   3. Enriched `deal_room_documents` metadata (file_size, mime_type, category,
--      version, notes, updated_at) + DELETE RLS + NDA-gated SELECT.
--   4. Enriched `deal_room_participants` (email, invite_token, invited_by,
--      invited_at, accepted_at, nda_accepted_at, nda_version, revoked_at) +
--      revocation support in `is_room_member()`.
--   5. SECURITY DEFINER RPCs (strict auth.uid() & owner/member checks):
--        - search_deal_room_invitees
--        - invite_deal_room_participant
--        - accept_deal_room_invite
--        - revoke_deal_room_participant
--        - accept_deal_room_nda
--        - register_deal_room_document
--        - delete_deal_room_document
--        - update_deal_room_settings
--
-- SECURITY MODEL:
--   - No `grant ... to anon` anywhere.
--   - `deal-docs` bucket is forced `public = false`.
--   - All storage paths must begin with `<deal_room_id>/` (path traversal guard).
--   - Revoked/declined participants immediately lose room & storage access.
--   - When `require_nda = true`, non-owner participants cannot read `deal_room_documents`
--     or sign `deal-docs` storage URLs until `nda_accepted_at IS NOT NULL`.
-- ============================================================================

-- ── 1. Helpers: touch_updated_at & safe UUID parser ──────────────────────────
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.try_parse_uuid(p_text text)
returns uuid
language plpgsql
immutable
as $$
begin
  if p_text is null or btrim(p_text) = '' then
    return null;
  end if;
  return p_text::uuid;
exception when others then
  return null;
end $$;

-- ── 2. Deal Room NDA settings ────────────────────────────────────────────────
alter table public.deal_rooms add column if not exists require_nda boolean not null default false;
alter table public.deal_rooms add column if not exists nda_text    text;

-- ── 3. Enrich deal_room_participants (invitations, revocation & NDA state) ───
alter table public.deal_room_participants add column if not exists email           text;
alter table public.deal_room_participants add column if not exists invite_token    text;
alter table public.deal_room_participants add column if not exists invited_by      uuid references auth.users(id) on delete set null;
alter table public.deal_room_participants add column if not exists invited_at      timestamptz not null default now();
alter table public.deal_room_participants add column if not exists accepted_at     timestamptz;
alter table public.deal_room_participants add column if not exists nda_accepted_at timestamptz;
alter table public.deal_room_participants add column if not exists nda_version     text;
alter table public.deal_room_participants add column if not exists revoked_at      timestamptz;

-- Expand status check constraint safely to include 'revoked' and 'declined'.
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.deal_room_participants'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.deal_room_participants drop constraint if exists %I', c_name);
  end loop;
  alter table public.deal_room_participants
    add constraint deal_room_participants_status_chk
    check (status in ('active','invited','revoked','declined'));
exception when duplicate_object then null;
end $$;

create unique index if not exists idx_drp_invite_token
  on public.deal_room_participants(invite_token)
  where invite_token is not null;

create unique index if not exists idx_drp_room_email_live
  on public.deal_room_participants(deal_room_id, lower(email))
  where email is not null and status in ('active','invited');

-- Update is_room_member so revoked/declined participants lose access immediately.
create or replace function public.is_room_member(room uuid, uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select uid is not null and (
    exists (select 1 from public.deal_rooms d where d.id = room and d.owner_id = uid)
    or exists (
      select 1 from public.deal_room_participants p
      where p.deal_room_id = room
        and p.user_id = uid
        and p.status in ('active','invited')
    )
  );
$$;

-- NDA clearance check: owners, admins, rooms without NDA, or participants who signed.
create or replace function public.has_room_nda_clearance(room uuid, uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select uid is not null and (
    public.is_admin_user()
    or exists (select 1 from public.deal_rooms d where d.id = room and d.owner_id = uid)
    or exists (
      select 1
      from public.deal_rooms d
      join public.deal_room_participants p
        on p.deal_room_id = d.id
       and p.user_id = uid
       and p.status in ('active','invited')
      where d.id = room
        and (
          coalesce(d.require_nda, false) = false
          or p.nda_accepted_at is not null
        )
    )
  );
$$;

-- ── 4. Immutable NDA Acceptance Audit Ledger ─────────────────────────────────
create table if not exists public.deal_room_nda_acceptances (
  id             uuid primary key default gen_random_uuid(),
  deal_room_id   uuid not null references public.deal_rooms(id) on delete cascade,
  participant_id uuid references public.deal_room_participants(id) on delete set null,
  user_id        uuid not null references auth.users(id) on delete cascade,
  signer_name    text not null,
  nda_version    text not null default 'v1',
  nda_snapshot   text not null,
  user_agent     text,
  accepted_at    timestamptz not null default now()
);

create index if not exists idx_dr_nda_room on public.deal_room_nda_acceptances(deal_room_id, accepted_at desc);
create index if not exists idx_dr_nda_user on public.deal_room_nda_acceptances(user_id);

alter table public.deal_room_nda_acceptances enable row level security;

drop policy if exists dr_nda_select on public.deal_room_nda_acceptances;
create policy dr_nda_select on public.deal_room_nda_acceptances
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_room_owner(deal_room_id, auth.uid())
    or public.is_admin_user()
  );

-- Direct client INSERT/UPDATE/DELETE disabled — writes flow only through accept_deal_room_nda().

-- ── 5. Enrich deal_room_documents + tighten RLS ──────────────────────────────
alter table public.deal_room_documents add column if not exists file_size  bigint;
alter table public.deal_room_documents add column if not exists mime_type  text;
alter table public.deal_room_documents add column if not exists category   text not null default 'diligence';
alter table public.deal_room_documents add column if not exists version    int  not null default 1;
alter table public.deal_room_documents add column if not exists notes      text;
alter table public.deal_room_documents add column if not exists updated_at timestamptz not null default now();

do $$ begin
  alter table public.deal_room_documents
    add constraint deal_room_documents_category_chk
    check (category in ('deck','financials','legal','media','diligence','other'));
exception when duplicate_object then null; end $$;

drop trigger if exists trg_drd_touch on public.deal_room_documents;
create trigger trg_drd_touch
  before update on public.deal_room_documents
  for each row execute function public.touch_updated_at();

-- NDA-gated SELECT on documents
drop policy if exists drd_select on public.deal_room_documents;
create policy drd_select on public.deal_room_documents
  for select to authenticated
  using (public.has_room_nda_clearance(deal_room_id, auth.uid()));

-- NDA-gated INSERT on documents (and path must belong to this room)
drop policy if exists drd_insert on public.deal_room_documents;
create policy drd_insert on public.deal_room_documents
  for insert to authenticated
  with check (
    public.has_room_nda_clearance(deal_room_id, auth.uid())
    and (uploaded_by is null or uploaded_by = auth.uid())
    and (storage_path is null or storage_path like (deal_room_id::text || '/%'))
  );

-- Owner or uploader can update/delete document metadata
drop policy if exists drd_modify on public.deal_room_documents;
create policy drd_modify on public.deal_room_documents
  for update to authenticated
  using (public.is_room_owner(deal_room_id, auth.uid()) or uploaded_by = auth.uid())
  with check (public.is_room_owner(deal_room_id, auth.uid()) or uploaded_by = auth.uid());

drop policy if exists drd_delete on public.deal_room_documents;
create policy drd_delete on public.deal_room_documents
  for delete to authenticated
  using (public.is_room_owner(deal_room_id, auth.uid()) or uploaded_by = auth.uid() or public.is_admin_user());

-- ── 6. Private Storage Bucket `deal-docs` & Storage RLS ──────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'deal-docs',
  'deal-docs',
  false,
  52428800, -- 50 MB
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/csv',
    'text/plain',
    'image/png',
    'image/jpeg',
    'image/webp',
    'video/mp4',
    'video/quicktime',
    'application/zip',
    'application/x-zip-compressed'
  ]
)
on conflict (id) do update set
  public             = false,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Helper: validate that an object path `<room_uuid>/<file>` is accessible to uid.
create or replace function public.can_access_deal_doc_object(object_name text, uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  first_seg text;
  room_id   uuid;
begin
  if uid is null or object_name is null then return false; end if;
  if object_name like '%..%' then return false; end if;
  first_seg := split_part(object_name, '/', 1);
  room_id   := public.try_parse_uuid(first_seg);
  if room_id is null then return false; end if;
  return public.has_room_nda_clearance(room_id, uid);
end $$;

create or replace function public.can_delete_deal_doc_object(object_name text, uid uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  first_seg text;
  room_id   uuid;
begin
  if uid is null or object_name is null then return false; end if;
  if public.is_admin_user() then return true; end if;
  first_seg := split_part(object_name, '/', 1);
  room_id   := public.try_parse_uuid(first_seg);
  if room_id is null then return false; end if;
  if public.is_room_owner(room_id, uid) then return true; end if;
  return exists (
    select 1 from public.deal_room_documents d
    where d.deal_room_id = room_id
      and d.storage_path = object_name
      and d.uploaded_by = uid
  );
end $$;

drop policy if exists "deal-docs member select" on storage.objects;
create policy "deal-docs member select" on storage.objects
  for select to authenticated
  using (bucket_id = 'deal-docs' and public.can_access_deal_doc_object(name, auth.uid()));

drop policy if exists "deal-docs member insert" on storage.objects;
create policy "deal-docs member insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'deal-docs' and public.can_access_deal_doc_object(name, auth.uid()));

drop policy if exists "deal-docs member update" on storage.objects;
create policy "deal-docs member update" on storage.objects
  for update to authenticated
  using (bucket_id = 'deal-docs' and public.can_delete_deal_doc_object(name, auth.uid()))
  with check (bucket_id = 'deal-docs' and public.can_delete_deal_doc_object(name, auth.uid()));

drop policy if exists "deal-docs member delete" on storage.objects;
create policy "deal-docs member delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'deal-docs' and public.can_delete_deal_doc_object(name, auth.uid()));

-- ── 7. RPCs — Safe Member Search, Invites, Acceptance, Revocation, NDA, Docs ─

-- 7a. Search registered Pegasus members to invite (owner only; never returns email).
create or replace function public.search_deal_room_invitees(p_room uuid, p_query text)
returns table (
  id           uuid,
  full_name    text,
  company      text,
  role         text,
  profile_slug text,
  avatar_url   text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  q   text := btrim(coalesce(p_query, ''));
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.is_room_owner(p_room, uid) then raise exception 'owner_only'; end if;
  if length(q) < 2 then return; end if;

  return query
  select p.id, p.full_name, p.company_name as company, p.role, p.profile_slug, p.avatar_url
  from public.profiles p
  where p.id <> uid
    and (
      p.full_name ilike ('%' || q || '%')
      or coalesce(p.company_name, '') ilike ('%' || q || '%')
      or coalesce(p.role, '') ilike ('%' || q || '%')
    )
    and not exists (
      select 1 from public.deal_room_participants drp
      where drp.deal_room_id = p_room
        and drp.user_id = p.id
        and drp.status in ('active','invited')
    )
  order by p.full_name asc
  limit 12;
end $$;

-- 7b. Invite a Pegasus member OR external email into the Deal Room (owner only).
create or replace function public.invite_deal_room_participant(
  p_room         uuid,
  p_user_id      uuid default null,
  p_email        text default null,
  p_display_name text default null,
  p_role         text default 'Capital Partner'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid           uuid := auth.uid();
  v_room        public.deal_rooms%rowtype;
  v_email       text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_uid         uuid := p_user_id;
  v_name        text := nullif(btrim(coalesce(p_display_name, '')), '');
  v_role        text := coalesce(nullif(btrim(coalesce(p_role, '')), ''), 'Capital Partner');
  v_ini         text;
  v_tok         text;
  v_part        public.deal_room_participants%rowtype;
  v_inviter     text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into v_room from public.deal_rooms where id = p_room;
  if v_room.id is null then raise exception 'room_not_found'; end if;
  if v_room.owner_id <> uid and not public.is_admin_user() then raise exception 'owner_only'; end if;

  if v_uid is null and v_email is null then
    raise exception 'member_or_email_required';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email';
  end if;

  -- If inviting by email, see if a registered Pegasus member already matches.
  if v_uid is null and v_email is not null then
    select p.id, coalesce(v_name, p.full_name)
      into v_uid, v_name
      from public.profiles p
     where lower(coalesce(p.email, '')) = v_email
     limit 1;
  end if;

  -- If inviting by user_id, pull their canonical display name & email.
  if v_uid is not null then
    if v_uid = v_room.owner_id then
      raise exception 'owner_already_in_room';
    end if;
    select coalesce(v_name, p.full_name, p.email, 'Member'),
           coalesce(v_email, lower(nullif(btrim(p.email), '')))
      into v_name, v_email
      from public.profiles p
     where p.id = v_uid;
  end if;

  v_name := coalesce(v_name, split_part(coalesce(v_email, 'Invited Participant'), '@', 1));
  v_ini  := upper(left(regexp_replace(v_name, '[^A-Za-z0-9 ]', '', 'g'), 2));
  if length(coalesce(v_ini, '')) = 0 then v_ini := 'MB'; end if;

  -- Generate a URL-safe random token (32 hex chars).
  v_tok := replace(gen_random_uuid()::text, '-', '') || left(replace(gen_random_uuid()::text, '-', ''), 8);

  -- Upsert / reactivate existing participant row if previously revoked or re-invited.
  if v_uid is not null then
    select * into v_part
      from public.deal_room_participants
     where deal_room_id = p_room and user_id = v_uid
     limit 1;
  elsif v_email is not null then
    select * into v_part
      from public.deal_room_participants
     where deal_room_id = p_room and lower(email) = v_email
     limit 1;
  end if;

  if v_part.id is not null then
    if v_part.status = 'active' then
      raise exception 'already_active_participant';
    end if;
    update public.deal_room_participants
       set display_name = v_name,
           role         = v_role,
           email        = coalesce(v_email, email),
           initials     = v_ini,
           status       = 'invited',
           invite_token = v_tok,
           invited_by   = uid,
           invited_at   = now(),
           revoked_at   = null
     where id = v_part.id
     returning * into v_part;
  else
    insert into public.deal_room_participants(
      deal_room_id, user_id, email, display_name, role, initials,
      status, invite_token, invited_by, invited_at
    )
    values (
      p_room, v_uid, v_email, v_name, v_role, v_ini,
      'invited', v_tok, uid, now()
    )
    returning * into v_part;
  end if;

  -- Activity ledger
  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (p_room, uid, 'Invited ' || v_name || ' (' || v_role || ') to the workspace', 'invite');

  -- In-app notification for registered Pegasus members (best-effort)
  if v_uid is not null then
    begin
      select coalesce(full_name, 'A workspace owner') into v_inviter
        from public.profiles where id = uid;
      insert into public.notifications(user_id, kind, title, body, link)
      values (
        v_uid,
        'deal_room_invite',
        'Deal Room invitation: ' || coalesce(v_room.name, 'Capital Workspace'),
        v_inviter || ' invited you as ' || v_role || '.',
        '/deal-room.html?id=' || p_room || '&invite=' || v_tok
      );
    exception when others then null;
    end;
  end if;

  return jsonb_build_object(
    'participant',  to_jsonb(v_part),
    'invite_token', v_tok,
    'is_external',  (v_uid is null),
    'target_email', v_email,
    'room_name',    v_room.name
  );
end $$;

-- 7c. Accept an invitation (by token or by matching signed-in user/email).
create or replace function public.accept_deal_room_invite(
  p_room  uuid,
  p_token text default null
)
returns public.deal_room_participants
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid        uuid := auth.uid();
  v_email    text;
  v_name     text;
  v_room     public.deal_rooms%rowtype;
  v_part     public.deal_room_participants%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into v_room from public.deal_rooms where id = p_room;
  if v_room.id is null then raise exception 'room_not_found'; end if;

  select lower(email) into v_email from auth.users where id = uid;
  select coalesce(full_name, v_email, 'Member') into v_name from public.profiles where id = uid;

  -- 1. Match by explicit token (if provided)
  if nullif(btrim(coalesce(p_token, '')), '') is not null then
    select * into v_part
      from public.deal_room_participants
     where deal_room_id = p_room
       and invite_token = btrim(p_token)
       and status in ('invited','active')
     limit 1;
    -- Ensure token belongs to this user or matches their email (or is unbound external invite)
    if v_part.id is not null
       and v_part.user_id is not null
       and v_part.user_id <> uid then
      raise exception 'invite_belongs_to_another_user';
    end if;
  end if;

  -- 2. Fallback: match by user_id or email on this room
  if v_part.id is null then
    select * into v_part
      from public.deal_room_participants
     where deal_room_id = p_room
       and status in ('invited','active')
       and (
         user_id = uid
         or (user_id is null and v_email is not null and lower(email) = v_email)
       )
     limit 1;
  end if;

  if v_part.id is null then
    raise exception 'invite_not_found';
  end if;

  update public.deal_room_participants
     set user_id      = uid,
         display_name = coalesce(nullif(v_name, ''), display_name),
         status       = 'active',
         accepted_at  = coalesce(accepted_at, now())
   where id = v_part.id
   returning * into v_part;

  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (p_room, uid, v_part.display_name || ' accepted the workspace invitation', 'invite');

  if v_room.owner_id is not null and v_room.owner_id <> uid then
    begin
      insert into public.notifications(user_id, kind, title, body, link)
      values (
        v_room.owner_id,
        'deal_room_update',
        'Invitation accepted',
        v_part.display_name || ' joined ' || coalesce(v_room.name, 'your workspace') || '.',
        '/deal-room.html?id=' || p_room
      );
    exception when others then null;
    end;
  end if;

  return v_part;
end $$;

-- 7d. Revoke a participant's access (owner only; cannot revoke owner).
create or replace function public.revoke_deal_room_participant(
  p_room           uuid,
  p_participant_id uuid
)
returns public.deal_room_participants
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid    uuid := auth.uid();
  v_room public.deal_rooms%rowtype;
  v_part public.deal_room_participants%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into v_room from public.deal_rooms where id = p_room;
  if v_room.id is null then raise exception 'room_not_found'; end if;
  if v_room.owner_id <> uid and not public.is_admin_user() then raise exception 'owner_only'; end if;

  select * into v_part
    from public.deal_room_participants
   where id = p_participant_id and deal_room_id = p_room;
  if v_part.id is null then raise exception 'participant_not_found'; end if;
  if v_part.user_id = v_room.owner_id then raise exception 'cannot_revoke_owner'; end if;

  update public.deal_room_participants
     set status       = 'revoked',
         revoked_at   = now(),
         invite_token = null
   where id = v_part.id
   returning * into v_part;

  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (p_room, uid, 'Revoked workspace access for ' || v_part.display_name, 'access');

  return v_part;
end $$;

-- 7e. Accept NDA / Confidentiality Agreement (unlocks vault & writes immutable ledger).
create or replace function public.accept_deal_room_nda(
  p_room        uuid,
  p_signer_name text,
  p_nda_version text default 'v1',
  p_user_agent  text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid         uuid := auth.uid();
  v_room      public.deal_rooms%rowtype;
  v_part      public.deal_room_participants%rowtype;
  v_signer    text := btrim(coalesce(p_signer_name, ''));
  v_ver       text := coalesce(nullif(btrim(coalesce(p_nda_version, '')), ''), 'v1');
  v_snapshot  text;
  v_acc       public.deal_room_nda_acceptances%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if length(v_signer) < 2 then raise exception 'signer_name_required'; end if;

  select * into v_room from public.deal_rooms where id = p_room;
  if v_room.id is null then raise exception 'room_not_found'; end if;
  if not public.is_room_member(p_room, uid) then raise exception 'not_a_member'; end if;

  v_snapshot := coalesce(
    nullif(btrim(coalesce(v_room.nda_text, '')), ''),
    'Standard Pegasus Capital Network Mutual Confidentiality & Non-Disclosure Acknowledgment: All documents, financial schedules, and non-public materials shared inside this Capital Workspace are strictly confidential and provided solely for evaluating the stated transaction.'
  );

  select * into v_part
    from public.deal_room_participants
   where deal_room_id = p_room and user_id = uid
   limit 1;

  if v_part.id is not null then
    update public.deal_room_participants
       set status          = case when status = 'invited' then 'active' else status end,
           accepted_at     = coalesce(accepted_at, now()),
           nda_accepted_at = now(),
           nda_version     = v_ver
     where id = v_part.id
     returning * into v_part;
  end if;

  insert into public.deal_room_nda_acceptances(
    deal_room_id, participant_id, user_id, signer_name, nda_version, nda_snapshot, user_agent
  )
  values (
    p_room, v_part.id, uid, v_signer, v_ver, v_snapshot, left(coalesce(p_user_agent, ''), 300)
  )
  returning * into v_acc;

  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (p_room, uid, v_signer || ' executed the workspace Confidentiality & NDA (' || v_ver || ')', 'nda');

  if v_room.owner_id is not null and v_room.owner_id <> uid then
    begin
      insert into public.notifications(user_id, kind, title, body, link)
      values (
        v_room.owner_id,
        'deal_room_update',
        'NDA signed in ' || coalesce(v_room.name, 'workspace'),
        v_signer || ' accepted confidentiality terms and unlocked the Document Vault.',
        '/deal-room.html?id=' || p_room
      );
    exception when others then null;
    end;
  end if;

  return jsonb_build_object(
    'acceptance',  to_jsonb(v_acc),
    'participant', to_jsonb(v_part)
  );
end $$;

-- 7f. Register uploaded document metadata after Storage upload succeeds.
create or replace function public.register_deal_room_document(
  p_room         uuid,
  p_name         text,
  p_storage_path text,
  p_doc_type     text   default null,
  p_category     text   default 'diligence',
  p_file_size    bigint default null,
  p_mime_type    text   default null,
  p_notes        text   default null
)
returns public.deal_room_documents
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_room  public.deal_rooms%rowtype;
  v_name  text := btrim(coalesce(p_name, ''));
  v_path  text := btrim(coalesce(p_storage_path, ''));
  v_cat   text := lower(coalesce(nullif(btrim(coalesce(p_category, '')), ''), 'diligence'));
  v_doc   public.deal_room_documents%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.has_room_nda_clearance(p_room, uid) then raise exception 'nda_or_membership_required'; end if;
  if v_name = '' then raise exception 'file_name_required'; end if;
  if v_path = '' or v_path like '%..%' or v_path not like (p_room::text || '/%') then
    raise exception 'invalid_storage_path';
  end if;
  if v_cat not in ('deck','financials','legal','media','diligence','other') then
    v_cat := 'diligence';
  end if;

  select * into v_room from public.deal_rooms where id = p_room;

  insert into public.deal_room_documents(
    deal_room_id, name, doc_type, category, status,
    storage_path, file_size, mime_type, notes, uploaded_by
  )
  values (
    p_room, left(v_name, 180), coalesce(nullif(btrim(coalesce(p_doc_type, '')), ''), v_cat),
    v_cat, 'verified', v_path, p_file_size, left(coalesce(p_mime_type, ''), 120),
    nullif(left(btrim(coalesce(p_notes, '')), 500), ''), uid
  )
  returning * into v_doc;

  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (p_room, uid, 'Uploaded "' || left(v_name, 120) || '" to the Document Vault', 'document');

  if v_room.owner_id is not null and v_room.owner_id <> uid then
    begin
      insert into public.notifications(user_id, kind, title, body, link)
      values (
        v_room.owner_id,
        'deal_room_update',
        'New document uploaded',
        left(v_name, 120) || ' was added to ' || coalesce(v_room.name, 'your workspace') || '.',
        '/deal-room.html?id=' || p_room
      );
    exception when others then null;
    end;
  end if;

  return v_doc;
end $$;

-- 7g. Delete document metadata (owner or uploader; returns storage_path for Storage cleanup).
create or replace function public.delete_deal_room_document(p_doc_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid   uuid := auth.uid();
  v_doc public.deal_room_documents%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  select * into v_doc from public.deal_room_documents where id = p_doc_id;
  if v_doc.id is null then raise exception 'document_not_found'; end if;
  if not (
    public.is_room_owner(v_doc.deal_room_id, uid)
    or v_doc.uploaded_by = uid
    or public.is_admin_user()
  ) then
    raise exception 'not_authorized';
  end if;

  delete from public.deal_room_documents where id = v_doc.id;

  insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
  values (v_doc.deal_room_id, uid, 'Removed "' || left(v_doc.name, 120) || '" from the Document Vault', 'document');

  return jsonb_build_object(
    'deleted_id',   v_doc.id,
    'storage_path', v_doc.storage_path
  );
end $$;

-- 7h. Update room visibility / NDA settings (owner only).
create or replace function public.update_deal_room_settings(
  p_room        uuid,
  p_visibility  text    default null,
  p_require_nda boolean default null,
  p_nda_text    text    default null
)
returns public.deal_rooms
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid    uuid := auth.uid();
  v_room public.deal_rooms%rowtype;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  if not public.is_room_owner(p_room, uid) and not public.is_admin_user() then
    raise exception 'owner_only';
  end if;

  update public.deal_rooms
     set visibility  = coalesce(p_visibility, visibility),
         require_nda = coalesce(p_require_nda, require_nda),
         nda_text    = case when p_nda_text is null then nda_text else nullif(btrim(p_nda_text), '') end
   where id = p_room
   returning * into v_room;

  if p_require_nda is not null then
    insert into public.deal_room_activity(deal_room_id, actor_id, message, kind)
    values (
      p_room, uid,
      case when p_require_nda then 'Enabled NDA confidentiality gate on the Document Vault'
           else 'Disabled NDA confidentiality gate on the Document Vault' end,
      'nda'
    );
  end if;

  return v_room;
end $$;

-- ── 8. Explicit EXECUTE grants (never anon) ──────────────────────────────────
revoke all on function public.try_parse_uuid(text) from public, anon;
revoke all on function public.has_room_nda_clearance(uuid, uuid) from public, anon;
revoke all on function public.can_access_deal_doc_object(text, uuid) from public, anon;
revoke all on function public.can_delete_deal_doc_object(text, uuid) from public, anon;
revoke all on function public.search_deal_room_invitees(uuid, text) from public, anon;
revoke all on function public.invite_deal_room_participant(uuid, uuid, text, text, text) from public, anon;
revoke all on function public.accept_deal_room_invite(uuid, text) from public, anon;
revoke all on function public.revoke_deal_room_participant(uuid, uuid) from public, anon;
revoke all on function public.accept_deal_room_nda(uuid, text, text, text) from public, anon;
revoke all on function public.register_deal_room_document(uuid, text, text, text, text, bigint, text, text) from public, anon;
revoke all on function public.delete_deal_room_document(uuid) from public, anon;
revoke all on function public.update_deal_room_settings(uuid, text, boolean, text) from public, anon;

grant execute on function public.try_parse_uuid(text) to authenticated, service_role;
grant execute on function public.has_room_nda_clearance(uuid, uuid) to authenticated, service_role;
grant execute on function public.can_access_deal_doc_object(text, uuid) to authenticated, service_role;
grant execute on function public.can_delete_deal_doc_object(text, uuid) to authenticated, service_role;
grant execute on function public.search_deal_room_invitees(uuid, text) to authenticated, service_role;
grant execute on function public.invite_deal_room_participant(uuid, uuid, text, text, text) to authenticated, service_role;
grant execute on function public.accept_deal_room_invite(uuid, text) to authenticated, service_role;
grant execute on function public.revoke_deal_room_participant(uuid, uuid) to authenticated, service_role;
grant execute on function public.accept_deal_room_nda(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.register_deal_room_document(uuid, text, text, text, text, bigint, text, text) to authenticated, service_role;
grant execute on function public.delete_deal_room_document(uuid) to authenticated, service_role;
grant execute on function public.update_deal_room_settings(uuid, text, boolean, text) to authenticated, service_role;

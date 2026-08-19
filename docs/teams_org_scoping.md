# Teams Org-Scoping — Deployment Runbook & Follow-ups

Deployment checklist for the per-org teams work (org-scoped mutations,
legacy-column removal, team/organization enforcement).

## Background: the enum → Team migration already happened

`Team` and the `old_team` → `team` FK copy shipped in **#2151 (June 2026)**,
as `RunPython` inside `notes.0033` and `tasks.0006`. The migration squash in
**#2247** deleted those files *after* production had applied them, so the data
moved in June and only the files went away — the squashed `0001_initial` /
`0002_initial` carry schema operations only.

The FK has therefore been the live source of truth since June, and `old_team`
has been vestigial — nothing in application code writes it, so the set of rows
carrying one has been frozen since then.

**This release therefore contains no backfill.** An earlier draft added one as a
safety net; production shows it would have been a no-op. `teams_team` holds 46
rows: the 15 legacy enum teams for each of three organizations (created by the
June migration, in three timestamp clusters seconds apart), plus one team an
admin created through the Teams UI on 26 June. Every row the backfill would
have created already exists.

### Before dropping `old_team`, confirm nothing still needs it

Without a backfill this check is more important, not less — the drop is
irreversible:

```sql
SELECT count(*) FROM notes_note  WHERE old_team IS NOT NULL AND team_id IS NULL;
SELECT count(*) FROM tasks_task  WHERE old_team IS NOT NULL AND team_id IS NULL;

-- History tables: the June migration updated live rows, so pre-June event
-- rows may carry old_team with no team_id. Dropping the column removes the
-- only team attribution on that history.
SELECT count(*) FROM notes_noteevent WHERE old_team IS NOT NULL AND team_id IS NULL;
SELECT count(*) FROM tasks_taskevent WHERE old_team IS NOT NULL AND team_id IS NULL;
```

If the live counts are non-zero, decide what those rows should be before
deploying rather than guessing in a migration. If the *event* counts are
non-zero and anyone reports on historical team attribution, copy `old_team`
into `team_id` on the event tables first.

## Deploy steps

1. **Migrate** — in graph order:

   | Migration | What it does | Ships in |
   | --- | --- | --- |
   | `notes.0003`, `tasks.0003` | drop the `old_team` columns | #2331 |
   | `teams.0003` | drop `Team.slug`; uniqueness moves to `(lower(name), organization)`, deduping first | #2331 |

   Every data step is idempotent and re-runnable. **This release adds no
   migrations of its own** — the org scoping it ships is enforced in
   application code, not by the schema. See "Cross-org teams" below.

   > The `old_team` drops are the only irreversible operations here — they
   > reverse to empty columns, not to the values. Run the counts above first.
   > Consider shipping the org-scoped mutations on their own, confirming
   > teams behave correctly in production, and dropping the
   > columns in a follow-up release; nothing in the feature depends on them
   > being gone.

2. **Permission groups sync themselves — no step required.** Every org's
   groups are reconciled against their templates (including `teams.*` for Org
   Admin) by the `post_migrate` handler in `accounts/signals.py`, so step 1
   already did it.

   There is deliberately no management command for this. Running one would
   call the same function, so it could only fail the same way a failed
   automatic run did — it would report success without telling you anything
   the migrate had not already determined.

   Known gap: the handler currently catches broadly, so a failure there is
   quiet rather than fatal. If org admins report missing `teams.*`
   permissions after this deploy, check the migrate logs before assuming the
   feature is broken.

3. **Teams are org-admin created.** New orgs start with no teams; org
   admins create them through the admin UI (Teams page / `createTeam`).
   Nothing in this release creates teams. The three organizations that
   already hold the 15 legacy enum teams keep them — they are ordinary
   rows now, renameable and deletable like any other. Test fixtures
   (`load_report_test_data`) remain available for local data.

## Cross-org teams: what actually prevents one

`teams.validators.validate_team_in_org` is the single definition of the rule,
and it is enforced in **application code only**:

- `note_create` / `note_update` and `task_create` / `task_update` call it, so
  every write through GraphQL is checked.
- `Note.clean()` / `Task.clean()` call it, which is what covers the Django
  admin, whose `team` field is an unfiltered dropdown.

There is **no database constraint**. A writer that reaches neither path — a
`bulk_create`, a raw `UPDATE`, a `queryset.update()`, or a shell session
calling `save()` without `full_clean()` — can still store a team from another
organization.

So a cross-org audit *is* worth running after deploying, unlike a schema-
enforced rule where it would be pointless:

```sql
SELECT n.id, n.organization_id, t.organization_id AS team_org
FROM notes_note n JOIN teams_team t ON t.id = n.team_id
WHERE t.organization_id IS DISTINCT FROM n.organization_id;

SELECT k.id, k.organization_id, t.organization_id AS team_org
FROM tasks_task k JOIN teams_team t ON t.id = k.team_id
WHERE t.organization_id IS DISTINCT FROM k.organization_id;
```

Making this unstorable needs a composite foreign key on
`(team_id, organization_id)` referencing `teams_team(id, organization_id)`,
plus the `(id, organization)` unique constraint it would target. That is
**not in this release** — tracked separately, and until it lands the
application-level rule is the only thing holding.

## Known leftovers

- **Retire guardian's global-permission fallback (#2313).** Every
  `PermissionedQuerySet` now declares its layer via `organization_field`, so
  the remaining work is to stop relying on model-level grants for row access:
  audit which templates grant model-level permissions, decide per model
  whether it is shared or org-owned, and drop the fallback so
  `filter_for_user` cannot match rows the caller has no object grant on. Until
  that lands, the `organization_field` filter is the only thing standing
  between a model-level grant and every row in its table.
- `resolve_permission_group` first-match still used in
  `clients.create_client_document`, `referrals`, `hmis`, and the `teams`
  query fallback (mobile pre-org-header). Migrate to header-driven org
  (#2315). Team *mutations* are already header-driven; only the query
  fallback remains. Note the fallback resolves `CASEWORKER`, so an Org Admin
  who is not also a caseworker cannot list teams without the header — and
  document *ownership* on upload is still first-match, so "shared read,
  org-owned write" for client documents is not guaranteed until this lands.
- GraphQL `teamId` cannot be set to explicit `null` (strawberry
  `Maybe[ID]` rejects it) — teams can't be cleared via the API (#2316).
  Smaller than it looks: `Maybe[ID]`, `Maybe[ID] = UNSET` and
  `Maybe[ID | None]` all emit the same SDL, so it is not a breaking change
  and needs no codegen. `maybe_int_value` already returns `None` for
  `Some(None)`, so the resolvers need only the annotation change — but the
  presence guard around it (`if data.team_id:`) is what makes an explicit
  null distinguishable from an omitted field, so that guard has to stay.
- `HasOrgPerm` does not check that the user's group is the group holding the
  permission — see the separate fix PR. Until that lands, any org member
  effectively holds the union of every template's permissions in their org.
- `scripts/archived/backfill_attachment_perms.py` is a retired one-off
  (hardcoded SELAH org) — kept for reference only.

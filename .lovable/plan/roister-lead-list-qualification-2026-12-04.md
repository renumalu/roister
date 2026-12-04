# roister — Lead List Qualification

Build the six wireframe screens as a working app: campaigns stored in your Neon Postgres, real CSV cleaning, ICP PDF reading, AI-generated prompts, AI company-fit and title-fit scoring, post-fit checks, results table and CSV export.

## Screens (from the wireframe)
1. Campaigns dashboard — table (name, leads, status, created), search, status filter, view, delete with confirm, Create Campaign.
2. Create Campaign — name, drag-and-drop CSV and ICP PDF, validation, replace file, Cancel / Create.
3. Processing view — 5 steps (Import, Clean, Company Fit, Title Fit, Finalize), real progress %, counters (imported, after cleaning, companies scored, titles scored), errors, pause/resume.
4. Prompts tab — Company-Fit and Title-Fit prompts generated from the uploaded ICP; edit, save (versioned), copy.
5. Leads tab — server-side paginated table (email, first name, company, company fit, title fit, status), filters, search, row select, reasons on hover/expand, Export CSV (qualified only, all original columns plus cleaned names).
6. Overview tab — totals, after cleaning, company fit, title fit, dropped personal email, dropped domain mismatch, final qualified; breakdown of blank / malformed / duplicate / company no-fit / title no-fit.
Plus a Files tab (uploaded file names, sizes, extracted ICP text) and a basic Settings page (batch size, AI concurrency).

Look: white background, light grey surfaces, navy text, blue accents, rounded cards, status badges, left sidebar with Campaigns and Settings.

## Processing pipeline
```text
Upload CSV ─► parse (streamed, row errors recorded) ─► clean:
   blank email ─► malformed ─► duplicate (case-insensitive)
ICP PDF ─► text ─► AI extracts structured ICP ─► AI writes 2 prompts (editable)
Company Fit: one AI call per unique company (batched, cached per company)
   └─ fit only ─► Title Fit: AI per lead (batched)
        └─ fit only ─► personal-email check (with same-domain exception)
                     ─► email/company domain match (TLD variants allowed)
                     ─► clean first name + company name ─► qualified
```
Each dropped lead keeps one rejection reason, so counts never double up. Results are saved after every batch; a job can resume after interruption and re-running skips finished work.

## Technical details
- Stack: existing TanStack Start (React + TypeScript, Node server functions) instead of a separate Express app — same separation (all DB, PDF and AI work runs server-side only). Neon accessed through the linked Neon connection (server-side SQL over HTTP, parameterized); no Prisma, since the connection string stays with Lovable. Schema applied once as SQL migrations.
- Tables: campaigns, uploaded_files, icp_profiles, qualification_prompts (versioned), leads (raw jsonb + normalized columns + fit results + rejection reason), company_evaluations, processing_jobs, processing_batches; indexes on campaign_id, status, email, company key.
- Files: CSV contents stored as rows in leads (raw jsonb), PDF extracted text stored in icp_profiles; original files kept in a Neon bytea table (size-limited: CSV 50 MB, PDF 10 MB).
- Bulk inserts in chunks of a few hundred rows per batch transaction.
- Background work: the processing page drives the job by repeatedly calling a "run next batch" server function (the hosting has no long-running workers); progress is read from processing_jobs, so it reflects real state and survives reloads. Controlled AI concurrency (default 5), retries on rate limits.
- AI: Lovable AI Gateway default model with JSON-schema output {classification: fit|no_fit|insufficient_data, reason, confidence}; validated with zod.
- PDF text: unpdf (works server-side).
- Rule tests (vitest): email validation, dedupe, personal-email exception, domain matching examples, name cleaning and company suffix examples from the brief.
- REST-style routes under /api/campaigns/... mirror the endpoint list in the brief, plus /api/health.

## Deviations from the brief
- No separate Express/Render backend or Vercel split: one app with server-side functions, published on Lovable.
- Neon via the Lovable Neon connection rather than Prisma with a raw DATABASE_URL.
- No sign-in (single workspace); can be added later.

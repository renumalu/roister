# roister — Lead List Qualification

Upload a leads CSV and an ICP (Ideal Customer Profile) PDF. roister cleans the list, writes company-fit and title-fit prompts from the ICP, scores each company and title with AI, runs data-quality checks, and exports only the qualified leads.

Live app: https://roister.lovable.app · Health check: `GET /api/health`

## Features
- **Campaigns dashboard**: search, status filter, open, delete.
- **Create campaign**: drag-and-drop CSV and PDF, column mapping (email, company and title are required), validation, and the original files are saved.
- **Processing view**: five steps (Import, Clean, Company Fit, Title Fit, Finalize), progress from the database, counters, errors, pause and resume.
- **Prompts tab**: company-fit and title-fit prompts written from the ICP. You can edit them, every save is a new version, and you can copy them.
- **Leads tab**: server-side pagination, status and fit filters, search, row selection, and the reasons behind each result.
- **Overview**: totals for every stage and every rejection reason.
- **Files tab**: the uploaded files (open or download the originals) and the text pulled from the ICP.
- **Settings**: batch size and AI concurrency.
- **Export**: a CSV of qualified leads only.

## Tech stack and architecture
One full-stack app, not separately hosted frontend and backend:
- **TanStack Start** (React 19 + TypeScript, Vite) for the frontend and server functions. All database, PDF and AI work runs on the server.
- **Neon Postgres**, reached through the Lovable Neon connector (`src/lib/neon.server.ts`): parameterised SQL over HTTP. The connection string is stored by Lovable and never appears in the code. No ORM and no Redis.
- **Lovable AI Gateway** (`@lovable.dev/ai-gateway`, JSON-schema output) in `src/lib/ai.server.ts`.
- **unpdf** reads PDF text on the server; **PapaParse** streams the CSV in the browser.
- Tailwind CSS v4 and shadcn/ui.

```text
Browser (React)                        Server (TanStack Start)                    Neon Postgres
 ├ PapaParse streams the CSV ─ 250-row chunks ─► appendCsvChunk ─────────────► leads, uploaded_files
 ├ PDF upload ───────────────────────────────► uploadIcp → unpdf → AI ───────► icp_profiles, qualification_prompts
 └ campaign page loop ── runStep() ──────────► clean / company_fit / title_fit / finalize (locked, bounded)
                                               └ AI Gateway (bounded concurrency)
```

| Folder | Contents |
|---|---|
| `src/routes/` | Pages (`index`, `campaigns.new`, `campaigns.$id.*`, `settings`) and HTTP routes (`api/health`, `api/campaigns/$id/export`, `api/campaigns/$id/files/$kind`) |
| `src/lib/*.functions.ts` | Server functions the UI calls |
| `src/lib/*.server.ts` | Server-only code: database, AI, the processing pipeline |
| `src/lib/rules.ts` | Pure qualification rules (unit-tested) |
| `src/lib/csv.ts` | Turns parsed CSV chunks into rows and row-numbered errors |
| `src/test/` | Vitest tests |

## Database
The schema is in [`docs/schema.sql`](docs/schema.sql). Tables:
`campaigns`, `uploaded_files`, `campaign_attachments` (original file bytes), `icp_profiles` (extracted text plus structured ICP), `qualification_prompts` (versioned), `company_evaluations` (one AI result per unique company), `leads` (original row as jsonb, normalised fields, fit results, **one** `status` and `rejection_reason`), `processing_jobs` (stage, progress, errors, lock), `processing_batches` (per-batch success and failure counts), `app_settings`.

## Qualification pipeline
1. **Import / CSV preprocessing**: blank emails → `dropped_blank`, malformed emails → `dropped_malformed`. CSV parse errors are saved with their row numbers in `processing_jobs.errors`, and the rest of the file keeps importing. A stray or unclosed quote normally makes a CSV reader swallow the following lines into one field; `src/lib/csv.ts` splits that text back into lines and parses each one, so later valid rows are kept and the broken row is dropped as a malformed email.
2. **Clean**: duplicate emails (case-insensitive) → `dropped_duplicate`. The first occurrence is kept.
3. **ICP extraction**: unpdf reads the PDF text, then AI pulls out a structured ICP and writes both prompts, which you can edit and are versioned. The uploaded ICP is the only source of the criteria.
4. **Company fit**: one AI call per unique company (by domain, or by cleaned name when there is no domain), with the result cached and applied to all its leads. `fit`, `no_fit` or `insufficient_data`, with a reason and a confidence.
5. **Title fit**: only for company-fit leads, in batches of 20 people per AI call.
6. **Final checks** (title-fit leads only):
   - **Personal email**: drops gmail.com, googlemail.com, yahoo.com, ymail.com, hotmail.com, outlook.com, live.com, msn.com, icloud.com, me.com, aol.com, protonmail.com and proton.me, unless the company's own domain is that provider.
   - **Domain match**: the email domain must equal the company domain, be a subdomain of it, or share the same registrable name with a different TLD (`acme.io` vs `acme.com`, including `co.uk`-style TLDs). With no website, the domain is compared with the cleaned company name. Unrelated domains are rejected.
   - **Person name**: removes Dr, Prof, Professor, Mr, Mrs, Ms, Miss and Sir (with or without a period), emojis and symbols. If anything was removed, only the first word is kept (`Dr. Mary Ann` → `Mary`).
   - **Company name**: removes legal suffixes (Ltd, Pte Ltd, Co Ltd, Pvt Ltd, Inc, LLC, LLP, Corp, GmbH, PLC and more, including commas and periods) and headlines after ` - `, ` | `, ` : `, and handles brand names in parentheses (`TFWW, Inc (TForce Worldwide)` → `TForce Worldwide`).
7. **Qualified**: requires company fit, title fit, a non-personal email and a domain match. Every lead ends with exactly one status, so the reported counts never overlap.

## CSV export
`GET /api/campaigns/:id/export` streams **qualified leads only**: every original CSV column, plus `Clean First Name`, `Clean Company Name`, `Company Fit Reason` and `Title Fit Reason`.

## Large datasets
- The CSV is streamed in the browser (512 KB parse chunks) and sent in 250-row server calls; rows are bulk-inserted in one transaction per chunk.
- Each processing step is a bounded unit of work (`runStep`) guarded by a row lock in `processing_jobs`, so overlapping calls are safe, results are saved after every batch, and an interrupted job continues from the last saved batch.
- AI concurrency is capped (Settings, default 5). Companies are scored once and the result cached. Titles are sent in batches.
- Leads are paginated on the server with indexes on `(campaign_id, status)`, `(campaign_id, email_norm)` and `(campaign_id, company_key)`.
- **Limitation**: the hosting runs request-scoped workers with no long-running background jobs, so processing advances while a campaign page is open in a browser. It stops when the page is closed and continues where it left off when the page is reopened.

## Environment variables
See [`.env.example`](.env.example).

| Variable | Required | Purpose |
|---|---|---|
| `LOVABLE_API_KEY` | yes | Authorises the AI Gateway and the connector gateway |
| `NEON_API_KEY` | yes | The Lovable connection key (`lovc_…`) for the linked Neon database. It is not the connection string |
| `AI_TEST_MODE` | no | Set to `deterministic` only for throughput tests: company and title fit are then rule-based results labelled `[TEST MODE: deterministic, not AI]` |

On Lovable, both keys are added automatically once the Neon connection is linked to the project.

## Local setup
```sh
git clone <repository-url> && cd <repository>
bun install            # or: npm install
cp .env.example .env   # fill in LOVABLE_API_KEY and NEON_API_KEY
```
Database setup: create a Neon project, run `docs/schema.sql` in the Neon SQL editor, then link that database to the Lovable project with the Neon connector, which creates `NEON_API_KEY`. The app can't connect with a raw `DATABASE_URL`: every query goes through the connector gateway.

| Command | What it does |
|---|---|
| `bun run dev` | Dev server on http://localhost:8080 |
| `bun run test` | Unit tests: rules, metrics, broken CSV, attachments, routing |
| `bun run build` | Production build |

## Deployment
Published from Lovable (Publish button) to https://roister.lovable.app. The server code runs on Lovable's hosting, the environment variables come from the linked connection, and the database stays in Neon. Check a deployment with `GET /api/health`, which returns `{"ok":true}`.

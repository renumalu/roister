# roister — Lead List Qualification

roister takes a leads CSV and an ICP (Ideal Customer Profile) PDF. It cleans the list, writes company-fit and title-fit prompts from the ICP, uses AI to score each company and job title, runs data-quality checks, and exports only the qualified leads.

- Live app: https://roister.lovable.app
- Health check: `GET /api/health` → `{"ok":true}`

## Features
- **Campaigns dashboard**: search, filter by status, open and delete campaigns.
- **Create campaign**: drag-and-drop CSV and PDF upload, column mapping (email, company and title are required) and validation. The original files are saved.
- **Processing view**: five steps (Import → Clean → Company Fit → Title Fit → Finalize), live progress, counters, errors, pause and resume.
- **Prompts**: company-fit and title-fit prompts written from the ICP. You can edit and copy them, and every save creates a new version.
- **Leads**: server-side pagination, search, filters for status, company fit and title fit, row selection, and the reasons behind each result.
- **Overview**: totals for every stage and every rejection reason.
- **Files**: open or download the original CSV and PDF, and see the text pulled from the ICP.
- **Settings**: batch size and AI concurrency.
- **Export**: a CSV of qualified leads only.

## Tech stack
- **TanStack Start** (React 19 + TypeScript, Vite) runs both the frontend and the server functions.
- **Neon Postgres**, reached through the Lovable Neon connector with parameterised SQL over HTTP.
- **Lovable AI Gateway** (OpenAI `gpt-6.1-sol`) with JSON-schema structured output.
- **unpdf** reads PDF text on the server. **PapaParse** streams the CSV in the browser.
- **Tailwind CSS v4** and **shadcn/ui** for the interface.
- **Vitest** for unit tests.

## Architecture
    Browser (React)                     Server (TanStack Start)                 Neon Postgres
     ├ PapaParse streams CSV ─250-row chunks─► appendCsvChunk ──────────────► leads, uploaded_files
     ├ PDF upload ──────────────────────────► uploadIcp → unpdf → AI ───────► icp_profiles, qualification_prompts
     └ campaign page loop ── runStep() ─────► clean / company_fit / title_fit / finalize
                                               └ AI Gateway (bounded concurrency)

| Folder | Contents |
|---|---|
| `src/routes/` | Pages and HTTP routes (`api/health`, export, file download) |
| `src/lib/*.functions.ts` | Server functions the UI calls |
| `src/lib/*.server.ts` | Server-only code: database, AI, processing pipeline |
| `src/lib/rules.ts` | Pure qualification rules (unit-tested) |
| `src/lib/csv.ts` | CSV chunk parsing and recovery from broken rows |
| `src/test/` | Vitest tests |
| `docs/schema.sql` | Database schema |

## Database
Tables: `campaigns`, `uploaded_files`, `campaign_attachments`, `icp_profiles`, `qualification_prompts` (versioned), `company_evaluations`, `leads`, `processing_jobs`, `processing_batches`, `app_settings`. The full schema is in `docs/schema.sql`.

## Qualification pipeline
1. **Import**: blank emails and malformed emails are dropped. CSV parse errors are saved with their row numbers, and the rest of the file keeps importing.
2. **Clean**: duplicate emails (case-insensitive) are dropped. The first occurrence is kept.
3. **ICP extraction**: the PDF text becomes a structured ICP, and the two prompts are written from it.
4. **Company fit**: one AI call per unique company. The result is cached and applied to all of that company's leads.
5. **Title fit**: runs only for leads at fitting companies, 20 people per AI call.
6. **Final checks**: drops personal email providers and email domains that don't match the company. Cleans person names (removes titles such as Dr and Mr, and emojis) and company names (removes legal suffixes and taglines).
7. **Qualified**: the lead passed company fit, title fit and both email checks. Every lead ends with exactly one status, so the counts never overlap.

## CSV export
`GET /api/campaigns/:id/export` returns qualified leads only. It includes every original column plus `Clean First Name`, `Clean Company Name`, `Company Fit Reason` and `Title Fit Reason`.

## Environment variables
| Variable | Required | Purpose |
|---|---|---|
| `LOVABLE_API_KEY` | yes | AI Gateway and connector authorisation |
| `NEON_API_KEY` | yes | Lovable connection key for the linked Neon database |
| `AI_TEST_MODE` | no | `deterministic` for throughput tests only. Never set it in production |

## Local setup
    git clone <repository-url> && cd <repository>
    bun install
    cp .env.example .env     # fill in the keys
    bun run dev              # http://localhost:8080
    bun run test             # unit tests
    bun run build            # production build

Run `docs/schema.sql` in the Neon SQL editor, then link the database with the Lovable Neon connector.

## Deployment
The app is published from Lovable to https://roister.lovable.app. Check a deployment with `GET /api/health`.

## Known limitation
Processing moves forward while a campaign page is open. If the page is closed, processing pauses and continues from the last saved batch when the page is reopened.

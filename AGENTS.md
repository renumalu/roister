<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules (roister Lead List Qualification)
- Database is the user's Neon Postgres via the Lovable Neon connector (src/lib/neon.server.ts); never Lovable Cloud/Supabase — the assignment requires Neon.
- Schema changes are run once through the connector, not at request time; tables: campaigns, uploaded_files, icp_profiles, qualification_prompts (versioned), company_evaluations, leads, processing_jobs, processing_batches, app_settings.
- Pure qualification rules live in src/lib/rules.ts with tests in src/test/rules.test.ts — keep them pure so they stay testable.
- Each lead holds exactly one status/rejection_reason so summary counts never double-count.
- Processing advances via repeated bounded runStep calls (locked in processing_jobs) because Workers have no long-running jobs; the campaign page drives the loop.
- CSV is parsed in the browser and sent in 250-row chunks to stay inside server memory/request limits.
- AI calls use @lovable.dev/ai-gateway streamResponse with JSON schema output (src/lib/ai.server.ts).
- AI_TEST_MODE=deterministic (src/lib/ai.server.ts) swaps company/title-fit AI for labelled rule results, for throughput tests only; never set it in production.
- Lead status rules (importStatus, finalCheck, summarizeStatuses) live in src/lib/rules.ts and are shared by the server and tests, so metrics tests cover the real logic.

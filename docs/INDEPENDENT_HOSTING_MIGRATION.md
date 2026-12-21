# Creative Engine 2 — Independent Hosting Migration

## Goal
Move Creative Engine 2 to infrastructure controlled by its owner, with its own domain and no runtime dependency on Floot or AppDeploy. Preserve the existing AppDeploy app and Floot project as read-only/rollback references until the independent version is verified.

## Current repository facts (audited 2026-12-21)
- Repository: `tttttttwweeeechi-create/creative-engine2`
- Default branch: `main`
- Migration work branch: `independent-hosting-migration`
- Frontend: React 19 + TypeScript + Vite.
- Current package includes `@appdeploy/client`.
- Backend imports `@appdeploy/sdk` for routing, auth, database, storage, secrets and AI.
- The repository README explicitly says those services must be migrated before independent deployment.
- The current Floot staging project is separate and must not be overwritten. Its daily build-action limit is temporarily exhausted until 2026-12-22 09:00 UTC; re-audit its latest files after reset before porting recent work.

## Non-negotiable safety rules
- Never modify, delete, redeploy over, or unpublish the original AppDeploy app.
- Do not overwrite or publish the Floot staging project as the independent app.
- Work only on this migration branch until the owner reviews it.
- Keep payments disabled/test-only. Do not add live payment credentials or bypass provider verification.
- Never commit API keys, OAuth secrets, database passwords, or other credentials.
- Do not claim a feature is working until it has been tested on the independent staging deployment.

## Migration phases
1. **Source inventory:** compare this GitHub snapshot with the latest Floot project after its action limit resets; inventory frontend pages, editor features, provider adapters, assets, backend endpoints, database tables and tests.
2. **Provider inventory:** identify the AI providers already selected and the integration code already present. Reuse existing provider APIs where compatible; store credentials only as host-managed environment secrets. Do not assume an API key is present until confirmed through the owner's secure provider dashboard.
3. **Decouple frontend:** remove AppDeploy client dependencies and replace auth/API calls with typed application services. Preserve local editing and export paths that work without a cloud account.
4. **Independent backend:** replace AppDeploy auth, database, object storage, secrets, AI routing, invitations and realtime with portable services. Keep AI provider adapters modular so one provider outage does not break the editor.
5. **Data migration:** export and map database records and user-owned media only after a backup exists; verify ownership and access rules before switching traffic.
6. **Independent staging:** build and deploy to a separate staging host, configure environment variables, and test sign-in, project save/load, media upload, AI provider calls, and exports.
7. **Domain and launch:** connect the owner's domain only after staging passes. Keep rollback copies and the old projects intact until the new version is stable.

## Initial architecture direction
Use a portable React/Vite frontend and a conventional Node-compatible API/backend with PostgreSQL and object storage. Select the exact host and storage/auth vendors only after checking available accounts, costs, regional availability and required features. Avoid choosing a static-only host for the whole application unless the backend is separately deployed.

## Open verification items
- The current public repository snapshot is not the same as the latest Floot staging build; re-read latest Floot files after reset.
- Confirm exact AI provider names, API integration paths, rate limits and secret availability without exposing credential values.
- Confirm whether any production user data exists and whether it needs migration.
- Video export, multi-track export, cloud sync and authentication must be individually tested after migration.

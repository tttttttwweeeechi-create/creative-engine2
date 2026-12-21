# Creative Engine 2 — Claude handoff

**Updated:** 21 December 2026

## Start here
This repository is an existing React/Vite/TypeScript AI creative studio and browser-based video editor. Read this file and the whole codebase before changing anything. Do not rebuild it from scratch.

- Live app: https://creative-engine-pk7f4m.v2.appdeploy.ai/
- AppDeploy app ID: `creative-engine-pk7f4m`
- Latest live source snapshot: AppDeploy version `1797835839809` (v100).
- Repository: https://github.com/tttttttwweeeechi-create/creative-engine2
- Handoff branch: `claude-handoff-2026-12-21`
- This branch includes the current AppDeploy v100 `src/App.tsx`; `main` is unchanged.

## Non-negotiable safety and preservation rules
1. Keep the existing live AppDeploy app online and untouched during migration work.
2. Work on this handoff branch or another feature branch. Do not force-push, overwrite, or delete `main`.
3. Preserve existing pages, editor features, project data flows, and UI. Do not replace real features with demo buttons or fake success messages.
4. Never ask the owner to paste API keys into chat, source code, commits, or screenshots. Do not commit `.env` files or real secret values. Use encrypted provider secret storage.
5. Keep all payments in Paystack test mode. Do not activate real charges or bypass business/KYC requirements.
6. Do not claim a feature works until it has been tested using the real browser/device/provider path. Clearly label what is verified and what is untested.

## Current production/deployment state
- AppDeploy hosts the current production app. The last recorded QA for v100 was ready with no frontend, backend, or network errors.
- AppDeploy reported that the account's free deployment window has ended and new deployments/changes are blocked until the account upgrades. This is a publishing restriction; it does not mean the app or source is lost.
- Render previously required payment information for deployment (HTTP 402).
- Railway previously blocked provisioning because the workspace's free-plan resource limit had been reached.
- A separate Floot staging app exists but is only a partial UI scaffold: AI generation is disabled pending backend/provider migration, and its media import is not a complete editor. It is not the production source of truth.
- Do not modify production while investigating staging or hosting alternatives.

## Stack and architecture
- React 19, TypeScript, Vite, Tailwind CSS, Lucide icons.
- Main frontend: `src/App.tsx`, `src/index.css`, `src/main.tsx`.
- Backend: `backend/index.ts`, `backend/realtime.ts`, `backend/realtime-subscribers.ts`.
- Tests/specs: `tests/tests.json`.
- Roadmap: `docs/PRODUCT_ROADMAP.md`.
- Package dependency includes `@appdeploy/client`. The app relies on AppDeploy services for parts of authentication, database, object storage, secrets, AI routing, invitations and realtime. Search actual call sites before planning replacement.
- Merely hosting the Vite frontend on a static host will not make the app independent. Either retain a supported hybrid connection to AppDeploy services or migrate each required backend capability deliberately.

## Existing product areas
- Home/dashboard and AI Lab.
- AI Lab modes: Auto Edit, Image, Storyboard, Captions, 3D Plan, Video, Voice, Music/SFX.
- Video editor: multi-track timeline, media import, drag/reorder, trim/split, undo/redo, transforms/keyframes, text overlays/animations, filters/transitions, music and sound-effect controls, preview, SRT captions, and browser export.
- Projects, team/invites, plans/billing, settings.

## Latest export changes in v100
The current `src/App.tsx` includes the export fix:
- Tracks which clips are active and only seeks/starts playback when a clip becomes active, rather than repeatedly resetting currentTime during every frame. This was intended to reduce export stutter.
- Validates finite source duration and readable video dimensions before export; gives a codec conversion hint for unreadable media.
- Sets playback rate before connecting the source video to the audio mix.
- Uses a 1,000 ms MediaRecorder chunk interval rather than 250 ms.
- Increases seek timeout to 12 seconds and handles source media errors.

**Verification limitation:** AppDeploy's recorded QA showed no frontend/backend/network errors, but export was not independently tested with the owner's own clips, Android device, browser, or codec combinations. Do not promise universal video decoding or guaranteed smooth export.

**360 video distinction:** do not confuse 360p resolution with 360° panoramic video. This code snapshot does not prove a complete 360° spherical/equirectangular projection and export pipeline. Investigate the requested workflow and required viewer metadata before advertising full 360° support.

## Provider secrets
The app has used these secret names (values are deliberately not included):
- `ELEVENLABS_API_KEY`
- `RUNWAY_API_KEY`
- `PAYSTACK_PUBLIC_KEY`
- `PAYSTACK_SECRET_KEY`
- `PAYSTACK_TEST_SECRET_KEY`

Check actual references before configuring new hosts. Use placeholders in `.env.example`, not real values. Never expose current AppDeploy vault contents. Keep Paystack test-only.

## Claude's first tasks
1. Read all source files, especially `src/App.tsx`, `src/index.css`, `backend/index.ts`, realtime modules and the roadmap.
2. Run `npm install` and `npm run build`; report actual results before broad edits.
3. Map all AppDeploy SDK imports/API calls to their features and identify which services can remain or need migration.
4. Make a migration matrix for auth, DB, storage, AI routing/providers, secrets, invitations, realtime and payments. Check current free-tier restrictions before selecting a host.
5. Keep the original UI and features. Migrate one service boundary at a time using adapters and tests. Do not fake backend functionality.
6. Create/test a separate staging deployment. Leave the production AppDeploy URL alone.
7. Test imports and exports with multiple clips, audio, timeline edits, output settings, cancellation, codec failures and mobile layout.
8. Keep payments in test mode only.

## Local commands
```bash
npm install
npm run dev
npm run build
npm run preview
```

The package provides `dev`, `build`, and `preview` scripts. Verify actual build output rather than assuming it passes.

## Copy-paste instruction for Claude
Continue Creative Engine 2 as an existing product. Read this handoff and inspect the whole repository first. Preserve the current interface and features. Start with dependency/build verification, then map every AppDeploy SDK dependency and propose a staged migration. Keep production AppDeploy untouched, do not overwrite main, do not fake AI/provider functionality, never request or expose secret values, and keep Paystack test-only. Clearly separate tested behavior from assumptions.

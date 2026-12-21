# Creative Engine 2

AI-powered creative studio and browser-based video editor.

## Independent migration branch

The `independent-hosting-migration` branch is the active self-hosting workstream. The frontend uses a local API client and no longer imports the proprietary `@appdeploy/client` package. A portable Node/Express API and PostgreSQL schema live in `server/`.

The old `backend/index.ts` is retained as a historical AppDeploy backend reference; it is not the entrypoint for the independent server. The independent server starts with `npm run start`, serves the Vite build from `dist/`, and applies `server/schema.sql` at startup.

## Installable app and offline behavior

The frontend now has a Progressive Web App manifest and a service worker. Once deployed over HTTPS and opened online at least once, supported browsers can offer an install option and cache the app shell for offline launch. On Android and desktop Chromium browsers, use the browser's Install app option; on iPhone/iPad, use Share → Add to Home Screen.

Offline mode is intentionally limited: the editor shell and previously loaded static assets may open, but sign-in, cloud projects, shared team data, uploaded media, and all remote AI providers require an internet connection. API and media responses are deliberately excluded from the service-worker cache. This is an installable web app, not yet a signed APK, Play Store package, or native Windows installer.

## Local development

1. Install dependencies: `npm install`.
2. Create a PostgreSQL database and copy `.env.example` to `.env`.
3. Fill in `DATABASE_URL`, a random `JWT_SECRET`, and only the provider keys you have access to.
4. In one terminal run `npm run api:dev`.
5. In another terminal run `npm run dev`. The Vite development server proxies `/api` and `/media` to the backend at `http://127.0.0.1:3000`; set `API_PROXY_TARGET` if your API runs elsewhere.

For production, run `npm run build` then `npm run start`. The server serves the frontend and API from one origin. Set `MEDIA_DIR` and `PRIVATE_MEDIA_DIR` to separate persistent storage locations on the host and `APP_PUBLIC_URL` to the public app URL for shareable team invitations.

## Self-host with Docker Compose

1. Install Docker Desktop (Windows/macOS) or Docker Engine + Compose (Linux).
2. Copy `.env.docker.example` to `.env`, then set a unique alphanumeric `POSTGRES_PASSWORD` and a different random `JWT_SECRET` (at least 32 characters). Keep the file private.
3. Run `docker compose up --build -d`.
4. Open `http://localhost:3000`. The database and uploaded media persist in Docker volumes.
5. Stop with `docker compose down`. To remove stored database/media too, Docker volume deletion is destructive; do not run it unless you intend to erase all app data.

This is a local self-hosting path, not a public internet deployment. For public access, configure HTTPS, a reverse proxy/domain, backups, and persistent storage first. The container does not automatically install Ollama or any AI model. The local Ollama adapter is currently for a server running directly on the same machine; it is not preconfigured in this Compose template.

## Provider configuration

- AI planning and visual Auto Edit: optionally run a local Ollama server on the same host and set `LOCAL_AI_BASE_URL=http://127.0.0.1:11434/v1` plus `LOCAL_AI_MODEL=llama3.2` (or another model installed in Ollama). No cloud API key is needed for this local text model. The local endpoint is deliberately restricted to localhost. Alternatively use the OpenAI-compatible DeepSeek/Xkiro endpoint (`AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`), Google Gemini (`GEMINI_API_KEY`, `GEMINI_TEXT_MODEL`), or Hugging Face Inference Providers (`HF_TOKEN`, `HF_CHAT_MODEL`, `HF_VISION_MODEL`). Vision-based Auto Edit requires a local vision model or compatible cloud vision provider.
- Image generation: Google Gemini (`GEMINI_API_KEY`, `GEMINI_IMAGE_MODEL`) or Hugging Face Inference Providers (`HF_TOKEN`, `HF_IMAGE_MODEL`); an OpenAI-compatible image API remains an optional fallback.
- Optional OpenAI-compatible image fallback: `IMAGE_API_KEY`, `IMAGE_API_BASE_URL`, `IMAGE_MODEL`.
- Video generation: `RUNWAY_API_KEY`.
- Voice, music, sound effects and timed transcription: `ELEVENLABS_API_KEY`.

For account verification and password recovery, optionally set `RESEND_API_KEY` and `EMAIL_FROM` to a sender address on a domain verified with Resend. For Google sign-in, set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI`; register the exact callback URL with Google and use HTTPS on a public deployment. Without these settings, accounts still work, but verification emails and password-reset emails cannot be delivered. The password-reset request intentionally returns the same message whether an email exists or not.

Never commit `.env` or paste secrets into chat. Add credentials only through the host's encrypted environment-variable settings.

## Migration status — not production-ready yet

The independent branch currently includes:
- Email/password accounts with signed HTTP-only sessions, optional Resend email verification and one-time password-reset links. Password resets invalidate existing signed-in sessions.
- Optional Google sign-in using the server-side OAuth authorization-code flow with signed, expiring state validation.
- PostgreSQL cloud projects, optimistic save-conflict checks, 10 recovery versions and restore.
- Authenticated private media library API for image, audio and video uploads (8 MB per file), listing, download and deletion. Files are stored outside the public `/media` directory and are owner-scoped.
- Isolated team workspaces, role-based invitations and shareable invite links (automatic invitation email is not connected).
- Export usage tracking and idempotent reserve/complete/release endpoints; in-app billing remains disabled.
- AI production plans, storyboards, caption drafts, 3D scene specifications, editor command proposals and a safe official-documentation learner.
- Vision-based Auto Edit planning when the selected AI model supports image input.
- Image generation, Runway text/image-to-video task handling and ElevenLabs voices/audio/music/transcription.
- Local editor autosave and local export remain independent of cloud sign-in.

Still to complete and verify: real-device PWA installation, public HTTPS deployment, and native APK/desktop installer packaging. Workspace member lists, invitations and shared projects are scoped to a workspace, with cross-workspace denial covered by the API smoke test. Browser smoke tests now cover app launch, offline shell, account registration/sign-in, Google OAuth fallback, visible image-only preview/export, imported-video playback and non-empty video export, cancellation without partial downloads, and mobile viewport rendering. Multi-track export behavior and provider-generated assets still need broader real-device and real-account integration tests.

CI now verifies Node server syntax, unit tests, the Vite production build, Docker Compose configuration, a standalone Docker image, independent API/database flows, private media authorization, workspace isolation, and Playwright browser/offline/export smoke tests. Passing CI does not prove live provider credentials, production database provisioning, public hosting or real-device behavior.

Do not route production traffic to this branch until staging is deployed and tested. Original AppDeploy and Floot projects remain untouched. No live payments are enabled.

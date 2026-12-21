# Creative Engine 2

AI-powered creative studio and browser-based video editor.

## Independent migration branch

The `independent-hosting-migration` branch is the active self-hosting workstream. The frontend now uses a local API client rather than importing the proprietary `@appdeploy/client` package. A portable Node/Express API and PostgreSQL schema are in `server/`.

The old `backend/index.ts` is retained as a historical AppDeploy backend reference; it is not the entrypoint for the independent server. The independent server starts with `npm run start`, serves the Vite build from `dist/`, and applies `server/schema.sql` at startup.

## Local development

1. Install dependencies: `npm install`.
2. Create a PostgreSQL database and copy `.env.example` to `.env`.
3. Fill in `DATABASE_URL`, a random `JWT_SECRET`, and only the provider keys you have access to.
4. In one terminal run `npm run api:dev`.
5. In another terminal run `npm run dev`.

For a production build, run `npm run build` then `npm run start`. The server serves both the built frontend and the API from one origin. Set `MEDIA_DIR` to persistent storage on the host.

## Provider configuration

- AI planning: OpenAI-compatible endpoint settings `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` (the example uses the DeepSeek Flash endpoint discussed in this project).
- Image generation: `IMAGE_API_KEY`, `IMAGE_API_BASE_URL`, `IMAGE_MODEL`.
- Video generation: `RUNWAY_API_KEY`.
- Voice, music, sound effects and transcription: `ELEVENLABS_API_KEY`.

Never commit `.env` or paste secrets into chat. Add credentials only through the host's encrypted environment-variable settings.

## Migration status — not production-ready yet

The independent foundation currently includes email/password sessions, PostgreSQL user/project/job tables, cloud project save/load/delete, AI planning/storyboard/caption/scene planning, AI editor command proposals, OpenAI-compatible image generation, Runway text/image-to-video task handling, and ElevenLabs voices/audio/transcription adapters.

Still to migrate and verify: project version history, team invitations/workspaces, export credits and usage, billing (kept disabled), advanced visual Auto Edit, provider-learning, remaining media/asset management, and full end-to-end browser tests. Some editor actions will remain local until those routes are migrated.

Do not use production traffic or real payments until the full test suite passes and a separate staging deployment has been verified. Original AppDeploy and Floot projects remain untouched.

# Independent API — migration foundation

This portable backend slice provides:
- email/password accounts with signed HTTP-only sessions;
- PostgreSQL-backed project records;
- health and provider status checks;
- OpenAI-compatible AI planning;
- Runway text-to-video creation and task polling;
- ElevenLabs voices, speech, sound-effect and music generation.

## Local setup
1. Create a PostgreSQL database.
2. Run: psql "$DATABASE_URL" -f server/schema.sql
3. Copy .env.example to .env and fill secrets locally.
4. Run npm install, then npm run api:dev.

Never commit .env or paste provider keys into chat. Add credentials only through encrypted environment-variable settings on the host.

## Migration status
This is not yet a drop-in replacement for the full AppDeploy API. The current frontend still imports @appdeploy/client, and project version history, export credits, team invites, billing, captions/transcription, image generation, image-to-video and editor intelligence still need migration and tests. Do not point production traffic at this API yet.

Billing is intentionally absent and disabled.

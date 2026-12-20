# Creative Engine 2

AI-powered creative studio and browser-based video editor.

## Current migration state

This repository is the source snapshot exported from AppDeploy app `creative-engine-pk7f4m`.
The frontend and backend currently depend on AppDeploy client/SDK services for authentication,
database, object storage, secrets, AI routing, and invitations. Those services must be migrated
or deliberately retained before this project can run independently on Render.

Do not deploy as a standalone Render application until the AppDeploy SDK dependencies have been
replaced or a supported hybrid architecture has been configured.

## Local development

```bash
npm install
npm run dev
```

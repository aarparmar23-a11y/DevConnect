# DevSpace Production Deployment Guide

This guide covers deploying **DevSpace** to public production using:
- **Vercel** — React + Vite frontend
- **Render** — FastAPI + WebSocket backend
- **Supabase PostgreSQL** — persistent shared relational database
- **Supabase Storage** — persistent private object storage for uploaded files

> **Security rule:** Never expose `DATABASE_URL`, `JWT_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_CLIENT_SECRET`, or `GITHUB_TOKEN_ENCRYPTION_KEY` in frontend code or `VITE_*` variables. They belong strictly in Render environment variables.

---

## 1. Set Up Supabase (PostgreSQL + Storage)

1. Create a new project in [Supabase](https://supabase.com/).
2. **PostgreSQL Database (`DATABASE_URL`)**:
   - Go to **Project Settings → Database → Connection string**.
   - Copy the **Session pooler** (port `5432`, IPv4-compatible for Render) or **Transaction pooler** URI.
   - Ensure `?sslmode=require` is appended, e.g.:
     ```text
     postgresql+psycopg://postgres.<project-ref>:<DB_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require
     ```
   - Note: DevSpace automatically normalizes `postgres://` and `postgresql://` to `postgresql+psycopg://`.
3. **Supabase Storage (`devspace-files` bucket)**:
   - Go to **Storage → Buckets → New bucket**.
   - Name it `devspace-files` and keep **Public bucket = OFF (Private)**.
   - Why private? DevSpace enforces workspace membership, project membership, and `restricted` file permissions in FastAPI before streaming files to authorized users.
   - Go to **Project Settings → API** and copy:
     - `Project URL` → `SUPABASE_URL`
     - `service_role` secret key → `SUPABASE_SERVICE_ROLE_KEY`

---

## 2. Deploy the FastAPI Backend on Render

You can deploy via the included [render.yaml](render.yaml) Blueprint or manually as a **Web Service**:

- **Root Directory**: `backend`
- **Runtime**: Python 3.11
- **Build Command**:
  ```bash
  pip install -r requirements.txt
  ```
- **Start Command**:
  ```bash
  alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT
  ```
- **Health Check Path**: `/health` (verifies database connectivity via `SELECT 1` and returns HTTP `200`).

### Render Environment Variables

| Variable | Required | Example / Notes |
| :--- | :--- | :--- |
| `ENVIRONMENT` | Yes | `production` (enforces JWT secret check & disables dev `create_all`) |
| `DEBUG` | Yes | `false` |
| `SEED_DEMO_DATA` | Optional | `true` (seeds Acme Engineering demo workspace on first boot; set `false` if unwanted) |
| `DATABASE_URL` | Yes | Supabase PostgreSQL URI with `?sslmode=require` |
| `JWT_SECRET_KEY` | Yes | Random 32+ char string (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `FRONTEND_URL` | Yes | `https://your-app.vercel.app` (no trailing slash) |
| `BACKEND_CORS_ORIGINS` | Yes | Comma-separated origins, e.g. `https://your-app.vercel.app` |
| `BACKEND_CORS_ORIGIN_REGEX` | Optional | `https://.*\.vercel\.app` (if using Vercel preview URLs) |
| `STORAGE_BACKEND` | Yes | `supabase` |
| `SUPABASE_URL` | Yes | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase `service_role` key (server-side only) |
| `SUPABASE_STORAGE_BUCKET` | Yes | `devspace-files` |
| `GITHUB_CLIENT_ID` | Optional | GitHub OAuth App Client ID |
| `GITHUB_CLIENT_SECRET` | Optional | GitHub OAuth App Client Secret |
| `GITHUB_REDIRECT_URI` | Optional | `https://your-app.vercel.app/github/callback` |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | Optional | High-entropy secret for encrypting stored GitHub tokens |
| `AI_ENABLED` | Optional | `false` (set `true` only if hosting a reachable Ollama endpoint) |
| `OLLAMA_BASE_URL` | Optional | Reachable HTTPS URL for Ollama if `AI_ENABLED=true` |
| `OLLAMA_MODEL` | Optional | `llama3.1` |

---

## 3. Deploy the React Frontend on Vercel

1. Import the repository into [Vercel](https://vercel.com/).
2. Set **Root Directory** to `frontend`.
3. Vercel reads [frontend/vercel.json](frontend/vercel.json) automatically:
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - **SPA Rewrite**: All routes rewrite to `/index.html` so deep links (`/app`, `/login`, `/github/callback`, `/invite/:token`) work on refresh.

### Vercel Environment Variables

| Variable | Required | Example / Notes |
| :--- | :--- | :--- |
| `VITE_API_URL` | Yes | `https://devspace-api.onrender.com` (your Render service URL, no trailing slash) |
| `VITE_WS_URL` | Optional | `wss://devspace-api.onrender.com` (automatically derived as `wss://` from `VITE_API_URL` if omitted) |

> After Vercel gives you your production domain (e.g. `https://devspace-app.vercel.app`), update `FRONTEND_URL`, `BACKEND_CORS_ORIGINS`, and `GITHUB_REDIRECT_URI` on Render and redeploy Render if needed.

---

## 4. Configure GitHub OAuth (Optional)

1. Go to **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set **Homepage URL** to `https://your-app.vercel.app`.
3. Set **Authorization callback URL** to `https://your-app.vercel.app/github/callback`.
4. Add `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_REDIRECT_URI` to Render environment variables.
5. Without OAuth configured, users can still link public GitHub repositories by `owner/repo` name.

---

## 5. Post-Deployment Verification Checklist

1. **Health Check**: Open `https://<render-domain>/health` — confirm HTTP `200` and `"database": "connected"`, `"storage": "supabase"`.
2. **Auth & Demo Login**: Open `https://<vercel-domain>/login`, test registration or sign in (`alex@devspace.dev` / `DevSpace123!` if `SEED_DEMO_DATA=true`).
3. **WebSockets (`WSS`)**: Open a project **Chat & DMs** screen, confirm the top-bar badge reads **Live** (green), open a second browser/incognito session, and verify real-time message delivery and online presence updates.
4. **Shared Database & Files**: Upload a file in **Files**, verify it appears in the `devspace-files` bucket in Supabase Storage, download/preview it from another user session, and confirm `restricted` visibility blocks unauthorized workspace members (`403`).
5. **Kanban & Notifications**: Move a task across columns and confirm changes persist across page reloads and across users.

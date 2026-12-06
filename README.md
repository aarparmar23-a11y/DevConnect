# DevSpace — All-in-One Developer Collaboration Platform

DevSpace combines Discord-style real-time communication, GitHub repository collaboration, Google Drive-style file management, and Trello-style Kanban project management into a single dark-first developer workspace.

## Architecture & Tech Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend**: Python FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2, native WebSockets
- **Database**: PostgreSQL 16 (Docker Compose) with SQLite fallback for local development without Docker
- **Authentication**: Argon2 password hashing (`argon2-cffi`) + JWT access & rotating refresh tokens + password reset flow
- **Storage**: `StorageBackend` abstraction supporting local filesystem (`STORAGE_BACKEND=local`) and MinIO S3 (`STORAGE_BACKEND=minio`)
- **GitHub Integration**: Server-side GitHub OAuth & REST API client with Fernet-encrypted token storage
- **AI-Ready Module**: Optional Ollama integration layer (`AI_ENABLED=true`) for document summarisation and project summaries

## Folder Structure

```text
devspace/
├── docker-compose.yml          # PostgreSQL 16, FastAPI backend, Nginx frontend, optional MinIO profile
├── .env.example                # Documented environment configuration
├── backend/
│   ├── alembic/                # Database migrations
│   ├── app/
│   │   ├── api/v1/             # Modular routers: auth, users, workspaces, projects, channels, files, tasks, github, notifications, search, ai
│   │   ├── core/               # Settings, security (Argon2/JWT/Fernet), RBAC dependencies, logging
│   │   ├── db/                 # Session engine and idempotent seed script
│   │   ├── models/             # SQLAlchemy models
│   │   ├── schemas/            # Pydantic schemas
│   │   ├── services/           # StorageBackend (Local/MinIO), WebSocket manager, GitHub client, AI service
│   │   └── tests/              # Integration tests
└── frontend/
    └── src/
        ├── api/                # Fetch client with automatic JWT refresh
        ├── components/         # Design system primitives, AppShell, GlobalSearchModal, NotificationBell
        ├── contexts/           # Auth, Theme (System/Dark/Light), Workspace, WebSocket, Toast
        └── pages/              # Landing, Auth, Dashboard, Project Overview, Chat, Drive, Kanban, GitHub, Notifications, Settings
```

## Quick Start (Docker Compose — PostgreSQL + Full Stack)

1. Copy the environment file and set a secure `JWT_SECRET_KEY`:

   ```bash
   cp .env.example .env
   ```

2. Start PostgreSQL, run Alembic migrations, seed demo data, and launch backend + frontend:

   ```bash
   docker compose up --build
   ```

   - Web App: https://dev-connect-livid.vercel.app
   - FastAPI Swagger Docs: https://dev-connect-livid.vercel.app/docs
   - Optional MinIO Object Storage: `docker compose --profile storage up --build` (set `STORAGE_BACKEND=minio` in `.env`)

## Local Development Setup (Without Docker)

### 1. Backend (FastAPI + Alembic)

```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

> By default, `.env.example` uses `DATABASE_URL=sqlite:///./devspace.db` for zero-dependency local testing. For local PostgreSQL, set `DATABASE_URL=postgresql+psycopg://user:pass@localhost:5432/devspace`.

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open dev-connect-livid.vercel.app in your browser. Vite proxies `/api` and `/ws` directly to `http://localhost:8000`.

## Demo Credentials (Seeded Automatically on Startup)

| Role | Email | Password |
| :--- | :--- | :--- |
| Workspace Owner | `alex@devspace.dev` | `DevSpace123!` |
| Workspace Admin | `maya@devspace.dev` | `DevSpace123!` |
| Workspace Member | `liam@devspace.dev` | `DevSpace123!` |

Demo workspace **Acme Engineering** includes two projects (`DevSpace Core Platform` and `Design System & Web App`), channels (`#general`, `#backend-api`, `#deployments`, `#design-critique`), sample Drive files with restricted permissions, Kanban tasks across all 5 columns, and unread notifications.

## GitHub OAuth Configuration (Optional)

1. Create a GitHub OAuth App at **GitHub Settings → Developer settings → OAuth Apps**.
2. Set Authorization callback URL to `http://localhost:5173/github/callback`.
3. Add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to `.env`.
4. Without OAuth configured, you can still link public repositories by `owner/repo` on any project's **GitHub** page.

## Running Backend Tests

```bash
cd backend
python -m pytest -v
```

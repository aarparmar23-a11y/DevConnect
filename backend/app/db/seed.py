from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.logging import logger
from app.core.security import hash_password
from app.models.chat import Channel, DirectMessageThread, Message, MessageReaction
from app.models.file import FileActivity, FileItem, FilePermission, Folder
from app.models.notification import Notification
from app.models.project import ActivityLog, Project, ProjectMember
from app.models.task import Task, TaskComment, TaskLabel
from app.models.user import User, UserPresence
from app.models.workspace import Workspace, WorkspaceMember
from app.services.rbac import ensure_project_default_roles
from app.services.storage import get_storage_backend


def seed_demo_data(db: Session) -> None:
    """Idempotently seed a rich demo workspace, projects, channels, files, and Kanban tasks."""
    existing = db.query(User).filter(User.email == "alex@devspace.dev").first()
    if existing:
        return

    logger.info("Seeding DevSpace demo workspace and sample developer data...")
    now = datetime.now(timezone.utc)

    # 1. Users
    alex = User(
        email="alex@devspace.dev",
        username="alexrivera",
        full_name="Alex Rivera",
        password_hash=hash_password("DevSpace123!"),
        role_title="Staff Systems Engineer",
        department="Platform Infrastructure",
        location="San Francisco, CA",
        bio="Building distributed developer tooling and real-time collaboration infra.",
        status_text="Shipping v2.4 release",
        presence_status="online",
    )
    maya = User(
        email="maya@devspace.dev",
        username="mayachen",
        full_name="Maya Chen",
        password_hash=hash_password("DevSpace123!"),
        role_title="Product & Frontend Lead",
        department="Design Systems",
        location="New York, NY",
        bio="Design systems, React architecture, and accessible developer UX.",
        status_text="Reviewing PR #42",
        presence_status="online",
    )
    liam = User(
        email="liam@devspace.dev",
        username="liamokafor",
        full_name="Liam Okafor",
        password_hash=hash_password("DevSpace123!"),
        role_title="Backend & Platform Engineer",
        department="Core API",
        location="London, UK",
        bio="FastAPI, PostgreSQL performance, and object storage pipelines.",
        status_text="In deep work",
        presence_status="away",
    )
    db.add_all([alex, maya, liam])
    db.flush()

    db.add_all([
        UserPresence(user_id=alex.id, manual_status="online", is_online=False),
        UserPresence(user_id=maya.id, manual_status="online", is_online=False),
        UserPresence(user_id=liam.id, manual_status="away", is_online=False),
    ])

    # 2. Private Demo Workspaces (1 owner per workspace — strict workspace isolation)
    workspace = Workspace(
        name="Acme Engineering",
        slug="acme-engineering",
        description="Alex's private developer workspace for platform infrastructure.",
        icon_color="#6366f1",
        owner_id=alex.id,
    )
    maya_ws = Workspace(
        name="Maya's Workspace",
        slug="mayachen-workspace",
        description="Maya's private design systems and UI engineering workspace.",
        icon_color="#10b981",
        owner_id=maya.id,
    )
    liam_ws = Workspace(
        name="Liam's Workspace",
        slug="liamokafor-workspace",
        description="Liam's private backend infrastructure workspace.",
        icon_color="#0ea5e9",
        owner_id=liam.id,
    )
    db.add_all([workspace, maya_ws, liam_ws])
    db.flush()

    db.add_all([
        WorkspaceMember(workspace_id=workspace.id, user_id=alex.id, role="owner"),
        WorkspaceMember(workspace_id=maya_ws.id, user_id=maya.id, role="owner"),
        WorkspaceMember(workspace_id=liam_ws.id, user_id=liam.id, role="owner"),
    ])
    db.flush()

    # 3. Projects (owned in each creator's private workspace, shared explicitly at project level)
    core_proj = Project(
        workspace_id=workspace.id,
        name="DevSpace Core Platform",
        key="CORE",
        description="Real-time collaboration engine, WebSocket gateway, and authentication microservices.",
        readme=(
            "# DevSpace Core Platform\n\n"
            "## Architecture Overview\n"
            "- **API Gateway**: FastAPI + Pydantic v2 with JWT access/refresh rotation.\n"
            "- **Realtime Layer**: Native WebSockets with room fan-out and presence tracking.\n"
            "- **Storage Abstraction**: Local filesystem in dev, MinIO S3 in production.\n"
        ),
        color="#6366f1",
        created_by_id=alex.id,
    )
    ui_proj = Project(
        workspace_id=maya_ws.id,
        name="Design System & Web App",
        key="UI",
        description="Charcoal dark-first component library, Kanban board, and shared Drive explorer.",
        readme=(
            "# Design System & Web App\n\n"
            "Tokenized CSS variables supporting dark-first and light themes, keyboard-accessible dialogs, "
            "and responsive multi-pane navigation.\n"
        ),
        color="#10b981",
        created_by_id=maya.id,
    )
    db.add_all([core_proj, ui_proj])
    db.flush()

    core_roles = ensure_project_default_roles(db, core_proj.id)
    ui_roles = ensure_project_default_roles(db, ui_proj.id)
    db.add_all([
        ProjectMember(project_id=core_proj.id, user_id=alex.id, role="owner", role_id=core_roles["owner"].id),
        ProjectMember(project_id=core_proj.id, user_id=maya.id, role="admin", role_id=core_roles["admin"].id),
        ProjectMember(project_id=core_proj.id, user_id=liam.id, role="editor", role_id=core_roles["editor"].id),
        ProjectMember(project_id=ui_proj.id, user_id=maya.id, role="owner", role_id=ui_roles["owner"].id),
        ProjectMember(project_id=ui_proj.id, user_id=alex.id, role="admin", role_id=ui_roles["admin"].id),
        ProjectMember(project_id=ui_proj.id, user_id=liam.id, role="editor", role_id=ui_roles["editor"].id),
    ])
    db.flush()

    # 4. Channels & Messages
    ch_general = Channel(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        name="general",
        topic="Core platform engineering announcements and daily sync",
        created_by_id=alex.id,
    )
    ch_backend = Channel(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        name="backend-api",
        topic="FastAPI endpoints, Alembic migrations, and query tuning",
        created_by_id=liam.id,
    )
    ch_incidents = Channel(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        name="deployments",
        topic="Release checklists and CI/CD alerts",
        created_by_id=alex.id,
    )
    ch_ui = Channel(
        workspace_id=maya_ws.id,
        project_id=ui_proj.id,
        name="design-critique",
        topic="Component specs, contrast audits, and layout reviews",
        created_by_id=maya.id,
    )
    db.add_all([ch_general, ch_backend, ch_incidents, ch_ui])
    db.flush()

    m1 = Message(
        workspace_id=workspace.id,
        channel_id=ch_general.id,
        sender_id=alex.id,
        content="Welcome to **DevSpace**! All project specs, Kanban sprints, and shared architecture docs are live in this workspace.",
        created_at=now - timedelta(hours=3),
    )
    db.add(m1)
    db.flush()

    m2 = Message(
        workspace_id=workspace.id,
        channel_id=ch_general.id,
        sender_id=maya.id,
        content="Just pushed the updated charcoal token palette and Kanban board interactions. Let me know how the contrast feels in light mode too!",
        reply_to_id=m1.id,
        created_at=now - timedelta(hours=2, minutes=30),
    )
    m3 = Message(
        workspace_id=workspace.id,
        channel_id=ch_general.id,
        sender_id=liam.id,
        content="Storage abstraction is wired up — local storage works out of the box and flipping `STORAGE_BACKEND=minio` routes straight to MinIO.",
        created_at=now - timedelta(hours=1, minutes=15),
    )
    m4 = Message(
        workspace_id=workspace.id,
        channel_id=ch_backend.id,
        sender_id=liam.id,
        content="Alembic migration `initial_schema` is clean on both PostgreSQL 16 and local SQLite.",
        created_at=now - timedelta(minutes=50),
    )
    m5 = Message(
        workspace_id=maya_ws.id,
        channel_id=ch_ui.id,
        sender_id=maya.id,
        content="Checklist for the Drive file preview modal: JSON syntax highlighting, Markdown reading view, and inline image zoom.",
        created_at=now - timedelta(minutes=25),
    )
    db.add_all([m2, m3, m4, m5])
    db.flush()

    db.add_all([
        MessageReaction(message_id=m1.id, user_id=maya.id, emoji="🚀"),
        MessageReaction(message_id=m1.id, user_id=liam.id, emoji="🚀"),
        MessageReaction(message_id=m2.id, user_id=alex.id, emoji="🔥"),
    ])

    # Direct Message thread between Alex and Maya
    ua, ub = sorted([alex.id, maya.id])
    dm_thread = DirectMessageThread(workspace_id=workspace.id, user_a_id=ua, user_b_id=ub)
    db.add(dm_thread)
    db.flush()
    db.add(
        Message(
            workspace_id=workspace.id,
            dm_thread_id=dm_thread.id,
            sender_id=maya.id,
            content="Hey Alex, whenever you're ready let's link the GitHub repo from Settings -> GitHub Integration.",
            created_at=now - timedelta(minutes=40),
        )
    )

    # 5. Folders & Sample Files
    storage = get_storage_backend()
    docs_folder = Folder(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        name="Architecture Docs",
        created_by_id=alex.id,
    )
    assets_folder = Folder(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        name="API Contracts",
        created_by_id=liam.id,
    )
    db.add_all([docs_folder, assets_folder])
    db.flush()

    arch_bytes = (
        b"# DevSpace Architecture Specification\n\n"
        b"## 1. Realtime WebSocket Gateway\n"
        b"- Heartbeat + JWT authentication on handshake.\n"
        b"- Room subscriptions per channel (`channel:<id>`) and DM thread (`dm:<id>`).\n\n"
        b"## 2. File Storage & Permissions\n"
        b"- Files support `workspace`, `project`, and `restricted` visibility modes.\n"
        b"- Granular per-user permissions (`view`, `edit`, `admin`).\n"
    )
    openapi_sample = (
        b'{\n'
        b'  "service": "devspace-core",\n'
        b'  "version": "1.0.0",\n'
        b'  "storage": "local | minio",\n'
        b'  "realtime": "websocket"\n'
        b'}\n'
    )

    key1 = f"seed/{core_proj.id}/architecture-spec.md"
    key2 = f"seed/{core_proj.id}/service-config.json"
    storage.save(key1, arch_bytes, "text/markdown")
    storage.save(key2, openapi_sample, "application/json")

    f1 = FileItem(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        folder_id=docs_folder.id,
        name="architecture-spec.md",
        original_name="architecture-spec.md",
        mime_type="text/markdown",
        size_bytes=len(arch_bytes),
        storage_key=key1,
        visibility="project",
        uploaded_by_id=alex.id,
    )
    f2 = FileItem(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        folder_id=assets_folder.id,
        name="service-config.json",
        original_name="service-config.json",
        mime_type="application/json",
        size_bytes=len(openapi_sample),
        storage_key=key2,
        visibility="restricted",
        uploaded_by_id=liam.id,
    )
    db.add_all([f1, f2])
    db.flush()

    db.add_all([
        FilePermission(file_id=f2.id, user_id=alex.id, access_level="admin", granted_by_id=liam.id),
        FilePermission(file_id=f2.id, user_id=maya.id, access_level="view", granted_by_id=liam.id),
        FileActivity(
            workspace_id=workspace.id,
            project_id=core_proj.id,
            file_id=f1.id,
            file_name=f1.name,
            actor_id=alex.id,
            action="uploaded",
            details="Initial architecture specification uploaded",
        ),
        FileActivity(
            workspace_id=workspace.id,
            project_id=core_proj.id,
            file_id=f2.id,
            file_name=f2.name,
            actor_id=liam.id,
            action="uploaded",
            details="Uploaded restricted service configuration",
        ),
    ])

    # 6. Kanban Labels & Tasks
    db.add_all([
        TaskLabel(project_id=core_proj.id, name="backend", color="#6366f1"),
        TaskLabel(project_id=core_proj.id, name="security", color="#ef4444"),
        TaskLabel(project_id=core_proj.id, name="realtime", color="#10b981"),
        TaskLabel(project_id=core_proj.id, name="infra", color="#f59e0b"),
        TaskLabel(project_id=ui_proj.id, name="design-system", color="#8b5cf6"),
        TaskLabel(project_id=ui_proj.id, name="accessibility", color="#06b6d4"),
    ])

    t1 = Task(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        title="Configure MinIO bucket lifecycle policies for production",
        description="Add presigned URL support and automated retention rules for archived project attachments.",
        status="backlog",
        priority="low",
        position=0,
        assignee_id=liam.id,
        reporter_id=alex.id,
        due_date=now + timedelta(days=10),
        labels=["infra"],
    )
    t2 = Task(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        title="Implement GitHub webhook signature verification",
        description="Validate X-Hub-Signature-256 headers and stream push/PR events into the project activity feed.",
        status="todo",
        priority="high",
        position=0,
        assignee_id=alex.id,
        reporter_id=alex.id,
        due_date=now + timedelta(days=3),
        labels=["backend", "security"],
    )
    t3 = Task(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        title="Optimize WebSocket presence heartbeat & reconnect backoff",
        description="Add exponential jittered reconnect on client and clean stale room subscriptions on disconnect.",
        status="in_progress",
        priority="urgent",
        position=0,
        assignee_id=maya.id,
        reporter_id=alex.id,
        due_date=now + timedelta(days=1),
        labels=["realtime"],
    )
    t4 = Task(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        title="Audit file permission matrix for restricted Drive assets",
        description="Verify non-permitted workspace members receive HTTP 403 on metadata, preview, and download endpoints.",
        status="review",
        priority="high",
        position=0,
        assignee_id=liam.id,
        reporter_id=maya.id,
        due_date=now + timedelta(days=2),
        labels=["security", "backend"],
    )
    t5 = Task(
        workspace_id=workspace.id,
        project_id=core_proj.id,
        title="Ship JWT access & refresh token rotation",
        description="Rotate refresh token JTIs on refresh and revoke tokens cleanly on logout.",
        status="done",
        priority="high",
        position=0,
        assignee_id=alex.id,
        reporter_id=alex.id,
        labels=["security"],
    )
    t6 = Task(
        workspace_id=maya_ws.id,
        project_id=ui_proj.id,
        title="Build keyboard-accessible Kanban card move menu",
        description="Allow moving cards across columns via both drag-and-drop and keyboard column selector.",
        status="in_progress",
        priority="medium",
        position=0,
        assignee_id=maya.id,
        reporter_id=maya.id,
        labels=["design-system", "accessibility"],
    )
    db.add_all([t1, t2, t3, t4, t5, t6])
    db.flush()

    db.add_all([
        TaskComment(
            task_id=t3.id,
            author_id=alex.id,
            content="Make sure reconnect also re-subscribes to the currently active channel room.",
        ),
        TaskComment(
            task_id=t4.id,
            author_id=maya.id,
            content="Added integration test cases for restricted visibility.",
        ),
    ])

    # 7. Activity Log & Notifications
    db.add_all([
        ActivityLog(
            workspace_id=workspace.id,
            project_id=core_proj.id,
            actor_id=alex.id,
            action_type="project.created",
            summary="Alex Rivera created project DevSpace Core Platform",
            entity_type="project",
            entity_id=core_proj.id,
            created_at=now - timedelta(hours=5),
        ),
        ActivityLog(
            workspace_id=workspace.id,
            project_id=core_proj.id,
            actor_id=liam.id,
            action_type="file.uploaded",
            summary="Liam Okafor uploaded service-config.json to API Contracts",
            entity_type="file",
            entity_id=f2.id,
            created_at=now - timedelta(hours=2),
        ),
        ActivityLog(
            workspace_id=workspace.id,
            project_id=core_proj.id,
            actor_id=maya.id,
            action_type="task.moved",
            summary="Maya Chen moved 'Audit file permission matrix' to Review",
            entity_type="task",
            entity_id=t4.id,
            created_at=now - timedelta(minutes=35),
        ),
        Notification(
            user_id=alex.id,
            workspace_id=workspace.id,
            project_id=core_proj.id,
            actor_id=maya.id,
            type="message",
            title="New reply in #general",
            body="Maya Chen replied to your welcome message in #general.",
            link=f"/app/projects/{core_proj.id}/chat",
            is_read=False,
        ),
        Notification(
            user_id=alex.id,
            workspace_id=workspace.id,
            project_id=core_proj.id,
            actor_id=liam.id,
            type="task_assigned",
            title="Task ready for review",
            body="Liam Okafor requested review on 'Audit file permission matrix for restricted Drive assets'.",
            link=f"/app/projects/{core_proj.id}/tasks",
            is_read=False,
        ),
    ])

    db.commit()
    logger.info("Seeded demo workspace 'Acme Engineering' successfully.")

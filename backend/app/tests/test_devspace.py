import os
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Configure isolated test environment before importing app
_tmp_dir = tempfile.mkdtemp(prefix="devspace_test_")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_tmp_dir) / 'test.db'}"
os.environ["LOCAL_STORAGE_PATH"] = str(Path(_tmp_dir) / "storage")
os.environ["DEBUG"] = "true"
os.environ["MAX_UPLOAD_SIZE_MB"] = "1"

from app.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _register_and_headers(client: TestClient, email: str, username: str, name: str):
    resp = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "username": username,
            "full_name": name,
            "password": "Password123!",
        },
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data


def test_seed_and_auth_flows(client: TestClient):
    # Health
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    # Demo seeded user login
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"email": "alex@devspace.dev", "password": "DevSpace123!"},
    )
    assert login_resp.status_code == 200
    tokens = login_resp.json()
    assert "access_token" in tokens
    assert "refresh_token" in tokens

    # Refresh token rotation
    ref_resp = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert ref_resp.status_code == 200
    new_tokens = ref_resp.json()

    # Old refresh token must be revoked
    old_ref = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": tokens["refresh_token"]},
    )
    assert old_ref.status_code == 401

    # Logout revokes new refresh token
    out = client.post("/api/v1/auth/logout", json={"refresh_token": new_tokens["refresh_token"]})
    assert out.status_code == 200
    after_logout = client.post("/api/v1/auth/refresh", json={"refresh_token": new_tokens["refresh_token"]})
    assert after_logout.status_code == 401


def test_registration_password_reset_and_workspace_invitations(client: TestClient):
    owner_headers, owner_data = _register_and_headers(
        client, "owner@example.com", "ownerdev", "Owner Dev"
    )
    member_headers, member_data = _register_and_headers(
        client, "invitee@example.com", "inviteedev", "Invitee Dev"
    )

    # Password reset flow
    req_reset = client.post(
        "/api/v1/auth/password-reset/request",
        json={"email": "invitee@example.com"},
    )
    assert req_reset.status_code == 200
    reset_token = req_reset.json()["dev_reset_token"]
    conf_reset = client.post(
        "/api/v1/auth/password-reset/confirm",
        json={"token": reset_token, "new_password": "NewPassword123!"},
    )
    assert conf_reset.status_code == 200
    login_new = client.post(
        "/api/v1/auth/login",
        json={"email": "invitee@example.com", "password": "NewPassword123!"},
    )
    assert login_new.status_code == 200

    # Create workspace
    ws_resp = client.post(
        "/api/v1/workspaces",
        headers=owner_headers,
        json={"name": "Alpha Team", "description": "Testing workspace"},
    )
    assert ws_resp.status_code == 201
    ws = ws_resp.json()
    ws_id = ws["id"]

    # Non-member cannot access workspace
    forbidden = client.get(f"/api/v1/workspaces/{ws_id}", headers=member_headers)
    assert forbidden.status_code == 403

    # Invite member
    inv_resp = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        headers=owner_headers,
        json={"email": "invitee@example.com", "role": "member"},
    )
    assert inv_resp.status_code == 201
    inv_token = inv_resp.json()["token"]

    # Accept invitation
    acc_resp = client.post(
        f"/api/v1/workspaces/invitations/{inv_token}/accept",
        headers=member_headers,
    )
    assert acc_resp.status_code == 200

    # Member now has access
    allowed = client.get(f"/api/v1/workspaces/{ws_id}", headers=member_headers)
    assert allowed.status_code == 200

    # Create project
    proj_resp = client.post(
        f"/api/v1/workspaces/{ws_id}/projects",
        headers=owner_headers,
        json={"name": "Backend Service", "key": "API", "description": "Core API"},
    )
    assert proj_resp.status_code == 201
    proj_id = proj_resp.json()["id"]

    # Channels & Messaging
    channels = client.get(f"/api/v1/projects/{proj_id}/channels", headers=owner_headers).json()
    assert len(channels) >= 1
    ch_id = channels[0]["id"]

    msg_resp = client.post(
        f"/api/v1/channels/{ch_id}/messages",
        headers=owner_headers,
        json={"content": "Hello team from test!"},
    )
    assert msg_resp.status_code == 201
    msg_id = msg_resp.json()["id"]

    react_resp = client.post(
        f"/api/v1/messages/{msg_id}/reactions",
        headers=member_headers,
        json={"emoji": "👍"},
    )
    assert react_resp.status_code == 200
    assert react_resp.json()["reactions"][0]["count"] == 1

    # File upload validation & permissions
    bad_file = client.post(
        f"/api/v1/projects/{proj_id}/files/upload",
        headers=owner_headers,
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
    )
    assert bad_file.status_code == 400

    good_file = client.post(
        f"/api/v1/projects/{proj_id}/files/upload",
        headers=owner_headers,
        data={"visibility": "restricted"},
        files={"file": ("secret-notes.md", b"# Secret Design\nDetails", "text/markdown")},
    )
    assert good_file.status_code == 201
    file_id = good_file.json()["id"]

    # Member should be blocked from restricted file until granted permission
    denied_dl = client.get(f"/api/v1/files/{file_id}/download", headers=member_headers)
    assert denied_dl.status_code == 403

    # Grant view permission
    grant = client.post(
        f"/api/v1/files/{file_id}/permissions",
        headers=owner_headers,
        json={"user_id": member_data["user"]["id"], "access_level": "view"},
    )
    assert grant.status_code == 200

    allowed_dl = client.get(f"/api/v1/files/{file_id}/download", headers=member_headers)
    assert allowed_dl.status_code == 200
    assert b"Secret Design" in allowed_dl.content

    # Kanban Tasks
    task_resp = client.post(
        f"/api/v1/projects/{proj_id}/tasks",
        headers=owner_headers,
        json={
            "title": "Verify Kanban persistence",
            "status": "todo",
            "priority": "high",
            "assignee_id": member_data["user"]["id"],
            "labels": ["feature"],
        },
    )
    assert task_resp.status_code == 201
    task_id = task_resp.json()["id"]

    move_resp = client.patch(
        f"/api/v1/tasks/{task_id}",
        headers=member_headers,
        json={"status": "in_progress"},
    )
    assert move_resp.status_code == 200
    assert move_resp.json()["status"] == "in_progress"

    comment_resp = client.post(
        f"/api/v1/tasks/{task_id}/comments",
        headers=member_headers,
        json={"content": "Working on this now."},
    )
    assert comment_resp.status_code == 201

    # Notifications for assignee
    notifs = client.get("/api/v1/notifications", headers=member_headers).json()
    assert any("assigned" in n["title"].lower() or "Verify Kanban" in n["body"] for n in notifs)

    # Global search
    search_resp = client.get(
        "/api/v1/search",
        headers=owner_headers,
        params={"q": "Kanban", "workspace_id": ws_id},
    )
    assert search_resp.status_code == 200
    assert len(search_resp.json()["tasks"]) == 1

    # AI readiness honest standby
    ai_resp = client.get("/api/v1/ai/status", headers=owner_headers)
    assert ai_resp.status_code == 200
    assert ai_resp.json()["enabled"] is False

    # WebSocket connection test
    with client.websocket_connect(f"/ws?token={owner_data['access_token']}") as ws_conn:
        first_msg = ws_conn.receive_json()
        assert first_msg["type"] in ("connected", "presence:update")
        ws_conn.send_json({"type": "room:join", "room": f"channel:{ch_id}"})
        ws_conn.send_json({"type": "ping"})
        seen_types = {first_msg["type"]}
        for _ in range(5):
            pkt = ws_conn.receive_json()
            seen_types.add(pkt["type"])
            if pkt["type"] == "pong":
                break
        assert "pong" in seen_types


def test_production_readiness_configs(client: TestClient):
    from app.core.config import Settings
    from app.core.security import decrypt_secret, encrypt_secret

    # Health check probes DB connectivity
    h1 = client.get("/health")
    assert h1.status_code == 200
    assert h1.json()["database"] == "connected"

    h2 = client.get("/api/v1/health")
    assert h2.status_code == 200
    assert h2.json()["status"] == "ok"

    # DATABASE_URL normalization for Supabase / Render postgres:// and postgresql:// URLs
    s1 = Settings(DATABASE_URL="postgres://user:pass@db.supabase.co:5432/postgres")
    assert s1.DATABASE_URL == "postgresql+psycopg://user:pass@db.supabase.co:5432/postgres"
    s2 = Settings(DATABASE_URL="postgresql://user:pass@pooler.supabase.com:6543/postgres")
    assert s2.DATABASE_URL == "postgresql+psycopg://user:pass@pooler.supabase.com:6543/postgres"

    # CORS origins + FRONTEND_URL merging
    s3 = Settings(
        FRONTEND_URL="https://devspace-app.vercel.app/",
        BACKEND_CORS_ORIGINS="https://custom.devspace.io, https://devspace-app.vercel.app",
    )
    assert s3.cors_origins == ["https://custom.devspace.io", "https://devspace-app.vercel.app"]
    assert s3.effective_github_redirect_uri == "https://devspace-app.vercel.app/github/callback"

    # Non-Fernet 32-char encryption secret still encrypts/decrypts safely
    os.environ["GITHUB_TOKEN_ENCRYPTION_KEY"] = "arbitrary-render-generated-secret-value-12345"
    from app.core.config import get_settings
    get_settings.cache_clear()
    try:
        token_enc = encrypt_secret("gho_test_token")
        assert decrypt_secret(token_enc) == "gho_test_token"
    finally:
        os.environ.pop("GITHUB_TOKEN_ENCRYPTION_KEY", None)
        get_settings.cache_clear()


def test_chat_pagination_and_realtime_ws_broadcast(client: TestClient):
    headers, auth_data = _register_and_headers(
        client, "chatperf@example.com", "chatperf", "Chat Perf"
    )
    ws_id = client.get("/api/v1/workspaces", headers=headers).json()[0]["id"]
    proj_id = client.post(
        f"/api/v1/workspaces/{ws_id}/projects",
        headers=headers,
        json={"name": "Chat Perf Project", "key": "PERF"},
    ).json()["id"]
    ch_id = client.get(f"/api/v1/projects/{proj_id}/channels", headers=headers).json()[0]["id"]

    # Create 5 messages
    created_ids = []
    for i in range(5):
        r = client.post(
            f"/api/v1/channels/{ch_id}/messages",
            headers=headers,
            json={"content": f"Message {i}"},
        )
        assert r.status_code == 201
        assert "X-Process-Time-Ms" in r.headers
        created_ids.append(r.json()["id"])

    # Page 1: limit=3 returns latest 3 messages and X-Has-More=true
    p1 = client.get(f"/api/v1/channels/{ch_id}/messages?limit=3", headers=headers)
    assert p1.status_code == 200
    assert p1.headers.get("X-Has-More") == "true"
    p1_msgs = p1.json()
    assert [m["content"] for m in p1_msgs] == ["Message 2", "Message 3", "Message 4"]

    # Page 2: before_id returns remaining 2 older messages and X-Has-More=false
    p2 = client.get(
        f"/api/v1/channels/{ch_id}/messages?limit=3&before_id={p1_msgs[0]['id']}",
        headers=headers,
    )
    assert p2.status_code == 200
    assert p2.headers.get("X-Has-More") == "false"
    assert [m["content"] for m in p2.json()] == ["Message 0", "Message 1"]

    # Verify HTTP POST broadcasts real-time message:new over WebSocket
    with client.websocket_connect(f"/ws?token={auth_data['access_token']}") as ws_conn:
        ws_conn.send_json({"type": "room:join", "room": f"channel:{ch_id}"})
        ws_conn.send_json({"type": "ping"})
        for _ in range(5):
            if ws_conn.receive_json()["type"] == "pong":
                break
        post_resp = client.post(
            f"/api/v1/channels/{ch_id}/messages",
            headers=headers,
            json={"content": "Realtime broadcast check"},
        )
        assert post_resp.status_code == 201
        received = None
        for _ in range(5):
            pkt = ws_conn.receive_json()
            if pkt.get("type") == "message:new":
                received = pkt
                break
        assert received is not None
        assert received["message"]["content"] == "Realtime broadcast check"


def test_rbac_roles_labels_presence_invites_and_realtime_sync(client: TestClient):
    owner_h, owner_data = _register_and_headers(
        client, "rbac.owner@devspace.dev", "rbacowner", "RBAC Owner"
    )
    dev_h, dev_data = _register_and_headers(
        client, "rbac.dev@devspace.dev", "rbacdev", "RBAC Dev"
    )
    outsider_h, outsider_data = _register_and_headers(
        client, "rbac.outsider@devspace.dev", "rbacoutsider", "RBAC Outsider"
    )

    # 1. Create workspace and project
    ws = client.post(
        "/api/v1/workspaces",
        headers=owner_h,
        json={"name": "RBAC Workspace", "description": "Testing RBAC & Realtime"},
    ).json()
    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Governance App", "key": "GOV", "description": "RBAC"},
    ).json()
    proj_id = proj["id"]
    assert proj["current_user_role_name"] == "Owner"
    assert "manage_roles" in proj["current_user_permissions"]

    # 2. Roles hierarchy + custom role create / duplicate / edit / delete + owner lockout checks
    roles = client.get(f"/api/v1/projects/{proj_id}/roles", headers=owner_h).json()
    role_names = {r["name"]: r for r in roles}
    for expected in ("Owner", "Admin", "Developer", "Designer", "Tester", "Member", "Viewer"):
        assert expected in role_names

    # Owner role is protected
    owner_role = role_names["Owner"]
    assert (
        client.patch(
            f"/api/v1/projects/{proj_id}/roles/{owner_role['id']}",
            headers=owner_h,
            json={"name": "Hacked"},
        ).status_code
        == 403
    )

    # Create & duplicate custom role
    qa_role = client.post(
        f"/api/v1/projects/{proj_id}/roles",
        headers=owner_h,
        json={
            "name": "QA Lead",
            "color": "#f59e0b",
            "copy_from_role_id": role_names["Viewer"]["id"],
            "permissions": {"create_tasks": True, "comment_on_tasks": True},
        },
    )
    assert qa_role.status_code == 201, qa_role.text
    qa_role_data = qa_role.json()
    assert qa_role_data["permissions"]["create_tasks"] is True
    assert qa_role_data["permissions"]["delete_tasks"] is False

    # 3. Invite member by username/email autocomplete (no email exposed!) & accept flow
    search_res = client.get(
        f"/api/v1/projects/{proj_id}/invitations/search-users?q=rbacdev",
        headers=owner_h,
    )
    assert search_res.status_code == 200
    found = search_res.json()
    assert any(u["username"] == "rbacdev" for u in found)
    assert all("email" not in u for u in found)

    inv_resp = client.post(
        f"/api/v1/projects/{proj_id}/invitations",
        headers=owner_h,
        json={"identifier": "@rbacdev", "role_id": role_names["Viewer"]["id"]},
    )
    assert inv_resp.status_code == 201, inv_resp.text
    inv_token = inv_resp.json()["token"]

    # Duplicate pending invite is rejected
    dup_inv = client.post(
        f"/api/v1/projects/{proj_id}/invitations",
        headers=owner_h,
        json={"identifier": "rbacdev", "role_id": role_names["Viewer"]["id"]},
    )
    assert dup_inv.status_code == 409

    # Dev sees pending invite & accepts it
    pending = client.get("/api/v1/project-invitations/pending", headers=dev_h).json()
    assert any(p["token"] == inv_token for p in pending)
    accepted = client.post(
        f"/api/v1/project-invitations/{inv_token}/accept", headers=dev_h
    )
    assert accepted.status_code == 200
    assert accepted.json()["role_name"] == "Viewer"

    # Inviting existing member is rejected
    again = client.post(
        f"/api/v1/projects/{proj_id}/invitations",
        headers=owner_h,
        json={"identifier": "rbacdev", "role_id": role_names["Member"]["id"]},
    )
    assert again.status_code == 409

    # 4. Strict backend enforcement for Viewer role
    assert (
        client.post(
            f"/api/v1/projects/{proj_id}/tasks",
            headers=dev_h,
            json={"title": "Viewer forbidden task"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/projects/{proj_id}/labels",
            headers=dev_h,
            json={"name": "Nope"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/projects/{proj_id}/files/upload",
            headers=dev_h,
            files={"file": ("note.txt", b"hello", "text/plain")},
            data={"visibility": "project"},
        ).status_code
        == 403
    )
    channels = client.get(f"/api/v1/projects/{proj_id}/channels", headers=dev_h).json()
    assert (
        client.post(
            f"/api/v1/channels/{channels[0]['id']}/messages",
            headers=dev_h,
            json={"content": "Viewer cannot post"},
        ).status_code
        == 403
    )
    # Outsider cannot join project WS room or read project
    assert client.get(f"/api/v1/projects/{proj_id}", headers=outsider_h).status_code == 403

    # Upgrade dev to custom QA Lead role (can create tasks, cannot delete tasks)
    up_role = client.patch(
        f"/api/v1/projects/{proj_id}/members/{dev_data['user']['id']}/role",
        headers=owner_h,
        json={"role_id": qa_role_data["id"]},
    )
    assert up_role.status_code == 200
    assert up_role.json()["role_name"] == "QA Lead"

    # 5. Custom labels CRUD & cascade + filtering
    custom_lb = client.post(
        f"/api/v1/projects/{proj_id}/labels",
        headers=owner_h,
        json={"name": "Backend API", "color": "#10b981"},
    ).json()
    t1 = client.post(
        f"/api/v1/projects/{proj_id}/tasks",
        headers=dev_h,
        json={"title": "Verify auth", "description": "Full check", "labels": ["Backend API"]},
    )
    assert t1.status_code == 201, t1.text
    t1_id = t1.json()["id"]
    # QA Lead cannot delete task
    assert client.delete(f"/api/v1/tasks/{t1_id}", headers=dev_h).status_code == 403

    # Rename label -> updates task's label list & filter works
    patched_lb = client.patch(
        f"/api/v1/labels/{custom_lb['id']}",
        headers=owner_h,
        json={"name": "Core API", "color": "#7c3aed"},
    )
    assert patched_lb.status_code == 200
    filtered = client.get(
        f"/api/v1/projects/{proj_id}/tasks?label=Core%20API", headers=owner_h
    ).json()
    assert len(filtered) == 1 and "Core API" in filtered[0]["labels"]

    # Delete label -> cascades off tasks
    assert client.delete(f"/api/v1/labels/{custom_lb['id']}", headers=owner_h).status_code == 204
    t_after = client.get(f"/api/v1/projects/{proj_id}/tasks", headers=owner_h).json()
    assert t_after[0]["labels"] == []

    # Delete custom role -> member falls back to Member
    assert (
        client.delete(
            f"/api/v1/projects/{proj_id}/roles/{qa_role_data['id']}", headers=owner_h
        ).status_code
        == 204
    )
    mems_after = client.get(f"/api/v1/projects/{proj_id}/members", headers=owner_h).json()
    dev_mem = next(m for m in mems_after if m["user_id"] == dev_data["user"]["id"])
    assert dev_mem["role_name"] == "Member"

    # 6. Presence status persistence
    for st in ("away", "busy", "dnd", "offline", "online"):
        pr = client.patch("/api/v1/users/me/presence", headers=dev_h, json={"status": st})
        assert pr.status_code == 200
        assert pr.json()["presence_status"] == st

    # 7. Real-time WS project room broadcasts + mention notification exclusion
    with client.websocket_connect(f"/ws?token={dev_data['access_token']}") as dev_ws:
        dev_ws.send_json({"type": "room:join", "room": f"project:{proj_id}"})
        dev_ws.send_json({"type": "ping"})
        for _ in range(5):
            if dev_ws.receive_json()["type"] == "pong":
                break

        # Owner uploads file -> Dev receives file:created and notification:new
        up_f = client.post(
            f"/api/v1/projects/{proj_id}/files/upload",
            headers=owner_h,
            files={"file": ("sync_test.md", b"# Synced\nhello", "text/markdown")},
            data={"visibility": "project"},
        )
        assert up_f.status_code == 201
        seen_types = set()
        for _ in range(8):
            pkt = dev_ws.receive_json()
            seen_types.add(pkt.get("type"))
            if "file:created" in seen_types and "notification:new" in seen_types:
                break
        assert "file:created" in seen_types
        assert "notification:new" in seen_types

    # Verify Owner (actor) did NOT receive their own file upload notification, while @rbacdev mention reaches Dev
    client.post(
        f"/api/v1/tasks/{t1_id}/comments",
        headers=owner_h,
        json={"content": "Please check this @rbacdev"},
    )
    owner_notifs = client.get("/api/v1/notifications", headers=owner_h).json()
    assert not any(n["actor_id"] == owner_data["user"]["id"] for n in owner_notifs)
    dev_notifs = client.get("/api/v1/notifications", headers=dev_h).json()
    assert any(n["type"] == "mention" for n in dev_notifs)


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

    # Non-owner cannot access workspace
    forbidden = client.get(f"/api/v1/workspaces/{ws_id}", headers=member_headers)
    assert forbidden.status_code == 403

    # Workspace-wide invitations are disabled (410 Gone)
    inv_resp = client.post(
        f"/api/v1/workspaces/{ws_id}/invitations",
        headers=owner_headers,
        json={"email": "invitee@example.com", "role": "member"},
    )
    assert inv_resp.status_code == 410

    # Create project
    proj_resp = client.post(
        f"/api/v1/workspaces/{ws_id}/projects",
        headers=owner_headers,
        json={"name": "Backend Service", "key": "API", "description": "Core API"},
    )
    assert proj_resp.status_code == 201
    proj_id = proj_resp.json()["id"]

    # Project-level invitation grants access ONLY to that project, never the workspace
    proj_roles = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj_id}/roles", headers=owner_headers).json()}
    p_inv_resp = client.post(
        f"/api/v1/projects/{proj_id}/invitations",
        headers=owner_headers,
        json={"email": "invitee@example.com", "role_id": proj_roles["Editor"]["id"]},
    )
    assert p_inv_resp.status_code == 201, p_inv_resp.text
    p_inv_token = p_inv_resp.json()["token"]

    acc_resp = client.post(
        f"/api/v1/project-invitations/{p_inv_token}/accept",
        headers=member_headers,
    )
    assert acc_resp.status_code == 200

    # Member can access the invited project, while owner's workspace remains isolated (403)
    assert client.get(f"/api/v1/projects/{proj_id}", headers=member_headers).status_code == 200
    assert client.get(f"/api/v1/workspaces/{ws_id}", headers=member_headers).status_code == 403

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


def test_phase1_chat_image_uploads_and_permissions(client: TestClient):
    owner_h, owner_data = _register_and_headers(
        client, "img.owner@devspace.dev", "imgowner", "Image Owner"
    )
    peer_h, peer_data = _register_and_headers(
        client, "img.peer@devspace.dev", "imgpeer", "Image Peer"
    )
    outsider_h, outsider_data = _register_and_headers(
        client, "img.outsider@devspace.dev", "imgoutsider", "Image Outsider"
    )

    ws = client.post(
        "/api/v1/workspaces",
        headers=owner_h,
        json={"name": "Image Workspace", "description": "Image test"},
    ).json()
    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Media Project", "key": "MED", "description": "Media"},
    ).json()
    proj_id = proj["id"]
    # Workspace invitations are disabled; only invite imgpeer directly to this project
    roles = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj_id}/roles", headers=owner_h).json()}
    p_inv_resp = client.post(
        f"/api/v1/projects/{proj_id}/invitations",
        headers=owner_h,
        json={"identifier": "imgpeer", "role_id": roles["Developer"]["id"]},
    )
    assert p_inv_resp.status_code == 201, p_inv_resp.text
    p_inv = p_inv_resp.json()
    assert client.post(f"/api/v1/project-invitations/{p_inv['token']}/accept", headers=peer_h).status_code == 200

    channels = client.get(f"/api/v1/projects/{proj_id}/channels", headers=owner_h).json()
    ch_id = channels[0]["id"]

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    webp_bytes = b"RIFF\x18\x00\x00\x00WEBP\x56\x50\x38\x20\x0c\x00\x00\x00\x30\x01\x00\x9d\x01\x2a\x01\x00\x01\x00"

    # Reject spoofed image & empty file
    bad = client.post(
        f"/api/v1/channels/{ch_id}/messages/upload",
        headers=owner_h,
        data={"content": "Bad"},
        files=[("files", ("fake.png", b"not-a-png", "image/png"))],
    )
    assert bad.status_code == 400

    empty = client.post(
        f"/api/v1/channels/{ch_id}/messages/upload",
        headers=owner_h,
        data={"content": "Empty"},
        files=[("files", ("empty.png", b"", "image/png"))],
    )
    assert empty.status_code == 400

    # Upload PNG + WebP to project channel
    up = client.post(
        f"/api/v1/channels/{ch_id}/messages/upload",
        headers=owner_h,
        data={"content": "Check these mockups"},
        files=[
            ("files", ("mockup.png", png_bytes, "image/png")),
            ("files", ("hero.webp", webp_bytes, "image/webp")),
        ],
    )
    assert up.status_code == 201, up.text
    msg = up.json()
    assert len(msg["attachments"]) == 2
    att_id = msg["attachments"][0]["id"]

    # Peer sees attachments on refresh & downloads inline image; outsider gets 403
    ch_msgs = client.get(f"/api/v1/channels/{ch_id}/messages", headers=peer_h).json()
    assert any(m["id"] == msg["id"] and len(m["attachments"]) == 2 for m in ch_msgs)
    dl_peer = client.get(f"/api/v1/attachments/{att_id}/download?inline=true", headers=peer_h)
    assert dl_peer.status_code == 200
    assert dl_peer.content == png_bytes
    assert dl_peer.headers["content-type"].startswith("image/png")

    dl_outsider = client.get(f"/api/v1/attachments/{att_id}/download?inline=true", headers=outsider_h)
    assert dl_outsider.status_code == 403

    # Direct Message image upload (owner -> peer)
    dm = client.post(
        "/api/v1/dms",
        headers=owner_h,
        json={"workspace_id": ws["id"], "recipient_id": peer_data["user"]["id"]},
    ).json()
    dm_up = client.post(
        f"/api/v1/dms/{dm['id']}/messages/upload",
        headers=owner_h,
        data={"content": "Private screenshot"},
        files=[("files", ("dm-shot.png", png_bytes, "image/png"))],
    )
    assert dm_up.status_code == 201, dm_up.text
    dm_att_id = dm_up.json()["attachments"][0]["id"]

    # Peer sees DM image & downloads it; 3rd workspace member gets 403
    dm_msgs = client.get(f"/api/v1/dms/{dm['id']}/messages", headers=peer_h).json()
    assert any(len(m["attachments"]) == 1 and m["attachments"][0]["id"] == dm_att_id for m in dm_msgs)
    assert client.get(f"/api/v1/attachments/{dm_att_id}/download?inline=true", headers=peer_h).content == png_bytes
    assert client.get(f"/api/v1/attachments/{dm_att_id}/download?inline=true", headers=outsider_h).status_code == 403


def test_phase2_username_invitations(client: TestClient):
    owner_h, owner = _register_and_headers(client, "p2_owner@devspace.io", "p2owner", "Phase Two Owner")
    alice_h, alice = _register_and_headers(client, "p2_alice@devspace.io", "p2alice", "Alice Invited")
    bob_h, bob = _register_and_headers(client, "p2_bob@devspace.io", "p2bob", "Bob Outsider")

    ws = client.get("/api/v1/workspaces", headers=owner_h).json()[0]
    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Phase2 Project", "key": "P2P"},
    ).json()

    # 1) Search with leading @ finds @p2alice without exposing private email or self
    sr = client.get(
        f"/api/v1/projects/{proj['id']}/invitations/search-users?q=%40p2ali",
        headers=owner_h,
    )
    assert sr.status_code == 200, sr.text
    hits = sr.json()
    assert len(hits) == 1
    assert hits[0]["username"] == "p2alice"
    assert "email" not in hits[0]

    # 2) Unauthorized user cannot search or invite
    assert (
        client.get(
            f"/api/v1/projects/{proj['id']}/invitations/search-users?q=p2bob",
            headers=bob_h,
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/v1/projects/{proj['id']}/invitations",
            headers=bob_h,
            json={"identifier": "@p2alice"},
        ).status_code
        == 403
    )

    # 3) Non-existent username -> 404
    bad_user = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=owner_h,
        json={"identifier": "@no_such_handle_999"},
    )
    assert bad_user.status_code == 404

    # 4) Send project invite by @username
    roles = {
        r["name"]: r
        for r in client.get(f"/api/v1/projects/{proj['id']}/roles", headers=owner_h).json()
    }
    inv_resp = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=owner_h,
        json={"identifier": "@p2alice", "role_id": roles["Member"]["id"]},
    )
    assert inv_resp.status_code == 201, inv_resp.text
    inv = inv_resp.json()
    assert inv["invited_user_id"] == alice["user"]["id"]

    # 5) Duplicate pending project invite blocked (409)
    dup_resp = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=owner_h,
        json={"identifier": "p2alice", "role_id": roles["Member"]["id"]},
    )
    assert dup_resp.status_code == 409

    # 6) Recipient sees pending invite + notification, accepts, and becomes a project member
    pending_list = client.get("/api/v1/project-invitations/pending", headers=alice_h).json()
    assert any(i["token"] == inv["token"] for i in pending_list)
    notifs = client.get("/api/v1/notifications", headers=alice_h).json()
    assert any(n["type"] == "invitation" and inv["token"] in (n["link"] or "") for n in notifs)

    acc_resp = client.post(f"/api/v1/project-invitations/{inv['token']}/accept", headers=alice_h)
    assert acc_resp.status_code == 200, acc_resp.text
    members = client.get(f"/api/v1/projects/{proj['id']}/members", headers=alice_h).json()
    assert any(m["user_id"] == alice["user"]["id"] for m in members)

    # 7) Cannot invite someone who is already a member (409)
    re_inv = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=owner_h,
        json={"identifier": "@p2alice"},
    )
    assert re_inv.status_code == 409

    # 8) Workspace invitations are disabled (410); project invite by @username for Bob grants project access only
    assert (
        client.post(
            f"/api/v1/workspaces/{ws['id']}/invitations",
            headers=owner_h,
            json={"identifier": "@p2bob", "role": "member"},
        ).status_code
        == 410
    )
    bob_inv_resp = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=owner_h,
        json={"identifier": "@p2bob", "role_id": roles["Editor"]["id"]},
    )
    assert bob_inv_resp.status_code == 201, bob_inv_resp.text
    bob_inv = bob_inv_resp.json()
    assert bob_inv["invited_email"] == "p2_bob@devspace.io"
    assert (
        client.post(f"/api/v1/project-invitations/{bob_inv['token']}/accept", headers=bob_h).status_code
        == 200
    )
    assert client.get(f"/api/v1/workspaces/{ws['id']}", headers=bob_h).status_code == 403
    assert client.get(f"/api/v1/projects/{proj['id']}", headers=bob_h).status_code == 200


def test_phase3_global_search_and_cross_workspace_dms(client: TestClient):
    u1_h, u1 = _register_and_headers(client, "p3.alpha@outpost.dev", "p3alpha", "Alpha User")
    u2_h, u2 = _register_and_headers(client, "p3.beta@outpost.dev", "p3beta", "Beta Stranger")

    # 1) Partial username/name search returns public profile WITHOUT exposing email or self
    sr = client.get("/api/v1/users/search?q=p3be", headers=u1_h)
    assert sr.status_code == 200, sr.text
    hits = sr.json()
    assert len(hits) == 1
    assert hits[0]["id"] == u2["user"]["id"]
    assert hits[0]["username"] == "p3beta"
    assert "email" not in hits[0]

    # 2) Partial email substring must NOT allow enumeration; exact email lookup works safely without leaking email
    partial_email = client.get("/api/v1/users/search?q=%40outpost.dev", headers=u1_h)
    assert partial_email.status_code == 200
    assert partial_email.json() == []

    exact_email = client.get("/api/v1/users/search?q=p3.beta%40outpost.dev", headers=u1_h)
    assert exact_email.status_code == 200
    assert len(exact_email.json()) == 1
    assert exact_email.json()[0]["username"] == "p3beta"
    assert "email" not in exact_email.json()[0]

    # 3) Users in completely separate workspaces with zero shared projects can DM each other
    u1_ws = client.post(
        "/api/v1/workspaces",
        headers=u1_h,
        json={"name": "Alpha Private WS"},
    ).json()
    dm_resp = client.post(
        "/api/v1/dms",
        headers=u1_h,
        json={"workspace_id": u1_ws["id"], "recipient_id": u2["user"]["id"]},
    )
    assert dm_resp.status_code == 201, dm_resp.text
    dm_thread = dm_resp.json()
    assert dm_thread["workspace_id"] is None
    assert dm_thread["other_user"]["username"] == "p3beta"

    # Opening DM again returns the same canonical thread (no duplicates)
    dm_again = client.post(
        "/api/v1/dms",
        headers=u2_h,
        json={"recipient_id": u1["user"]["id"]},
    )
    assert dm_again.status_code == 201
    assert dm_again.json()["id"] == dm_thread["id"]

    # 4) Send text + image in cross-workspace DM; recipient sees unread count, notification, message, and image
    m1 = client.post(
        f"/api/v1/dms/{dm_thread['id']}/messages",
        headers=u1_h,
        json={"content": "Hello across workspaces!"},
    )
    assert m1.status_code == 201, m1.text

    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    m_img = client.post(
        f"/api/v1/dms/{dm_thread['id']}/messages/upload",
        headers=u1_h,
        data={"content": "Image in global DM"},
        files=[("files", ("global.png", png_bytes, "image/png"))],
    )
    assert m_img.status_code == 201, m_img.text
    att_id = m_img.json()["attachments"][0]["id"]

    u2_dms = client.get("/api/v1/dms", headers=u2_h).json()
    assert len(u2_dms) == 1
    assert u2_dms[0]["id"] == dm_thread["id"]
    assert u2_dms[0]["unread_count"] == 2

    u2_notifs = client.get("/api/v1/notifications", headers=u2_h).json()
    assert any(n["type"] == "message" and dm_thread["id"] in (n["link"] or "") for n in u2_notifs)

    msgs = client.get(f"/api/v1/dms/{dm_thread['id']}/messages", headers=u2_h).json()
    assert len(msgs) == 2
    assert client.get(f"/api/v1/attachments/{att_id}/download?inline=true", headers=u2_h).content == png_bytes

    # Reaction on global DM works without shared workspace membership
    react = client.post(
        f"/api/v1/messages/{msgs[0]['id']}/reactions",
        headers=u2_h,
        json={"emoji": "👍"},
    )
    assert react.status_code == 200


def test_phase4_mentions_and_task_assignment(client: TestClient):
    owner_h, owner = _register_and_headers(client, "p4.owner@outpost.dev", "p4owner", "P4 Owner")
    dev_h, dev = _register_and_headers(client, "p4.dev@outpost.dev", "p4dev", "Rahul Dev")
    tester_h, tester = _register_and_headers(client, "p4.qa@outpost.dev", "p4tester", "Priya QA")
    outsider_h, outsider = _register_and_headers(client, "p4.ext@outpost.dev", "p4ext", "External User")

    ws = client.post("/api/v1/workspaces", headers=owner_h, json={"name": "P4 Workspace"}).json()
    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Phase4 Project", "key": "P4P"},
    ).json()
    proj_id = proj["id"]
    p4_roles = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj_id}/roles", headers=owner_h).json()}
    for email, hdr in (("p4.dev@outpost.dev", dev_h), ("p4.qa@outpost.dev", tester_h)):
        inv = client.post(
            f"/api/v1/projects/{proj_id}/invitations",
            headers=owner_h,
            json={"email": email, "role_id": p4_roles["Editor"]["id"]},
        ).json()
        assert client.post(
            f"/api/v1/project-invitations/{inv['token']}/accept",
            headers=hdr,
        ).status_code == 200

    # 1) Reject assigning task to non-member (outsider)
    bad_assign = client.post(
        f"/api/v1/projects/{proj_id}/tasks",
        headers=owner_h,
        json={"title": "Invalid assign", "assignee_id": outsider["user"]["id"]},
    )
    assert bad_assign.status_code == 400

    # 2) Assign Rahul AND @mention both Rahul & Priya in the same task description -> NO duplicate notification for Rahul!
    created = client.post(
        f"/api/v1/projects/{proj_id}/tasks",
        headers=owner_h,
        json={
            "title": "Fix payment webhook",
            "description": "Please review @p4dev and @p4tester (@p4ext is outsider)",
            "status": "todo",
            "priority": "high",
            "assignee_id": dev["user"]["id"],
            "mentioned_user_ids": [dev["user"]["id"], tester["user"]["id"], outsider["user"]["id"]],
        },
    )
    assert created.status_code == 201, created.text
    task = created.json()
    assert task["assignee_id"] == dev["user"]["id"]
    assert task["assignee"]["username"] == "p4dev"
    assert set(task["mentioned_user_ids"]) == {dev["user"]["id"], tester["user"]["id"]}

    # Rahul receives exactly 1 notification (task_assigned, including project name & task link), NOT duplicate mention
    dev_notifs = [
        n for n in client.get("/api/v1/notifications", headers=dev_h).json()
        if n["type"] in ("task_assigned", "mention") and task["id"] in (n["link"] or "")
    ]
    assert len(dev_notifs) == 1
    assert dev_notifs[0]["type"] == "task_assigned"
    assert "Phase4 Project" in dev_notifs[0]["body"]

    # Priya receives 1 mention notification
    qa_notifs = [
        n for n in client.get("/api/v1/notifications", headers=tester_h).json()
        if n["type"] == "mention" and task["id"] in (n["link"] or "")
    ]
    assert len(qa_notifs) == 1
    assert "Phase4 Project" in qa_notifs[0]["body"]

    # Outsider got 0 notifications; Owner did not self-notify
    assert not any(
        task["id"] in (n["link"] or "")
        for n in client.get("/api/v1/notifications", headers=outsider_h).json()
    )
    assert not any(
        task["id"] in (n["link"] or "")
        for n in client.get("/api/v1/notifications", headers=owner_h).json()
    )

    # Activity log tracks assignment & mention distinctly
    act = client.get(f"/api/v1/projects/{proj_id}/activity", headers=owner_h).json()
    act_types = {a["action_type"] for a in act}
    assert "task.assigned" in act_types
    assert "task.mentioned" in act_types

    # Reassigning clears assignment cleanly
    unassign = client.patch(
        f"/api/v1/tasks/{task['id']}",
        headers=owner_h,
        json={"assignee_id": ""},
    )
    assert unassign.status_code == 200
    assert unassign.json()["assignee_id"] is None


def test_phase5_notification_reliability(client: TestClient):
    alice_h, alice = _register_and_headers(client, "p5.alice@outpost.dev", "p5alice", "Alice P5")
    bob_h, bob = _register_and_headers(client, "p5.bob@outpost.dev", "p5bob", "Bob P5")

    dm = client.post(
        "/api/v1/dms",
        headers=alice_h,
        json={"recipient_id": bob["user"]["id"]},
    ).json()

    # Connect Bob via WebSocket BEFORE sending notification
    with client.websocket_connect(f"/ws?token={bob['access_token']}") as bob_ws:
        _ = bob_ws.receive_json()
        m = client.post(
            f"/api/v1/dms/{dm['id']}/messages",
            headers=alice_h,
            json={"content": "Ping reliability test"},
        )
        assert m.status_code == 201

        pushed = None
        for _ in range(6):
            ev = bob_ws.receive_json()
            if ev.get("type") == "notification:new":
                pushed = ev["notification"]
                break
        assert pushed is not None
        assert pushed["user_id"] == bob["user"]["id"]
        assert pushed["link"] == f"/app/dm/{dm['id']}"

    # Persistence after refresh + unread count
    unread = client.get("/api/v1/notifications/unread-count", headers=bob_h).json()
    assert unread["count"] >= 1
    listed = client.get("/api/v1/notifications", headers=bob_h).json()
    target = next(n for n in listed if n["id"] == pushed["id"])
    assert target["is_read"] is False

    # Mark single notification as read & verify persistence
    assert client.post(f"/api/v1/notifications/{target['id']}/read", headers=bob_h).status_code == 200
    after = client.get("/api/v1/notifications", headers=bob_h).json()
    assert next(n for n in after if n["id"] == target["id"])["is_read"] is True
    assert client.get("/api/v1/notifications/unread-count", headers=bob_h).json()["count"] == unread["count"] - 1

    # Read-all clears any remaining unread notifications
    client.post(f"/api/v1/dms/{dm['id']}/messages", headers=alice_h, json={"content": "Second ping"})
    assert client.post("/api/v1/notifications/read-all", headers=bob_h).status_code == 200
    assert client.get("/api/v1/notifications/unread-count", headers=bob_h).json()["count"] == 0


def test_user_profile_privacy_edit_and_media_uploads(client: TestClient):
    owner_h, owner = _register_and_headers(
        client, "prof.owner@outpost.dev", "profowner", "Prof Owner"
    )
    peer_h, peer = _register_and_headers(
        client, "prof.peer@outpost.dev", "profpeer", "Prof Peer"
    )

    # Create workspace and a private project BEFORE peer joins the workspace
    ws = client.post(
        "/api/v1/workspaces",
        headers=owner_h,
        json={"name": "Profile Security WS", "description": "Testing profile RBAC"},
    ).json()
    secret_proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Secret Vault", "key": "SEC", "description": "Confidential"},
    ).json()

    # Owner creates a shared project and invites peer ONLY to that specific project (never to secret_proj or workspace)
    shared_proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Public App", "key": "PUB", "description": "Shared project"},
    ).json()
    shared_roles = {r["name"]: r for r in client.get(f"/api/v1/projects/{shared_proj['id']}/roles", headers=owner_h).json()}
    inv = client.post(
        f"/api/v1/projects/{shared_proj['id']}/invitations",
        headers=owner_h,
        json={"email": "prof.peer@outpost.dev", "role_id": shared_roles["Editor"]["id"]},
    ).json()
    assert client.post(
        f"/api/v1/project-invitations/{inv['token']}/accept",
        headers=peer_h,
    ).status_code == 200

    # Assign tasks in both projects to owner
    client.post(
        f"/api/v1/projects/{secret_proj['id']}/tasks",
        headers=owner_h,
        json={
            "title": "Secret Audit Task",
            "status": "todo",
            "priority": "urgent",
            "assignee_id": owner["user"]["id"],
        },
    )
    client.post(
        f"/api/v1/projects/{shared_proj['id']}/tasks",
        headers=owner_h,
        json={
            "title": "Shared UI Task",
            "status": "done",
            "priority": "medium",
            "assignee_id": owner["user"]["id"],
        },
    )

    # 1. Self profile sees own email and all projects/tasks
    self_prof = client.get("/api/v1/users/profile/profowner", headers=owner_h)
    assert self_prof.status_code == 200
    self_data = self_prof.json()
    assert self_data["is_self"] is True
    assert self_data["user"]["email"] == "prof.owner@outpost.dev"
    assert any(p["key"] == "SEC" for p in self_data["projects"])
    assert any(t["title"] == "Secret Audit Task" for t in self_data["tasks"])

    # 2. Peer viewing owner profile: email hidden by default, SEC project & task NOT leaked
    peer_view = client.get("/api/v1/users/profile/profowner", headers=peer_h)
    assert peer_view.status_code == 200
    pv = peer_view.json()
    assert pv["is_self"] is False
    assert pv["user"]["email"] is None
    assert all(p["key"] != "SEC" for p in pv["projects"])
    assert any(p["key"] == "PUB" for p in pv["projects"])
    assert all(t["title"] != "Secret Audit Task" for t in pv["tasks"])
    assert any(t["title"] == "Shared UI Task" for t in pv["tasks"])

    # 3. Username uniqueness check & profile update
    avail_taken = client.get(
        "/api/v1/users/check-username?username=profpeer", headers=owner_h
    ).json()
    assert avail_taken["available"] is False

    dup_patch = client.patch(
        "/api/v1/users/me",
        headers=owner_h,
        json={"username": "profpeer"},
    )
    assert dup_patch.status_code == 400

    upd = client.patch(
        "/api/v1/users/me",
        headers=owner_h,
        json={
            "full_name": "Prof Owner Updated",
            "username": "profowner2",
            "role_title": "Principal Architect",
            "department": "Security",
            "location": "Berlin, DE",
            "bio": "Security and RBAC specialist.",
            "show_email": True,
        },
    )
    assert upd.status_code == 200
    assert upd.json()["department"] == "Security"
    assert upd.json()["location"] == "Berlin, DE"
    assert upd.json()["show_email"] is True

    # Now peer sees updated profile and email since owner opted in
    after_opt_in = client.get("/api/v1/users/profile/profowner2", headers=peer_h).json()
    assert after_opt_in["user"]["email"] == "prof.owner@outpost.dev"
    assert after_opt_in["user"]["department"] == "Security"

    # 4. Avatar & cover validation, upload, serving, and removal
    bad_upload = client.post(
        "/api/v1/users/me/avatar",
        headers=owner_h,
        files={"file": ("bad.png", b"not-a-real-png", "image/png")},
    )
    assert bad_upload.status_code == 400

    valid_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    av_up = client.post(
        "/api/v1/users/me/avatar",
        headers=owner_h,
        files={"file": ("avatar.png", valid_png, "image/png")},
    )
    assert av_up.status_code == 200
    avatar_url = av_up.json()["avatar_url"]
    assert avatar_url.startswith("/api/v1/users/media/")

    served = client.get(avatar_url)
    assert served.status_code == 200
    assert served.content == valid_png

    av_del = client.delete("/api/v1/users/me/avatar", headers=owner_h)
    assert av_del.status_code == 200
    assert av_del.json()["avatar_url"] is None

    cov_up = client.post(
        "/api/v1/users/me/cover",
        headers=owner_h,
        files={"file": ("cover.png", valid_png, "image/png")},
    )
    assert cov_up.status_code == 200
    assert cov_up.json()["cover_url"].startswith("/api/v1/users/media/")
    assert client.delete("/api/v1/users/me/cover", headers=owner_h).json()["cover_url"] is None


def test_workspace_isolation_and_project_rbac_security_matrix(client: TestClient):
    """Covers all 12 security scenarios for private workspace isolation and project-level RBAC."""
    a_h, a = _register_and_headers(client, "sec.a@outpost.dev", "seca", "User Alpha")
    b_h, b = _register_and_headers(client, "sec.b@outpost.dev", "secb", "User Beta")
    c_h, c = _register_and_headers(client, "sec.c@outpost.dev", "secc", "User Charlie")

    # Every registered user starts with their own private workspace
    ws_a_list = client.get("/api/v1/workspaces", headers=a_h).json()
    ws_b_list = client.get("/api/v1/workspaces", headers=b_h).json()
    ws_c_list = client.get("/api/v1/workspaces", headers=c_h).json()
    assert len(ws_a_list) >= 1 and len(ws_b_list) >= 1 and len(ws_c_list) >= 1
    ws_a = ws_a_list[0]["id"]
    ws_b = ws_b_list[0]["id"]
    assert ws_a != ws_b
    assert all(w["id"] != ws_b for w in ws_a_list)

    # 1. User A cannot open, list, inspect, or edit User B's workspace
    assert client.get(f"/api/v1/workspaces/{ws_b}", headers=a_h).status_code == 403
    assert client.patch(f"/api/v1/workspaces/{ws_b}", headers=a_h, json={"name": "Hacked"}).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_b}/members", headers=a_h).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_b}/projects", headers=a_h).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_b}/activity", headers=a_h).status_code == 403
    a_token = a_h["Authorization"].split()[1]
    assert client.get(f"/api/v1/workspaces/{ws_b}/presence?token={a_token}").status_code == 403
    assert client.post(
        f"/api/v1/workspaces/{ws_a}/invitations",
        headers=a_h,
        json={"email": "sec.b@outpost.dev", "role": "member"},
    ).status_code == 410

    # User A creates two projects in ws_a; User B creates two projects in ws_b
    proj_a_shared = client.post(
        f"/api/v1/workspaces/{ws_a}/projects",
        headers=a_h,
        json={"name": "Alpha Shared", "key": "ASH"},
    ).json()
    proj_a_secret = client.post(
        f"/api/v1/workspaces/{ws_a}/projects",
        headers=a_h,
        json={"name": "Alpha Secret", "key": "ASE"},
    ).json()
    proj_b_shared = client.post(
        f"/api/v1/workspaces/{ws_b}/projects",
        headers=b_h,
        json={"name": "Beta Shared", "key": "BSH"},
    ).json()
    proj_b_secret = client.post(
        f"/api/v1/workspaces/{ws_b}/projects",
        headers=b_h,
        json={"name": "Beta Secret", "key": "BSE"},
    ).json()

    # 2. User A cannot access User B's projects by manually changing project IDs
    for pid in (proj_b_secret["id"], proj_b_shared["id"]):
        assert client.get(f"/api/v1/projects/{pid}", headers=a_h).status_code == 403
        assert client.get(f"/api/v1/projects/{pid}/tasks", headers=a_h).status_code == 403
        assert client.get(f"/api/v1/projects/{pid}/members", headers=a_h).status_code == 403
        assert client.get(f"/api/v1/projects/{pid}/files", headers=a_h).status_code == 403

    # 3. User B shares Beta Shared ONLY with User C -> User A still cannot access Beta Shared
    roles_b = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj_b_shared['id']}/roles", headers=b_h).json()}
    inv_bc = client.post(
        f"/api/v1/projects/{proj_b_shared['id']}/invitations",
        headers=b_h,
        json={"email": "sec.c@outpost.dev", "role_id": roles_b["Editor"]["id"]},
    ).json()
    assert client.post(f"/api/v1/project-invitations/{inv_bc['token']}/accept", headers=c_h).status_code == 200
    assert client.get(f"/api/v1/projects/{proj_b_shared['id']}", headers=c_h).status_code == 200
    assert client.get(f"/api/v1/projects/{proj_b_shared['id']}", headers=a_h).status_code == 403

    # Rejecting an invitation grants NO access
    roles_a = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj_a_shared['id']}/roles", headers=a_h).json()}
    inv_reject = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/invitations",
        headers=a_h,
        json={"email": "sec.c@outpost.dev", "role_id": roles_a["Editor"]["id"]},
    ).json()
    rej_resp = client.post(f"/api/v1/project-invitations/{inv_reject['token']}/reject", headers=c_h)
    assert rej_resp.status_code == 200
    assert client.get(f"/api/v1/projects/{proj_a_shared['id']}", headers=c_h).status_code == 403

    # 4 & 5. Invite User C as Editor to Alpha Shared; invite User B as Viewer to Alpha Shared
    inv_ac = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/invitations",
        headers=a_h,
        json={"email": "sec.c@outpost.dev", "role_id": roles_a["Editor"]["id"]},
    ).json()
    assert client.post(f"/api/v1/project-invitations/{inv_ac['token']}/accept", headers=c_h).status_code == 200

    inv_ab = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/invitations",
        headers=a_h,
        json={"email": "sec.b@outpost.dev", "role_id": roles_a["Viewer"]["id"]},
    ).json()
    assert client.post(f"/api/v1/project-invitations/{inv_ab['token']}/accept", headers=b_h).status_code == 200

    # Shared list shows Alpha Shared for User C with owner metadata, NEVER Alpha Secret or ws_a
    shared_c = client.get("/api/v1/projects/shared", headers=c_h).json()
    ash_entry = next((p for p in shared_c if p["id"] == proj_a_shared["id"]), None)
    assert ash_entry is not None
    assert ash_entry["is_shared"] is True
    assert ash_entry["owner_username"] == "seca"
    assert client.get(f"/api/v1/projects/{proj_a_secret['id']}", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_a}", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_a}/projects", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/workspaces/{ws_a}", headers=b_h).status_code == 403

    # 6. Viewer (User B) can read, CANNOT create/edit/delete content across tasks, comments, labels, files, chat
    ch_a = client.get(f"/api/v1/projects/{proj_a_shared['id']}/channels", headers=a_h).json()[0]
    a_msg = client.post(
        f"/api/v1/channels/{ch_a['id']}/messages",
        headers=a_h,
        json={"content": "Owner update"},
    ).json()
    a_task = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/tasks",
        headers=a_h,
        json={"title": "Locked Task", "status": "todo", "priority": "medium"},
    ).json()

    assert client.get(f"/api/v1/projects/{proj_a_shared['id']}", headers=b_h).status_code == 200
    assert client.get(f"/api/v1/projects/{proj_a_shared['id']}/tasks", headers=b_h).status_code == 200
    assert client.get(f"/api/v1/channels/{ch_a['id']}/messages", headers=b_h).status_code == 200
    assert client.post(f"/api/v1/projects/{proj_a_shared['id']}/tasks", headers=b_h, json={"title": "No"}).status_code == 403
    assert client.patch(f"/api/v1/tasks/{a_task['id']}", headers=b_h, json={"title": "Edited"}).status_code == 403
    assert client.delete(f"/api/v1/tasks/{a_task['id']}", headers=b_h).status_code == 403
    assert client.post(f"/api/v1/tasks/{a_task['id']}/comments", headers=b_h, json={"content": "Nope"}).status_code == 403
    assert client.post(f"/api/v1/projects/{proj_a_shared['id']}/labels", headers=b_h, json={"name": "lbl", "color": "#fff"}).status_code == 403
    assert client.post(f"/api/v1/projects/{proj_a_shared['id']}/folders", headers=b_h, json={"name": "Fold"}).status_code == 403
    assert client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/files/upload",
        headers=b_h,
        files={"file": ("no.txt", b"hello", "text/plain")},
    ).status_code == 403
    assert client.post(f"/api/v1/channels/{ch_a['id']}/messages", headers=b_h, json={"content": "No msg"}).status_code == 403
    assert client.post(f"/api/v1/messages/{a_msg['id']}/reactions", headers=b_h, json={"emoji": "👍"}).status_code == 403

    # 7. Editor (User C) can edit tasks/chat/files, CANNOT delete project, edit settings, manage roles, or invite members
    assert client.post(f"/api/v1/projects/{proj_a_shared['id']}/tasks", headers=c_h, json={"title": "Editor Task"}).status_code == 201
    assert client.post(f"/api/v1/channels/{ch_a['id']}/messages", headers=c_h, json={"content": "Editor note"}).status_code == 201
    assert client.patch(f"/api/v1/projects/{proj_a_shared['id']}", headers=c_h, json={"name": "Hijacked"}).status_code == 403
    assert client.delete(f"/api/v1/projects/{proj_a_shared['id']}", headers=c_h).status_code == 403
    assert client.post(f"/api/v1/projects/{proj_a_shared['id']}/roles", headers=c_h, json={"name": "Fake"}).status_code == 403
    assert client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/invitations",
        headers=c_h,
        json={"email": "sec.b@outpost.dev", "role_id": roles_a["Admin"]["id"]},
    ).status_code == 403

    # Admin also CANNOT delete project or assign/revoke Owner role
    assert client.patch(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{c['user']['id']}/role",
        headers=a_h,
        json={"role_id": roles_a["Admin"]["id"]},
    ).status_code == 200
    assert client.delete(f"/api/v1/projects/{proj_a_shared['id']}", headers=c_h).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{a['user']['id']}/role",
        headers=c_h,
        json={"role_id": roles_a["Viewer"]["id"]},
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{b['user']['id']}/role",
        headers=c_h,
        json={"role_id": roles_a["Owner"]["id"]},
    ).status_code == 403

    # 8. Self-invite & self-escalation blocked (revert User C to Editor first)
    assert client.patch(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{c['user']['id']}/role",
        headers=a_h,
        json={"role_id": roles_a["Editor"]["id"]},
    ).status_code == 200
    assert client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/invitations",
        headers=a_h,
        json={"email": "sec.a@outpost.dev", "role_id": roles_a["Admin"]["id"]},
    ).status_code == 400
    assert client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/members",
        headers=c_h,
        json={"user_id": c["user"]["id"], "role_id": roles_a["Owner"]["id"]},
    ).status_code == 403
    assert client.patch(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{c['user']['id']}/role",
        headers=c_h,
        json={"role_id": roles_a["Admin"]["id"]},
    ).status_code == 403

    # 9. Removed member immediately loses project & file access
    assert client.delete(
        f"/api/v1/projects/{proj_a_shared['id']}/members/{b['user']['id']}",
        headers=a_h,
    ).status_code in (200, 204)
    assert client.get(f"/api/v1/projects/{proj_a_shared['id']}", headers=b_h).status_code == 403
    assert client.get(f"/api/v1/projects/{proj_a_shared['id']}/tasks", headers=b_h).status_code == 403
    assert client.get(f"/api/v1/channels/{ch_a['id']}/messages", headers=b_h).status_code == 403

    # 10. Unauthenticated requests rejected with 401
    for url in (
        "/api/v1/workspaces",
        "/api/v1/projects/shared",
        f"/api/v1/projects/{proj_a_shared['id']}",
        f"/api/v1/projects/{proj_a_shared['id']}/tasks",
        "/api/v1/project-invitations/pending",
    ):
        assert client.get(url).status_code == 401

    # 11 & 12. Unauthorized users & unshared files / restricted files cannot be read or downloaded
    secret_file = client.post(
        f"/api/v1/projects/{proj_a_secret['id']}/files/upload",
        headers=a_h,
        files={"file": ("secret.txt", b"top-secret", "text/plain")},
    ).json()
    restricted_file = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/files/upload",
        headers=a_h,
        data={"visibility": "restricted"},
        files={"file": ("board-pack.txt", b"restricted-pack", "text/plain")},
    ).json()
    shared_file = client.post(
        f"/api/v1/projects/{proj_a_shared['id']}/files/upload",
        headers=a_h,
        data={"visibility": "workspace"},  # Must coerce to "project", never workspace-wide
        files={"file": ("notes.txt", b"shared-notes", "text/plain")},
    ).json()
    assert shared_file["visibility"] == "project"

    # User C (member of proj_a_shared) CANNOT download secret_file OR restricted_file
    assert client.get(f"/api/v1/files/{secret_file['id']}", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/files/{secret_file['id']}/download", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/files/{restricted_file['id']}/download", headers=c_h).status_code == 403
    assert client.get(f"/api/v1/files/{shared_file['id']}/download", headers=c_h).status_code == 200
    # Removed User B CANNOT download even shared_file
    assert client.get(f"/api/v1/files/{shared_file['id']}/download", headers=b_h).status_code == 403
    # Unauthenticated download blocked
    assert client.get(f"/api/v1/files/{shared_file['id']}/download").status_code == 401

    # Verify PostgreSQL / Supabase RLS policy file covers every sensitive table and storage bucket
    rls_path = Path(__file__).resolve().parents[2] / "supabase" / "rls_policies.sql"
    rls_sql = rls_path.read_text(encoding="utf-8")
    for helper in (
        "is_workspace_owner",
        "is_project_owner",
        "is_project_member",
        "has_project_permission",
        "is_dm_participant",
        "can_access_file",
    ):
        assert f"public.{helper}(" in rls_sql
    for tbl in (
        "public.workspaces",
        "public.projects",
        "public.project_members",
        "public.project_invitations",
        "public.tasks",
        "public.file_items",
        "public.folders",
        "public.channels",
        "public.messages",
        "storage.objects",
    ):
        assert f"ENABLE ROW LEVEL SECURITY" in rls_sql
        assert f"ON {tbl}" in rls_sql
    assert "public.can_view_user_summary(" in rls_sql
    assert "public.get_my_project_invitations(" in rls_sql


def test_project_invitation_inviter_identity_and_notifications(client: TestClient):
    """Verify full inviter identity (name, email, avatar), notifications, legacy recovery, and access control."""
    sender_h, sender = _register_and_headers(client, "rahul.sharma@outpost.dev", "rahulsharma", "Rahul Sharma")
    recv_h, recv = _register_and_headers(client, "ananya.rao@outpost.dev", "ananyarao", "Ananya Rao")
    other_h, _ = _register_and_headers(client, "third.user@outpost.dev", "thirduser", "Third User")

    # Upload sender avatar so inviter profile picture is populated
    valid_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
    av_res = client.post(
        "/api/v1/users/me/avatar",
        headers=sender_h,
        files={"file": ("rahul.png", valid_png, "image/png")},
    )
    assert av_res.status_code == 200
    sender_avatar = av_res.json()["avatar_url"]

    ws = client.get("/api/v1/workspaces", headers=sender_h).json()[0]
    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=sender_h,
        json={"name": "OUTPOST Website Redesign", "key": "OWR"},
    ).json()
    roles = {r["name"]: r for r in client.get(f"/api/v1/projects/{proj['id']}/roles", headers=sender_h).json()}

    # Non-member cannot invite
    assert (
        client.post(
            f"/api/v1/projects/{proj['id']}/invitations",
            headers=other_h,
            json={"email": "ananya.rao@outpost.dev", "role_id": roles["Editor"]["id"]},
        ).status_code
        == 403
    )

    # Sender invites Ananya
    inv_res = client.post(
        f"/api/v1/projects/{proj['id']}/invitations",
        headers=sender_h,
        json={"email": "ananya.rao@outpost.dev", "role_id": roles["Editor"]["id"]},
    )
    assert inv_res.status_code == 201, inv_res.text
    inv = inv_res.json()
    assert inv["inviter_id"] == sender["user"]["id"]
    assert inv["inviter"]["full_name"] == "Rahul Sharma"
    assert inv["inviter"]["email"] == "rahul.sharma@outpost.dev"
    assert inv["inviter"]["avatar_url"] == sender_avatar

    # Pending invitations for recipient include full inviter identity
    pending = client.get("/api/v1/project-invitations/pending", headers=recv_h).json()
    match = next(i for i in pending if i["id"] == inv["id"])
    assert match["project_name"] == "OUTPOST Website Redesign"
    assert match["inviter"]["full_name"] == "Rahul Sharma"
    assert match["inviter"]["email"] == "rahul.sharma@outpost.dev"
    assert match["inviter"]["avatar_url"] == sender_avatar

    # Token lookup by recipient returns full inviter details; third party gets 403
    tok_res = client.get(f"/api/v1/project-invitations/{inv['token']}", headers=recv_h)
    assert tok_res.status_code == 200
    assert tok_res.json()["inviter"]["full_name"] == "Rahul Sharma"
    assert tok_res.json()["inviter"]["email"] == "rahul.sharma@outpost.dev"
    assert client.get(f"/api/v1/project-invitations/{inv['token']}", headers=other_h).status_code == 403
    assert client.get("/api/v1/project-invitations/pending", headers=other_h).json() == []

    # Notification includes actor (inviter) + structured invitation metadata
    notifs = client.get("/api/v1/notifications", headers=recv_h).json()
    inv_notif = next(n for n in notifs if n["type"] == "invitation" and inv["token"] in (n["link"] or ""))
    assert inv_notif["actor"]["full_name"] == "Rahul Sharma"
    assert inv_notif["actor"]["email"] == "rahul.sharma@outpost.dev"
    assert inv_notif["actor"]["avatar_url"] == sender_avatar
    assert inv_notif["invitation"]["status"] == "pending"
    assert inv_notif["invitation"]["project_name"] == "OUTPOST Website Redesign"
    assert inv_notif["invitation"]["role_name"] == "Editor"

    # Legacy recovery: even if a historical notification lost actor_id, list_notifications restores inviter via invitation
    from sqlalchemy import text as sa_text
    from app.db.session import SessionLocal

    with SessionLocal() as db:
        db.execute(
            sa_text("UPDATE notifications SET actor_id = NULL WHERE id = :nid"),
            {"nid": inv_notif["id"]},
        )
        db.commit()

    recovered_notifs = client.get("/api/v1/notifications", headers=recv_h).json()
    rec_notif = next(n for n in recovered_notifs if n["id"] == inv_notif["id"])
    assert rec_notif["actor"]["full_name"] == "Rahul Sharma"
    assert rec_notif["actor"]["email"] == "rahul.sharma@outpost.dev"

    # Declining invitation marks notification read and updates invitation status to rejected
    dec_res = client.post(f"/api/v1/project-invitations/{inv['token']}/decline", headers=recv_h)
    assert dec_res.status_code == 200
    after_dec = client.get("/api/v1/notifications", headers=recv_h).json()
    dec_notif = next(n for n in after_dec if n["id"] == inv_notif["id"])
    assert dec_notif["is_read"] is True
    assert dec_notif["invitation"]["status"] == "rejected"









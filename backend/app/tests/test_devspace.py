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
    # Add peer & outsider to workspace after project creation so neither is a project member yet
    for email in ("img.peer@devspace.dev", "img.outsider@devspace.dev"):
        inv = client.post(
            f"/api/v1/workspaces/{ws['id']}/invitations",
            headers=owner_h,
            json={"email": email, "role": "member"},
        ).json()
        hdr = peer_h if "peer" in email else outsider_h
        client.post(f"/api/v1/workspaces/invitations/{inv['token']}/accept", headers=hdr)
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

    # 8) Workspace invite by @username for Bob
    assert (
        client.post(
            f"/api/v1/workspaces/{ws['id']}/invitations",
            headers=owner_h,
            json={"identifier": "@nonexistent_ws_user", "role": "member"},
        ).status_code
        == 404
    )
    ws_inv_resp = client.post(
        f"/api/v1/workspaces/{ws['id']}/invitations",
        headers=owner_h,
        json={"identifier": "@p2bob", "role": "member"},
    )
    assert ws_inv_resp.status_code == 201, ws_inv_resp.text
    ws_inv = ws_inv_resp.json()
    assert ws_inv["email"] == "p2_bob@devspace.io"
    assert (
        client.post(f"/api/v1/workspaces/invitations/{ws_inv['token']}/accept", headers=bob_h).status_code
        == 200
    )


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
    for email in ("p4.dev@outpost.dev", "p4.qa@outpost.dev"):
        inv = client.post(
            f"/api/v1/workspaces/{ws['id']}/invitations",
            headers=owner_h,
            json={"email": email, "role": "member"},
        ).json()
        client.post(
            f"/api/v1/workspaces/invitations/{inv['token']}/accept",
            headers=dev_h if email.startswith("p4.dev") else tester_h,
        )

    proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Phase4 Project", "key": "P4P"},
    ).json()
    proj_id = proj["id"]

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

    # Now invite and add peer as regular member
    inv = client.post(
        f"/api/v1/workspaces/{ws['id']}/invitations",
        headers=owner_h,
        json={"email": "prof.peer@outpost.dev", "role": "member"},
    ).json()
    assert client.post(
        f"/api/v1/workspaces/invitations/{inv['token']}/accept",
        headers=peer_h,
    ).status_code == 200

    # Owner creates a shared project after peer joined
    shared_proj = client.post(
        f"/api/v1/workspaces/{ws['id']}/projects",
        headers=owner_h,
        json={"name": "Public App", "key": "PUB", "description": "Shared project"},
    ).json()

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







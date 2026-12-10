-- =============================================================================
-- OUTPOST Supabase PostgreSQL Row Level Security (RLS) & Storage Policies
-- Enforces strict private workspace isolation and project-level collaboration.
-- Helper functions use SECURITY DEFINER SET search_path = public to avoid
-- recursive RLS evaluation across workspaces, projects, and memberships.
-- =============================================================================

-- 1. Non-recursive Security Definer Helpers
CREATE OR REPLACE FUNCTION public.is_workspace_owner(ws_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.workspaces w
    WHERE w.id = ws_id AND w.owner_id = auth.uid()::text
  );
$$;

CREATE OR REPLACE FUNCTION public.is_project_owner(proj_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    LEFT JOIN public.workspaces w ON w.id = p.workspace_id
    WHERE p.id = proj_id
      AND (p.created_by_id = auth.uid()::text OR w.owner_id = auth.uid()::text)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_project_member(proj_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_project_owner(proj_id) OR EXISTS (
    SELECT 1 FROM public.project_members pm
    WHERE pm.project_id = proj_id AND pm.user_id = auth.uid()::text
  );
$$;

CREATE OR REPLACE FUNCTION public.has_project_permission(proj_id text, perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_project_owner(proj_id) OR EXISTS (
    SELECT 1
    FROM public.project_members pm
    JOIN public.project_roles pr ON pr.id = pm.role_id
    LEFT JOIN public.role_permissions rp
      ON rp.role_id = pr.id AND rp.permission = perm
    WHERE pm.project_id = proj_id
      AND pm.user_id = auth.uid()::text
      AND (pr.is_owner = true OR rp.allowed = true)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_dm_participant(thread_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.direct_message_threads d
    WHERE d.id = thread_id
      AND (d.user_a_id = auth.uid()::text OR d.user_b_id = auth.uid()::text)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_file(target_file_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.file_items f
    WHERE f.id = target_file_id
      AND public.has_project_permission(f.project_id, 'view_files')
      AND (
        f.visibility <> 'restricted'
        OR f.uploaded_by_id = auth.uid()::text
        OR public.is_project_owner(f.project_id)
        OR public.has_project_permission(f.project_id, 'manage_project_settings')
        OR EXISTS (
          SELECT 1 FROM public.file_permissions fp
          WHERE fp.file_id = f.id AND fp.user_id = auth.uid()::text
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_user_summary(target_user_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT target_user_id = auth.uid()::text
  OR EXISTS (
    SELECT 1 FROM public.project_invitations pi
    WHERE (
      (pi.inviter_id = target_user_id AND (
        pi.invited_user_id = auth.uid()::text
        OR LOWER(COALESCE(pi.invited_email, '')) = LOWER(COALESCE(auth.jwt()->>'email', ''))
      ))
      OR (pi.invited_user_id = target_user_id AND public.has_project_permission(pi.project_id, 'invite_members'))
    )
  )
  OR EXISTS (
    SELECT 1 FROM public.project_members pm
    WHERE pm.user_id = target_user_id AND public.is_project_member(pm.project_id)
  )
  OR EXISTS (
    SELECT 1 FROM public.direct_message_threads d
    WHERE (d.user_a_id = auth.uid()::text AND d.user_b_id = target_user_id)
       OR (d.user_b_id = auth.uid()::text AND d.user_a_id = target_user_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.get_my_project_invitations()
RETURNS TABLE (
  id text,
  project_id text,
  project_name text,
  workspace_id text,
  inviter_id text,
  inviter_full_name text,
  inviter_username text,
  inviter_email text,
  inviter_avatar_url text,
  role_name text,
  token text,
  status text,
  created_at timestamptz,
  expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pi.id,
    pi.project_id,
    p.name AS project_name,
    pi.workspace_id,
    pi.inviter_id,
    u.full_name AS inviter_full_name,
    u.username AS inviter_username,
    u.email AS inviter_email,
    u.avatar_url AS inviter_avatar_url,
    pi.role_name,
    pi.token,
    pi.status,
    pi.created_at,
    pi.expires_at
  FROM public.project_invitations pi
  JOIN public.projects p ON p.id = pi.project_id
  LEFT JOIN public.users u ON u.id = pi.inviter_id
  WHERE pi.invited_user_id = auth.uid()::text
     OR LOWER(COALESCE(pi.invited_email, '')) = LOWER(COALESCE(auth.jwt()->>'email', ''))
  ORDER BY pi.created_at DESC;
$$;

-- 2. Enable RLS on all core tables
ALTER TABLE IF EXISTS public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.workspace_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.project_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.project_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.task_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.channel_read_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.direct_message_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.dm_read_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.file_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.file_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.file_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.linked_repositories ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.github_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.github_event_cache ENABLE ROW LEVEL SECURITY;

-- 3. Drop old policies idempotently before recreating
DROP POLICY IF EXISTS outpost_users_self_select ON public.users;
DROP POLICY IF EXISTS outpost_users_inviter_collab_select ON public.users;
DROP POLICY IF EXISTS outpost_users_self_update ON public.users;
CREATE POLICY outpost_users_inviter_collab_select ON public.users FOR SELECT TO authenticated
  USING (public.can_view_user_summary(id));
CREATE POLICY outpost_users_self_update ON public.users FOR UPDATE TO authenticated
  USING (id = auth.uid()::text) WITH CHECK (id = auth.uid()::text);

DROP POLICY IF EXISTS outpost_presence_owner ON public.user_presence;
CREATE POLICY outpost_presence_owner ON public.user_presence FOR ALL TO authenticated
  USING (user_id = auth.uid()::text) WITH CHECK (user_id = auth.uid()::text);

-- Workspaces: Strictly private to the single owner
DROP POLICY IF EXISTS outpost_workspaces_owner ON public.workspaces;
CREATE POLICY outpost_workspaces_owner ON public.workspaces FOR ALL TO authenticated
  USING (owner_id = auth.uid()::text) WITH CHECK (owner_id = auth.uid()::text);

DROP POLICY IF EXISTS outpost_ws_members_owner ON public.workspace_members;
CREATE POLICY outpost_ws_members_owner ON public.workspace_members FOR ALL TO authenticated
  USING (public.is_workspace_owner(workspace_id))
  WITH CHECK (public.is_workspace_owner(workspace_id) AND user_id = auth.uid()::text AND role = 'owner');

-- Workspace invitations disabled for authenticated users
DROP POLICY IF EXISTS outpost_ws_invites_none ON public.workspace_invitations;
CREATE POLICY outpost_ws_invites_none ON public.workspace_invitations FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

-- Projects: Members can read; workspace owner can create; Settings perm can update; Owner only deletes
DROP POLICY IF EXISTS outpost_projects_select ON public.projects;
DROP POLICY IF EXISTS outpost_projects_insert ON public.projects;
DROP POLICY IF EXISTS outpost_projects_update ON public.projects;
DROP POLICY IF EXISTS outpost_projects_delete ON public.projects;
CREATE POLICY outpost_projects_select ON public.projects FOR SELECT TO authenticated
  USING (public.is_project_member(id));
CREATE POLICY outpost_projects_insert ON public.projects FOR INSERT TO authenticated
  WITH CHECK (public.is_workspace_owner(workspace_id) AND created_by_id = auth.uid()::text);
CREATE POLICY outpost_projects_update ON public.projects FOR UPDATE TO authenticated
  USING (public.has_project_permission(id, 'manage_project_settings'))
  WITH CHECK (public.has_project_permission(id, 'manage_project_settings'));
CREATE POLICY outpost_projects_delete ON public.projects FOR DELETE TO authenticated
  USING (public.is_project_owner(id));

-- Project members: Members can view; Owner/admins manage without self-escalation
DROP POLICY IF EXISTS outpost_pm_select ON public.project_members;
DROP POLICY IF EXISTS outpost_pm_insert ON public.project_members;
DROP POLICY IF EXISTS outpost_pm_update ON public.project_members;
DROP POLICY IF EXISTS outpost_pm_delete ON public.project_members;
CREATE POLICY outpost_pm_select ON public.project_members FOR SELECT TO authenticated
  USING (public.is_project_member(project_id));
CREATE POLICY outpost_pm_insert ON public.project_members FOR INSERT TO authenticated
  WITH CHECK (public.is_project_owner(project_id) OR public.has_project_permission(project_id, 'invite_members'));
CREATE POLICY outpost_pm_update ON public.project_members FOR UPDATE TO authenticated
  USING (public.is_project_owner(project_id) OR (public.has_project_permission(project_id, 'manage_roles') AND user_id <> auth.uid()::text))
  WITH CHECK (public.is_project_owner(project_id) OR (public.has_project_permission(project_id, 'manage_roles') AND user_id <> auth.uid()::text));
CREATE POLICY outpost_pm_delete ON public.project_members FOR DELETE TO authenticated
  USING (public.is_project_owner(project_id) OR (public.has_project_permission(project_id, 'remove_members') AND user_id <> auth.uid()::text));

-- Project roles & permissions
DROP POLICY IF EXISTS outpost_roles_select ON public.project_roles;
DROP POLICY IF EXISTS outpost_roles_manage ON public.project_roles;
CREATE POLICY outpost_roles_select ON public.project_roles FOR SELECT TO authenticated
  USING (public.is_project_member(project_id));
CREATE POLICY outpost_roles_manage ON public.project_roles FOR ALL TO authenticated
  USING (public.is_project_owner(project_id) OR public.has_project_permission(project_id, 'manage_roles'))
  WITH CHECK (public.is_project_owner(project_id) OR public.has_project_permission(project_id, 'manage_roles'));

DROP POLICY IF EXISTS outpost_role_perms_select ON public.role_permissions;
CREATE POLICY outpost_role_perms_select ON public.role_permissions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.project_roles pr WHERE pr.id = role_id AND public.is_project_member(pr.project_id)));

-- Project invitations: Inviter, authorized project admins, and intended invitee only
DROP POLICY IF EXISTS outpost_proj_invites_select ON public.project_invitations;
DROP POLICY IF EXISTS outpost_proj_invites_insert ON public.project_invitations;
DROP POLICY IF EXISTS outpost_proj_invites_update ON public.project_invitations;
DROP POLICY IF EXISTS outpost_proj_invites_delete ON public.project_invitations;
CREATE POLICY outpost_proj_invites_select ON public.project_invitations FOR SELECT TO authenticated
  USING (
    inviter_id = auth.uid()::text
    OR invited_user_id = auth.uid()::text
    OR LOWER(COALESCE(invited_email, '')) = LOWER(COALESCE(auth.jwt()->>'email', ''))
    OR public.has_project_permission(project_id, 'invite_members')
  );
CREATE POLICY outpost_proj_invites_insert ON public.project_invitations FOR INSERT TO authenticated
  WITH CHECK (
    inviter_id = auth.uid()::text
    AND COALESCE(invited_user_id, '') <> auth.uid()::text
    AND public.has_project_permission(project_id, 'invite_members')
  );
CREATE POLICY outpost_proj_invites_update ON public.project_invitations FOR UPDATE TO authenticated
  USING (
    invited_user_id = auth.uid()::text
    OR LOWER(COALESCE(invited_email, '')) = LOWER(COALESCE(auth.jwt()->>'email', ''))
    OR inviter_id = auth.uid()::text
    OR public.has_project_permission(project_id, 'invite_members')
  );
CREATE POLICY outpost_proj_invites_delete ON public.project_invitations FOR DELETE TO authenticated
  USING (public.has_project_permission(project_id, 'invite_members'));

-- Tasks, comments, labels
DROP POLICY IF EXISTS outpost_tasks_select ON public.tasks;
DROP POLICY IF EXISTS outpost_tasks_insert ON public.tasks;
DROP POLICY IF EXISTS outpost_tasks_update ON public.tasks;
DROP POLICY IF EXISTS outpost_tasks_delete ON public.tasks;
CREATE POLICY outpost_tasks_select ON public.tasks FOR SELECT TO authenticated
  USING (public.has_project_permission(project_id, 'view_tasks'));
CREATE POLICY outpost_tasks_insert ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (public.has_project_permission(project_id, 'create_tasks'));
CREATE POLICY outpost_tasks_update ON public.tasks FOR UPDATE TO authenticated
  USING (
    public.has_project_permission(project_id, 'edit_all_tasks')
    OR (public.has_project_permission(project_id, 'edit_own_tasks') AND (reporter_id = auth.uid()::text OR assignee_id = auth.uid()::text))
    OR public.has_project_permission(project_id, 'change_task_status')
  );
CREATE POLICY outpost_tasks_delete ON public.tasks FOR DELETE TO authenticated
  USING (public.has_project_permission(project_id, 'delete_tasks'));

DROP POLICY IF EXISTS outpost_task_comments_select ON public.task_comments;
DROP POLICY IF EXISTS outpost_task_comments_insert ON public.task_comments;
CREATE POLICY outpost_task_comments_select ON public.task_comments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND public.has_project_permission(t.project_id, 'view_tasks')));
CREATE POLICY outpost_task_comments_insert ON public.task_comments FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid()::text AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND public.has_project_permission(t.project_id, 'comment_on_tasks')));

DROP POLICY IF EXISTS outpost_labels_select ON public.task_labels;
DROP POLICY IF EXISTS outpost_labels_manage ON public.task_labels;
CREATE POLICY outpost_labels_select ON public.task_labels FOR SELECT TO authenticated
  USING (public.has_project_permission(project_id, 'view_tasks'));
CREATE POLICY outpost_labels_manage ON public.task_labels FOR ALL TO authenticated
  USING (public.has_project_permission(project_id, 'manage_labels'))
  WITH CHECK (public.has_project_permission(project_id, 'manage_labels'));

-- Channels, DMs, messages
DROP POLICY IF EXISTS outpost_channels_select ON public.channels;
DROP POLICY IF EXISTS outpost_channels_insert ON public.channels;
CREATE POLICY outpost_channels_select ON public.channels FOR SELECT TO authenticated
  USING ((project_id IS NOT NULL AND public.is_project_member(project_id)) OR (project_id IS NULL AND public.is_workspace_owner(workspace_id)));
CREATE POLICY outpost_channels_insert ON public.channels FOR INSERT TO authenticated
  WITH CHECK (project_id IS NOT NULL AND public.has_project_permission(project_id, 'send_messages'));

DROP POLICY IF EXISTS outpost_dms_participant ON public.direct_message_threads;
CREATE POLICY outpost_dms_participant ON public.direct_message_threads FOR ALL TO authenticated
  USING (user_a_id = auth.uid()::text OR user_b_id = auth.uid()::text)
  WITH CHECK (user_a_id = auth.uid()::text OR user_b_id = auth.uid()::text);

DROP POLICY IF EXISTS outpost_messages_select ON public.messages;
DROP POLICY IF EXISTS outpost_messages_insert ON public.messages;
DROP POLICY IF EXISTS outpost_messages_update ON public.messages;
DROP POLICY IF EXISTS outpost_messages_delete ON public.messages;
CREATE POLICY outpost_messages_select ON public.messages FOR SELECT TO authenticated
  USING (
    (dm_thread_id IS NOT NULL AND public.is_dm_participant(dm_thread_id))
    OR EXISTS (SELECT 1 FROM public.channels c WHERE c.id = channel_id AND c.project_id IS NOT NULL AND public.is_project_member(c.project_id))
  );
CREATE POLICY outpost_messages_insert ON public.messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()::text AND (
      (dm_thread_id IS NOT NULL AND public.is_dm_participant(dm_thread_id))
      OR EXISTS (SELECT 1 FROM public.channels c WHERE c.id = channel_id AND c.project_id IS NOT NULL AND public.has_project_permission(c.project_id, 'send_messages'))
    )
  );
CREATE POLICY outpost_messages_update ON public.messages FOR UPDATE TO authenticated
  USING (sender_id = auth.uid()::text);
CREATE POLICY outpost_messages_delete ON public.messages FOR DELETE TO authenticated
  USING (
    sender_id = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.channels c WHERE c.id = channel_id AND c.project_id IS NOT NULL AND public.has_project_permission(c.project_id, 'delete_messages'))
  );

-- Folders, Files, File Permissions
DROP POLICY IF EXISTS outpost_folders_select ON public.folders;
DROP POLICY IF EXISTS outpost_folders_manage ON public.folders;
CREATE POLICY outpost_folders_select ON public.folders FOR SELECT TO authenticated
  USING (public.has_project_permission(project_id, 'view_files'));
CREATE POLICY outpost_folders_manage ON public.folders FOR ALL TO authenticated
  USING (public.has_project_permission(project_id, 'upload_files'))
  WITH CHECK (public.has_project_permission(project_id, 'upload_files'));

DROP POLICY IF EXISTS outpost_files_select ON public.file_items;
DROP POLICY IF EXISTS outpost_files_insert ON public.file_items;
DROP POLICY IF EXISTS outpost_files_update ON public.file_items;
DROP POLICY IF EXISTS outpost_files_delete ON public.file_items;
CREATE POLICY outpost_files_select ON public.file_items FOR SELECT TO authenticated
  USING (public.can_access_file(id));
CREATE POLICY outpost_files_insert ON public.file_items FOR INSERT TO authenticated
  WITH CHECK (public.has_project_permission(project_id, 'upload_files'));
CREATE POLICY outpost_files_update ON public.file_items FOR UPDATE TO authenticated
  USING (public.can_access_file(id) AND public.has_project_permission(project_id, 'upload_files'));
CREATE POLICY outpost_files_delete ON public.file_items FOR DELETE TO authenticated
  USING (public.has_project_permission(project_id, 'delete_files') OR uploaded_by_id = auth.uid()::text);

DROP POLICY IF EXISTS outpost_file_perms_select ON public.file_permissions;
CREATE POLICY outpost_file_perms_select ON public.file_permissions FOR SELECT TO authenticated
  USING (user_id = auth.uid()::text OR public.can_access_file(file_id));

-- Activity logs, notifications, GitHub
DROP POLICY IF EXISTS outpost_activity_select ON public.activity_logs;
CREATE POLICY outpost_activity_select ON public.activity_logs FOR SELECT TO authenticated
  USING (
    (project_id IS NOT NULL AND public.is_project_member(project_id))
    OR (project_id IS NULL AND public.is_workspace_owner(workspace_id))
  );

DROP POLICY IF EXISTS outpost_notifications_self ON public.notifications;
CREATE POLICY outpost_notifications_self ON public.notifications FOR ALL TO authenticated
  USING (user_id = auth.uid()::text) WITH CHECK (user_id = auth.uid()::text);

DROP POLICY IF EXISTS outpost_linked_repos_select ON public.linked_repositories;
CREATE POLICY outpost_linked_repos_select ON public.linked_repositories FOR SELECT TO authenticated
  USING (public.is_project_member(project_id));

DROP POLICY IF EXISTS outpost_github_conn_self ON public.github_connections;
CREATE POLICY outpost_github_conn_self ON public.github_connections FOR ALL TO authenticated
  USING (user_id = auth.uid()::text) WITH CHECK (user_id = auth.uid()::text);

-- 4. Supabase Storage Policy (devspace-files private bucket)
-- Object keys use: <workspace_id>/<project_id>/<uuid>_<filename> or profile_media/<user_id>/...
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    EXECUTE 'DROP POLICY IF EXISTS outpost_storage_project_read ON storage.objects';
    EXECUTE $p$
      CREATE POLICY outpost_storage_project_read ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'devspace-files'
        AND (
          (storage.foldername(name))[1] = 'profile_media'
          OR (
            array_length(storage.foldername(name), 1) >= 2
            AND public.is_project_member((storage.foldername(name))[2])
          )
        )
      )
    $p$;
  END IF;
END $$;

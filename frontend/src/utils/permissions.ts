import { Project, Workspace } from '../types';

export const ALL_PROJECT_PERMISSIONS: readonly string[] = [
  'view_project',
  'view_tasks',
  'create_tasks',
  'edit_own_tasks',
  'edit_all_tasks',
  'delete_tasks',
  'change_task_status',
  'assign_tasks',
  'view_files',
  'upload_files',
  'download_files',
  'delete_files',
  'send_messages',
  'edit_own_messages',
  'delete_messages',
  'comment_on_tasks',
  'manage_labels',
  'invite_members',
  'remove_members',
  'manage_roles',
  'manage_project_settings',
];

const CONTRIBUTOR_FALLBACK_PERMISSIONS: readonly string[] = [
  'view_project',
  'view_tasks',
  'create_tasks',
  'edit_own_tasks',
  'change_task_status',
  'assign_tasks',
  'view_files',
  'upload_files',
  'download_files',
  'send_messages',
  'edit_own_messages',
  'comment_on_tasks',
  'manage_labels',
];

/**
 * Resolves effective project permissions from backend RBAC metadata.
 * When `current_user_permissions` is omitted (`undefined`) by an older API
 * deployment, falls back cleanly using workspace membership so UI actions
 * remain accessible instead of locking out owners and members.
 */
export function resolveProjectPermissions(
  project: Project | null | undefined,
  activeWorkspace?: Workspace | null
): { perms: Set<string>; isLegacyBackend: boolean } {
  if (!project) {
    return { perms: new Set<string>(), isLegacyBackend: false };
  }
  if (Array.isArray(project.current_user_permissions)) {
    return {
      perms: new Set(project.current_user_permissions),
      isLegacyBackend: false,
    };
  }
  const isAdminOrOwner =
    activeWorkspace?.current_user_role === 'owner' ||
    activeWorkspace?.current_user_role === 'admin';
  return {
    perms: new Set(isAdminOrOwner ? ALL_PROJECT_PERMISSIONS : CONTRIBUTOR_FALLBACK_PERMISSIONS),
    isLegacyBackend: true,
  };
}

export type PresenceStatus = 'online' | 'away' | 'busy' | 'dnd' | 'offline';

export interface UserSummary {
  id: string;
  email: string;
  username: string;
  full_name: string;
  avatar_url?: string | null;
  role_title?: string | null;
  status_text?: string | null;
  presence_status: PresenceStatus | 'idle';
}

export interface UserSearchResult {
  id: string;
  username: string;
  full_name: string;
  avatar_url?: string | null;
  role_title?: string | null;
  presence_status: PresenceStatus | 'idle';
}

export interface UserProfile extends UserSummary {
  cover_url?: string | null;
  bio?: string | null;
  department?: string | null;
  location?: string | null;
  show_email?: boolean;
  theme_preference: 'system' | 'dark' | 'light';
  is_active: boolean;
  created_at: string;
}

export interface ProfilePublicUser {
  id: string;
  username: string;
  full_name: string;
  email?: string | null;
  avatar_url?: string | null;
  cover_url?: string | null;
  bio?: string | null;
  role_title?: string | null;
  department?: string | null;
  location?: string | null;
  status_text?: string | null;
  show_email: boolean;
  presence_status: PresenceStatus | 'idle';
  created_at: string;
}

export interface ProfileWorkspace {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  icon_color: string;
  role: 'owner' | 'admin' | 'member' | string;
  joined_at: string;
}

export interface ProfileProject {
  id: string;
  workspace_id: string;
  workspace_name: string;
  name: string;
  key: string;
  description?: string | null;
  color: string;
  status: 'active' | 'archived' | string;
  role_name?: string | null;
  role_color?: string | null;
  member_count: number;
  task_count: number;
  updated_at: string;
}

export interface ProfileTask {
  id: string;
  project_id: string;
  project_name: string;
  project_key: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date?: string | null;
  labels: string[];
  updated_at: string;
  created_at: string;
}

export interface ProfileStats {
  project_count: number;
  task_count: number;
  completed_task_count: number;
  active_task_count: number;
  activity_count: number;
}

export interface UserProfileDetail {
  user: ProfilePublicUser;
  is_self: boolean;
  current_workspace?: ProfileWorkspace | null;
  workspaces: ProfileWorkspace[];
  projects: ProfileProject[];
  tasks: ProfileTask[];
  activities: ActivityLog[];
  stats: ProfileStats;
}

export interface UsernameAvailability {
  username: string;
  available: boolean;
  message: string;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
  user: UserProfile;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  icon_color: string;
  owner_id: string;
  created_at: string;
  current_user_role?: 'owner' | 'admin' | 'member';
  member_count: number;
  project_count: number;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'member';
  joined_at: string;
  user: UserSummary;
}

export interface WorkspaceInvitation {
  id: string;
  workspace_id: string;
  workspace_name?: string | null;
  email: string;
  role: 'admin' | 'member';
  token: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface Project {
  id: string;
  workspace_id: string;
  name: string;
  key: string;
  description?: string | null;
  readme?: string | null;
  color: string;
  status: 'active' | 'archived';
  created_by_id?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  owner_username?: string | null;
  owner_avatar_url?: string | null;
  is_shared?: boolean;
  created_at: string;
  updated_at: string;
  member_count: number;
  task_count: number;
  channel_count: number;
  current_user_role_name?: string | null;
  current_user_role_color?: string | null;
  current_user_permissions?: string[];
}

export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  role: string;
  role_id?: string | null;
  role_name?: string | null;
  role_color?: string | null;
  added_at: string;
  user: UserSummary;
}

export interface ProjectRole {
  id: string;
  project_id: string;
  name: string;
  slug: string;
  color: string;
  is_system: boolean;
  is_owner: boolean;
  position: number;
  permissions: Record<string, boolean>;
  member_count: number;
}

export interface ProjectInvitation {
  id: string;
  project_id: string;
  project_name?: string | null;
  workspace_id: string;
  inviter_id?: string | null;
  invited_user_id?: string | null;
  invited_username?: string | null;
  invited_email?: string | null;
  role_id?: string | null;
  role_name: string;
  token: string;
  status: string;
  expires_at: string;
  created_at: string;
  inviter?: UserSummary | null;
  invited_user?: UserSearchResult | null;
}

export interface ActivityLog {
  id: string;
  workspace_id: string;
  project_id?: string | null;
  actor_id?: string | null;
  actor?: UserSummary | null;
  action_type: string;
  summary: string;
  entity_type?: string | null;
  entity_id?: string | null;
  created_at: string;
}

export interface Channel {
  id: string;
  workspace_id: string;
  project_id?: string | null;
  name: string;
  topic?: string | null;
  is_private: boolean;
  created_at: string;
  unread_count: number;
}

export interface DMThread {
  id: string;
  workspace_id?: string | null;
  other_user: UserSearchResult;
  created_at: string;
  unread_count: number;
  last_message_preview?: string | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  user_ids: string[];
}

export interface MessageAttachment {
  id: string;
  file_id?: string | null;
  filename: string;
  content_type: string;
  size_bytes: number;
}

export interface Message {
  id: string;
  workspace_id?: string | null;
  channel_id?: string | null;
  dm_thread_id?: string | null;
  sender_id: string;
  sender: UserSummary;
  content: string;
  reply_to_id?: string | null;
  reply_preview?: { id: string; sender_name: string; content: string } | null;
  is_edited: boolean;
  created_at: string;
  updated_at: string;
  reactions: ReactionSummary[];
  attachments: MessageAttachment[];
}

export interface FolderItem {
  id: string;
  workspace_id: string;
  project_id: string;
  parent_id?: string | null;
  name: string;
  created_by_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FilePermission {
  id: string;
  file_id: string;
  user_id: string;
  access_level: 'view' | 'edit' | 'admin';
  user: UserSummary;
  created_at: string;
}

export interface FileItem {
  id: string;
  workspace_id: string;
  project_id: string;
  folder_id?: string | null;
  name: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  visibility: 'workspace' | 'project' | 'restricted';
  uploaded_by_id?: string | null;
  uploaded_by?: UserSummary | null;
  created_at: string;
  updated_at: string;
  permissions: FilePermission[];
}

export interface FileActivity {
  id: string;
  file_id?: string | null;
  file_name: string;
  actor_id?: string | null;
  actor?: UserSummary | null;
  action: string;
  details?: string | null;
  created_at: string;
}

export type TaskStatus = 'backlog' | 'todo' | 'in_progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface TaskItem {
  id: string;
  workspace_id: string;
  project_id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  position: number;
  assignee_id?: string | null;
  assignee?: UserSummary | null;
  reporter_id?: string | null;
  reporter?: UserSummary | null;
  due_date?: string | null;
  labels: string[];
  mentioned_user_ids?: string[];
  comment_count: number;
  created_at: string;
  updated_at: string;
}

export interface TaskComment {
  id: string;
  task_id: string;
  author_id?: string | null;
  author?: UserSummary | null;
  content: string;
  mentioned_user_ids?: string[];
  created_at: string;
}

export interface TaskLabel {
  id: string;
  project_id: string;
  name: string;
  color: string;
}

export interface GitHubStatus {
  oauth_configured: boolean;
  connected: boolean;
  github_username?: string | null;
  avatar_url?: string | null;
  connected_at?: string | null;
  setup_instructions?: string | null;
}

export interface LinkedRepo {
  id: string;
  project_id: string;
  owner: string;
  repo_name: string;
  full_name: string;
  default_branch: string;
  html_url: string;
  description?: string | null;
  is_private: boolean;
  last_synced_at?: string | null;
  created_at: string;
}

export interface GitHubRepoDetails {
  repository: {
    id: string;
    full_name: string;
    description?: string | null;
    html_url: string;
    default_branch: string;
    stars: number;
    forks: number;
    open_issues: number;
    language?: string | null;
    private: boolean;
    updated_at: string;
  };
  branches: { name: string; sha: string; protected: boolean }[];
  commits: {
    sha: string;
    message: string;
    author: string;
    avatar_url?: string | null;
    date: string;
    url: string;
  }[];
  pull_requests: {
    number: number;
    title: string;
    state: string;
    author?: string | null;
    created_at: string;
    url: string;
    head: string;
    base: string;
  }[];
  issues: {
    number: number;
    title: string;
    state: string;
    author?: string | null;
    labels: string[];
    created_at: string;
    url: string;
  }[];
}

export interface NotificationInvitationMeta {
  id: string;
  project_id: string;
  project_name?: string | null;
  role_name: string;
  token: string;
  status: string;
  inviter_id?: string | null;
  created_at: string;
  expires_at?: string | null;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  workspace_id?: string | null;
  project_id?: string | null;
  actor_id?: string | null;
  actor?: UserSummary | null;
  type: string;
  title: string;
  body: string;
  link?: string | null;
  invitation?: NotificationInvitationMeta | null;
  is_read: boolean;
  created_at: string;
}

export interface SearchResultItem {
  kind: 'project' | 'message' | 'task' | 'file';
  id: string;
  title: string;
  subtitle?: string | null;
  project_id?: string | null;
  workspace_id: string;
  link: string;
  created_at?: string | null;
}

export interface GlobalSearchResponse {
  query: string;
  projects: SearchResultItem[];
  messages: SearchResultItem[];
  tasks: SearchResultItem[];
  files: SearchResultItem[];
}

export interface AIStatus {
  enabled: boolean;
  provider: string;
  base_url: string;
  model: string;
  connected: boolean;
  available_models: string[];
  capabilities: string[];
  message: string;
}

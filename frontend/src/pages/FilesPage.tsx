import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ChevronRight,
  Download,
  Edit3,
  Eye,
  FileCode,
  FileText,
  Folder,
  FolderPlus,
  History,
  Image as ImageIcon,
  Lock,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, getCachedApiData, getFileDownloadUrl } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWSActions } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import { FileActivity, FileItem, FolderItem, Project } from '../types';
import { Badge, Button, EmptyState, Input, Modal, SkeletonList } from '../components/ui/Primitives';
import { resolveProjectPermissions } from '../utils/permissions';

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FilesPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { user } = useAuth();
  const { activeWorkspace, members } = useWorkspace();
  const { joinRoom, leaveRoom, subscribe, connected } = useWSActions();
  const { pushToast } = useToast();

  const [project, setProject] = useState<Project | null>(() =>
    projectId ? getCachedApiData<Project>(`/projects/${projectId}`) ?? null : null
  );
  const [folders, setFolders] = useState<FolderItem[]>(() =>
    projectId ? getCachedApiData<FolderItem[]>(`/projects/${projectId}/folders?parent_id=`) ?? [] : []
  );
  const [files, setFiles] = useState<FileItem[]>(() =>
    projectId ? getCachedApiData<FileItem[]>(`/projects/${projectId}/files?folder_id=root`) ?? [] : []
  );
  const [activities, setActivities] = useState<FileActivity[]>(() =>
    projectId ? getCachedApiData<FileActivity[]>(`/projects/${projectId}/file-activity`) ?? [] : []
  );
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string | null; name: string }[]>([
    { id: null, name: 'Root' },
  ]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(() =>
    !(projectId && getCachedApiData<FileItem[]>(`/projects/${projectId}/files?folder_id=root`))
  );
  const [uploading, setUploading] = useState(false);
  const wasConnectedRef = useRef(connected);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');

  const [renameTarget, setRenameTarget] = useState<{ type: 'file' | 'folder'; id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [shareFile, setShareFile] = useState<FileItem | null>(null);
  const [shareUserId, setShareUserId] = useState('');
  const [shareLevel, setShareLevel] = useState<'view' | 'edit' | 'admin'>('view');

  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);

  const uploadRef = useRef<HTMLInputElement>(null);

  const { perms } = resolveProjectPermissions(project, activeWorkspace);
  const canUploadFiles = perms.has('upload_files');
  const canDownloadFiles = perms.has('download_files');
  const canDeleteFiles = perms.has('delete_files');

  const loadFiles = useCallback(async (quiet = false) => {
    if (!projectId) return;
    const trimmed = debouncedSearch.trim();
    const folderQuery = currentFolderId ? `parent_id=${currentFolderId}` : 'parent_id=';
    const fileQuery = trimmed
      ? `q=${encodeURIComponent(trimmed)}`
      : `folder_id=${currentFolderId || 'root'}`;
    if (!quiet && !getCachedApiData<FileItem[]>(`/projects/${projectId}/files?${fileQuery}`)) {
      setLoading(true);
    }
    try {
      const [proj, fdList, fList, actList] = await Promise.all([
        apiFetch<Project>(`/projects/${projectId}`, { fresh: quiet }),
        trimmed
          ? Promise.resolve([] as FolderItem[])
          : apiFetch<FolderItem[]>(`/projects/${projectId}/folders?${folderQuery}`, { fresh: quiet }),
        apiFetch<FileItem[]>(`/projects/${projectId}/files?${fileQuery}`, { fresh: quiet }),
        apiFetch<FileActivity[]>(`/projects/${projectId}/file-activity`, { fresh: quiet }),
      ]);
      setProject(proj);
      setFolders(trimmed ? [] : fdList);
      setFiles(fList);
      setActivities(actList);
    } catch (err: any) {
      if (!quiet) pushToast(err.message || 'Failed to load files', 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, currentFolderId, debouncedSearch, pushToast]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  // Real-time file synchronization (incremental state updates when payload carries item)
  useEffect(() => {
    if (!projectId) return;
    const room = `project:${projectId}`;
    joinRoom(room);

    const unsub = subscribe((ev) => {
      if (ev.room && ev.room !== room) return;
      if (ev.type === 'file:created' && ev.file) {
        setFiles((prev) =>
          prev.some((f) => f.id === ev.file.id)
            ? prev
            : (ev.file.folder_id || null) === currentFolderId
            ? [ev.file, ...prev]
            : prev
        );
      } else if (ev.type === 'file:updated' && ev.file) {
        setFiles((prev) => prev.map((f) => (f.id === ev.file.id ? ev.file : f)));
      } else if (ev.type === 'file:updated' && ev.folder) {
        setFolders((prev) => {
          const exists = prev.some((fd) => fd.id === ev.folder.id);
          if (exists) return prev.map((fd) => (fd.id === ev.folder.id ? ev.folder : fd));
          return (ev.folder.parent_id || null) === currentFolderId ? [...prev, ev.folder] : prev;
        });
      } else if (ev.type === 'file:deleted') {
        if (ev.file_id) {
          setFiles((prev) => prev.filter((f) => f.id !== ev.file_id));
        } else if (ev.folder_id) {
          setFolders((prev) => prev.filter((fd) => fd.id !== ev.folder_id));
        } else {
          loadFiles(true);
        }
      } else if (ev.type === 'file:created' || ev.type === 'file:updated') {
        loadFiles(true);
      } else if (ev.type === 'role:updated' || ev.type === 'member:updated') {
        apiFetch<Project>(`/projects/${projectId}`).then(setProject).catch(() => {});
      }
    });

    return () => {
      unsub();
      leaveRoom(room);
    };
  }, [projectId, currentFolderId, joinRoom, leaveRoom, subscribe, loadFiles]);

  // Only refresh after an actual false -> true reconnect
  useEffect(() => {
    if (connected && !wasConnectedRef.current && projectId) {
      loadFiles(true);
    }
    wasConnectedRef.current = connected;
  }, [connected, projectId, loadFiles]);

  const openFolder = (folder: FolderItem) => {
    setCurrentFolderId(folder.id);
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const navigateBreadcrumb = (idx: number) => {
    const target = breadcrumbs[idx];
    setCurrentFolderId(target.id);
    setBreadcrumbs(breadcrumbs.slice(0, idx + 1));
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0 || !projectId) return;
    setUploading(true);
    try {
      for (const f of Array.from(selected)) {
        const form = new FormData();
        form.append('file', f);
        form.append('visibility', 'project');
        if (currentFolderId) form.append('folder_id', currentFolderId);
        await apiFetch<FileItem>(`/projects/${projectId}/files/upload`, {
          method: 'POST',
          body: form,
        });
      }
      pushToast('File(s) uploaded successfully', 'success');
      await loadFiles();
    } catch (err: any) {
      pushToast(err.message || 'Upload failed', 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !folderName.trim()) return;
    try {
      await apiFetch(`/projects/${projectId}/folders`, {
        method: 'POST',
        body: JSON.stringify({ name: folderName, parent_id: currentFolderId }),
      });
      setFolderName('');
      setNewFolderOpen(false);
      await loadFiles();
      pushToast('Folder created', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not create folder', 'error');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    try {
      if (renameTarget.type === 'file') {
        await apiFetch(`/files/${renameTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: renameValue }),
        });
      } else {
        await apiFetch(`/folders/${renameTarget.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name: renameValue }),
        });
      }
      setRenameTarget(null);
      await loadFiles();
      pushToast('Renamed successfully', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Rename failed', 'error');
    }
  };

  const handleDeleteFile = async (f: FileItem) => {
    if (!window.confirm(`Delete "${f.name}"?`)) return;
    try {
      await apiFetch(`/files/${f.id}`, { method: 'DELETE' });
      await loadFiles();
      pushToast(`Deleted ${f.name}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Delete failed', 'error');
    }
  };

  const handleDeleteFolder = async (fd: FolderItem) => {
    if (!window.confirm(`Delete folder "${fd.name}" and its contents?`)) return;
    try {
      await apiFetch(`/folders/${fd.id}`, { method: 'DELETE' });
      await loadFiles();
      pushToast(`Deleted folder ${fd.name}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Delete failed', 'error');
    }
  };

  const handleOpenPreview = async (f: FileItem) => {
    setPreviewFile(f);
    setPreviewText(null);
    const isTextLike =
      f.mime_type.startsWith('text/') ||
      /\.(md|json|yaml|yml|py|ts|tsx|js|jsx|css|html|sql|csv|log|txt)$/i.test(f.name);
    if (isTextLike) {
      try {
        const resp = await fetch(getFileDownloadUrl(f.id, true));
        if (resp.ok) {
          setPreviewText(await resp.text());
        }
      } catch {
        setPreviewText('Could not load text preview.');
      }
    }
  };

  const handleVisibilityChange = async (file: FileItem, visibility: FileItem['visibility']) => {
    try {
      const updated = await apiFetch<FileItem>(`/files/${file.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ visibility }),
      });
      setShareFile(updated);
      await loadFiles();
      pushToast(`Visibility updated to ${visibility}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not update visibility', 'error');
    }
  };

  const handleGrantPerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shareFile || !shareUserId) return;
    try {
      const updated = await apiFetch<FileItem>(`/files/${shareFile.id}/permissions`, {
        method: 'POST',
        body: JSON.stringify({ user_id: shareUserId, access_level: shareLevel }),
      });
      setShareFile(updated);
      setShareUserId('');
      await loadFiles();
      pushToast('Permission granted', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update permissions', 'error');
    }
  };

  const handleRevokePerm = async (fileId: string, userId: string) => {
    try {
      const updated = await apiFetch<FileItem>(`/files/${fileId}/permissions/${userId}`, {
        method: 'DELETE',
      });
      setShareFile(updated);
      await loadFiles();
    } catch (err: any) {
      pushToast(err.message || 'Failed to remove permission', 'error');
    }
  };

  const getFileIcon = (f: FileItem) => {
    if (f.mime_type.startsWith('image/')) return <ImageIcon className="w-4 h-4 text-[var(--success)]" />;
    if (/\.(ts|tsx|js|py|json|yaml|yml|sql|html|css)$/i.test(f.name))
      return <FileCode className="w-4 h-4 text-[var(--accent)]" />;
    return <FileText className="w-4 h-4 text-[var(--warning)]" />;
  };

  return (
    <div className="p-5 md:p-7 max-w-6xl mx-auto space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <div className="kicker mb-1">Storage</div>
          <h1 className="text-xl font-semibold tracking-tight text-primary">Shared Drive</h1>
          <p className="text-xs text-secondary mt-0.5">
            Upload specs, configs, and media (max 25 MB). Synced live across project members.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={uploadRef} type="file" multiple className="hidden" onChange={handleUpload} />
          <Button variant="secondary" size="sm" onClick={() => setShowActivity((v) => !v)}>
            <History className="w-3.5 h-3.5" />
            Activity
          </Button>
          {canUploadFiles && (
            <>
              <Button variant="secondary" size="sm" onClick={() => setNewFolderOpen(true)}>
                <FolderPlus className="w-3.5 h-3.5" />
                New Folder
              </Button>
              <Button size="sm" onClick={() => uploadRef.current?.click()} loading={uploading}>
                <Upload className="w-3.5 h-3.5" />
                Upload Files
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Breadcrumbs + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 surface-card rounded-[3px] px-4 py-2">
        <nav aria-label="Folder breadcrumbs" className="flex items-center gap-1 text-xs font-mono flex-wrap">
          {breadcrumbs.map((b, idx) => (
            <React.Fragment key={b.id ?? 'root'}>
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-muted" />}
              <button
                type="button"
                onClick={() => navigateBreadcrumb(idx)}
                className={`px-1.5 py-0.5 rounded-[2px] hover:bg-[var(--bg-hover)] cursor-pointer ${
                  idx === breadcrumbs.length - 1 ? 'font-semibold text-primary' : 'text-secondary'
                }`}
              >
                {b.name}
              </button>
            </React.Fragment>
          ))}
        </nav>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter files by name..."
            aria-label="Search project files"
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none text-primary"
          />
        </div>
      </div>

      <div className={`grid gap-6 ${showActivity ? 'grid-cols-1 lg:grid-cols-3' : 'grid-cols-1'}`}>
        <div className={showActivity ? 'lg:col-span-2' : ''}>
          {loading ? (
            <SkeletonList rows={4} />
          ) : folders.length === 0 && files.length === 0 ? (
            <EmptyState
              icon={<Folder className="w-4 h-4" />}
              title="This folder is empty"
              description="Upload code snippets, architecture docs, or images, or organize work with folders."
              action={
                canUploadFiles ? (
                  <Button size="sm" onClick={() => uploadRef.current?.click()}>
                    <Upload className="w-3.5 h-3.5" /> Upload File
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="surface-card rounded-[3px] overflow-hidden divide-y divide-[var(--border-subtle)]">
              {/* Folders */}
              {folders.map((fd) => (
                <div
                  key={fd.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => openFolder(fd)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                    <span className="text-sm font-medium text-primary truncate">{fd.name}</span>
                  </button>
                  <div className="flex items-center gap-1">
                    {canUploadFiles && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget({ type: 'folder', id: fd.id, name: fd.name });
                          setRenameValue(fd.name);
                        }}
                        aria-label={`Rename folder ${fd.name}`}
                        className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDeleteFiles && (
                      <button
                        type="button"
                        onClick={() => handleDeleteFolder(fd)}
                        aria-label={`Delete folder ${fd.name}`}
                        className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {/* Files */}
              {files.map((f) => (
                <div
                  key={f.id}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(f)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    {getFileIcon(f)}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-primary truncate">{f.name}</div>
                      <div className="text-[11px] text-muted">
                        {formatBytes(f.size_bytes)} · {f.uploaded_by?.full_name || 'Member'} ·{' '}
                        {new Date(f.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <Badge tone={f.visibility === 'restricted' ? 'warning' : 'neutral'}>
                      {f.visibility === 'restricted' && <Lock className="w-3 h-3" />}
                      {f.visibility}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => handleOpenPreview(f)}
                      aria-label={`Preview ${f.name}`}
                      className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    {canDownloadFiles && (
                      <a
                        href={getFileDownloadUrl(f.id, false)}
                        aria-label={`Download ${f.name}`}
                        className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-elevated)]"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {(canDeleteFiles || f.uploaded_by_id === user?.id) && (
                      <button
                        type="button"
                        onClick={() => setShareFile(f)}
                        aria-label={`Share ${f.name}`}
                        className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(canUploadFiles || f.uploaded_by_id === user?.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget({ type: 'file', id: f.id, name: f.name });
                          setRenameValue(f.name);
                        }}
                        aria-label={`Rename ${f.name}`}
                        className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(canDeleteFiles || (f.uploaded_by_id === user?.id && canUploadFiles)) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteFile(f)}
                        aria-label={`Delete ${f.name}`}
                        className="p-1.5 rounded-lg text-secondary hover:text-rose-400 hover:bg-[var(--bg-elevated)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* File Activity Side Panel */}
        {showActivity && (
          <aside className="surface-card rounded-xl p-4 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-primary">File Activity History</h2>
            {activities.length === 0 ? (
              <p className="text-xs text-muted">No file events yet.</p>
            ) : (
              <div className="space-y-3 max-h-[60dvh] overflow-y-auto scroll-region">
                {activities.map((a) => (
                  <div key={a.id} className="text-xs border-l-2 border-[var(--border-strong)] pl-2.5">
                    <div className="font-medium text-primary">{a.file_name}</div>
                    <div className="text-secondary">
                      {a.actor?.full_name || 'System'} · {a.details || a.action}
                    </div>
                    <div className="text-[10px] text-muted">
                      {new Date(a.created_at).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* New Folder Modal */}
      <Modal open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="Create Folder">
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <Input
            label="Folder Name"
            placeholder="e.g., Design Specs"
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewFolderOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Folder</Button>
          </div>
        </form>
      </Modal>

      {/* Rename Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title={`Rename ${renameTarget?.type === 'folder' ? 'Folder' : 'File'}`}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <Input
            label="New Name"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Name</Button>
          </div>
        </form>
      </Modal>

      {/* Sharing & Permissions Modal */}
      <Modal
        open={Boolean(shareFile)}
        onClose={() => setShareFile(null)}
        title={`Permissions · ${shareFile?.name || ''}`}
      >
        {shareFile && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="file-visibility" className="text-xs font-medium text-secondary">
                Visibility Scope
              </label>
              <select
                id="file-visibility"
                value={shareFile.visibility}
                onChange={(e) =>
                  handleVisibilityChange(shareFile, e.target.value as FileItem['visibility'])
                }
                className="w-full px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                <option value="project">Project members</option>
                <option value="workspace">Entire workspace</option>
                <option value="restricted">Restricted (explicit users only)</option>
              </select>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-secondary">Explicit User Access</div>
              {shareFile.permissions.length === 0 ? (
                <p className="text-xs text-muted">No user-specific overrides configured.</p>
              ) : (
                <div className="space-y-1.5">
                  {shareFile.permissions.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-elevated)] text-xs"
                    >
                      <span>{p.user.full_name}</span>
                      <div className="flex items-center gap-2">
                        <Badge className="capitalize">{p.access_level}</Badge>
                        <button
                          type="button"
                          onClick={() => handleRevokePerm(shareFile.id, p.user_id)}
                          className="text-rose-400 hover:underline cursor-pointer"
                        >
                          Revoke
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={handleGrantPerm}
              className="pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2"
            >
              <select
                aria-label="Select member"
                value={shareUserId}
                onChange={(e) => setShareUserId(e.target.value)}
                className="flex-1 px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                <option value="">Select member…</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user.full_name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Access level"
                value={shareLevel}
                onChange={(e) => setShareLevel(e.target.value as any)}
                className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                <option value="view">View</option>
                <option value="edit">Edit</option>
                <option value="admin">Admin</option>
              </select>
              <Button type="submit" size="sm" disabled={!shareUserId}>
                Grant
              </Button>
            </form>
          </div>
        )}
      </Modal>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        title={previewFile?.name || 'File Preview'}
        wide
      >
        {previewFile && (
          <div className="space-y-4">
            {previewFile.mime_type.startsWith('image/') ? (
              <img
                src={getFileDownloadUrl(previewFile.id, true)}
                alt={previewFile.name}
                className="max-h-[60dvh] mx-auto rounded-lg border border-[var(--border-subtle)]"
              />
            ) : previewFile.mime_type === 'application/pdf' ? (
              <iframe
                title={previewFile.name}
                src={getFileDownloadUrl(previewFile.id, true)}
                className="w-full h-[60dvh] rounded-lg border border-[var(--border-subtle)]"
              />
            ) : previewText !== null ? (
              <pre className="p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-mono text-primary overflow-x-auto max-h-[58dvh] whitespace-pre-wrap">
                {previewText}
              </pre>
            ) : (
              <p className="text-sm text-secondary py-6 text-center">
                Inline preview is not available for <code>{previewFile.mime_type}</code>. Use the
                download button below.
              </p>
            )}
            <div className="flex justify-between items-center pt-2 border-t border-[var(--border-subtle)] text-xs text-muted">
              <span>
                {previewFile.mime_type} · {formatBytes(previewFile.size_bytes)}
              </span>
              <a href={getFileDownloadUrl(previewFile.id, false)}>
                <Button size="sm">
                  <Download className="w-3.5 h-3.5" />
                  Download
                </Button>
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

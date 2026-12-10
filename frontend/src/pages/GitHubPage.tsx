import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ExternalLink,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Link2,
  RefreshCw,
  Star,
  Unlink,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { GitHubRepoDetails, GitHubStatus, LinkedRepo } from '../types';
import { Badge, Button, EmptyState, Input, SkeletonList } from '../components/ui/Primitives';

export function GitHubPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { pushToast } = useToast();

  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [linkedRepos, setLinkedRepos] = useState<LinkedRepo[]>([]);
  const [myRepos, setMyRepos] = useState<{ full_name: string; private: boolean }[]>([]);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [details, setDetails] = useState<GitHubRepoDetails | null>(null);
  const [activeTab, setActiveTab] = useState<'commits' | 'pulls' | 'issues' | 'branches'>('commits');

  const [manualRepoName, setManualRepoName] = useState('');
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);

  const loadStatusAndRepos = async () => {
    setLoading(true);
    try {
      const [st, list] = await Promise.all([
        apiFetch<GitHubStatus>('/github/status'),
        projectId
          ? apiFetch<LinkedRepo[]>(`/projects/${projectId}/github/repos`)
          : Promise.resolve([] as LinkedRepo[]),
      ]);
      setStatus(st);
      if (st.connected) {
        apiFetch<{ full_name: string; private: boolean }[]>('/github/my-repos')
          .then(setMyRepos)
          .catch(() => {});
      }
      if (projectId) {
        setLinkedRepos(list);
        if (list.length > 0 && !selectedRepoId) {
          setSelectedRepoId(list[0].id);
        }
      }
    } catch (err: any) {
      pushToast(err.message || 'Failed to load GitHub status', 'error');
    } finally {
      setLoading(false);
    }
  };

  // Handle OAuth callback if ?code=... is present
  useEffect(() => {
    const code = searchParams.get('code');
    if (code) {
      apiFetch<GitHubStatus>('/github/oauth/callback', {
        method: 'POST',
        body: JSON.stringify({ code, state: searchParams.get('state') }),
      })
        .then((st) => {
          setStatus(st);
          pushToast(`Connected GitHub as @${st.github_username}`, 'success');
          searchParams.delete('code');
          searchParams.delete('state');
          setSearchParams(searchParams, { replace: true });
          loadStatusAndRepos();
        })
        .catch((err: any) => pushToast(err.message || 'GitHub OAuth failed', 'error'));
    } else {
      loadStatusAndRepos();
    }
  }, [projectId]);

  const loadRepoDetails = async (repoId: string) => {
    setDetailsLoading(true);
    setDetailsError(null);
    try {
      const res = await apiFetch<GitHubRepoDetails>(`/github/repos/${repoId}/details`);
      setDetails(res);
    } catch (err: any) {
      setDetails(null);
      setDetailsError(err.message || 'Unable to fetch repository data from GitHub');
    } finally {
      setDetailsLoading(false);
    }
  };

  useEffect(() => {
    if (selectedRepoId) {
      loadRepoDetails(selectedRepoId);
    } else {
      setDetails(null);
    }
  }, [selectedRepoId]);

  const handleConnectOAuth = async () => {
    try {
      const res = await apiFetch<{ authorize_url: string }>('/github/oauth/authorize-url');
      window.location.href = res.authorize_url;
    } catch (err: any) {
      pushToast(err.message || 'GitHub OAuth not configured', 'error');
    }
  };

  const handleDisconnect = async () => {
    await apiFetch('/github/connection', { method: 'DELETE' });
    pushToast('Disconnected GitHub account', 'info');
    loadStatusAndRepos();
  };

  const handleLinkRepo = async (fullName: string) => {
    if (!projectId || !fullName.includes('/')) {
      pushToast('Enter repository as owner/repo (e.g., fastapi/fastapi)', 'error');
      return;
    }
    setLinking(true);
    try {
      const created = await apiFetch<LinkedRepo>(`/projects/${projectId}/github/repos`, {
        method: 'POST',
        body: JSON.stringify({ full_name: fullName.trim() }),
      });
      setLinkedRepos((prev) => [created, ...prev]);
      setSelectedRepoId(created.id);
      setManualRepoName('');
      pushToast(`Linked ${created.full_name}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not link repository', 'error');
    } finally {
      setLinking(false);
    }
  };

  const handleUnlink = async (repoId: string) => {
    if (!projectId) return;
    await apiFetch(`/projects/${projectId}/github/repos/${repoId}`, { method: 'DELETE' });
    const remaining = linkedRepos.filter((r) => r.id !== repoId);
    setLinkedRepos(remaining);
    setSelectedRepoId(remaining[0]?.id || null);
    pushToast('Repository unlinked', 'info');
  };

  if (loading) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <SkeletonList rows={4} />
      </div>
    );
  }

  return (
    <div className="p-5 md:p-7 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <div className="kicker mb-1">Version Control</div>
          <h1 className="text-xl font-semibold tracking-tight text-primary">GitHub Integration</h1>
          <p className="text-xs text-secondary mt-0.5">
            OAuth tokens are encrypted server-side and never exposed to browser storage.
          </p>
        </div>

        {status?.connected ? (
          <div className="flex items-center gap-3">
            <Badge tone="success">Connected as @{status.github_username}</Badge>
            <Button variant="secondary" size="sm" onClick={handleDisconnect}>
              Disconnect
            </Button>
          </div>
        ) : (
          <Button size="sm" onClick={handleConnectOAuth} disabled={!status?.oauth_configured}>
            <GitBranch className="w-3.5 h-3.5" />
            Connect GitHub Account
          </Button>
        )}
      </div>

      {/* Setup Banner when OAuth env vars are missing */}
      {!status?.oauth_configured && !status?.connected && (
        <div className="surface-card rounded-[3px] p-4 border-l-2 border-l-[var(--warning)] space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-primary">
            <AlertCircle className="w-3.5 h-3.5 text-[var(--warning)]" />
            GitHub OAuth Setup Required for Private Repositories
          </div>
          <p className="text-xs text-secondary leading-relaxed">
            {status?.setup_instructions} Required environment variables in <code>.env</code>:
          </p>
          <pre className="p-2.5 rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] font-mono text-secondary overflow-x-auto">
            GITHUB_CLIENT_ID=your_oauth_app_client_id{'\n'}
            GITHUB_CLIENT_SECRET=your_oauth_app_client_secret{'\n'}
            GITHUB_REDIRECT_URI={window.location.origin}/github/callback
          </pre>
        </div>
      )}

      {/* Link Repository Form */}
      {projectId && (
        <div className="surface-card rounded-[3px] p-4 space-y-3">
          <h2 className="kicker">Link Repository</h2>
          <div className="flex flex-col sm:flex-row gap-2.5">
            {myRepos.length > 0 && (
              <select
                aria-label="Select from your GitHub repositories"
                onChange={(e) => {
                  if (e.target.value) handleLinkRepo(e.target.value);
                }}
                defaultValue=""
                className="sm:w-64 px-3 py-2 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                <option value="">Pick from your GitHub repos…</option>
                {myRepos.map((r) => (
                  <option key={r.full_name} value={r.full_name}>
                    {r.full_name} {r.private ? '(private)' : ''}
                  </option>
                ))}
              </select>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleLinkRepo(manualRepoName);
              }}
              className="flex-1 flex gap-2"
            >
              <div className="flex-1">
                <Input
                  placeholder="Enter owner/repo (e.g., tiangolo/fastapi)"
                  aria-label="Repository owner slash name"
                  value={manualRepoName}
                  onChange={(e) => setManualRepoName(e.target.value)}
                />
              </div>
              <Button type="submit" size="sm" loading={linking}>
                <Link2 className="w-3.5 h-3.5" />
                Link Repo
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Linked Repos + Inspector */}
      {linkedRepos.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="w-4 h-4" />}
          title="No repositories linked yet"
          description="Link any public GitHub repository (like fastapi/fastapi) or connect your GitHub OAuth app to browse private repositories."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Linked Repo Selector */}
          <div className="space-y-2">
            <h2 className="kicker px-1">Linked Repositories</h2>
            {linkedRepos.map((r) => (
              <div
                key={r.id}
                className={`p-3 rounded-[3px] border transition-colors ${
                  selectedRepoId === r.id
                    ? 'bg-[var(--bg-active)] border-[var(--accent)]'
                    : 'surface-card hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedRepoId(r.id)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-primary truncate">{r.full_name}</div>
                    <div className="text-[10px] font-mono text-muted mt-0.5">
                      branch: {r.default_branch}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUnlink(r.id)}
                    aria-label={`Unlink ${r.full_name}`}
                    className="p-1 rounded-[2px] text-muted hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Live Repo Inspector */}
          <div className="lg:col-span-3 space-y-4">
            {detailsLoading && <SkeletonList rows={4} />}
            {detailsError && (
              <div className="p-4 rounded-[3px] border border-[var(--danger)] text-xs text-[var(--danger)]">
                {detailsError}
              </div>
            )}

            {details && !detailsLoading && (
              <div className="surface-card rounded-[3px] overflow-hidden">
                <div className="p-4 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-primary">
                        {details.repository.full_name}
                      </h2>
                      {details.repository.language && (
                        <Badge tone="accent">{details.repository.language}</Badge>
                      )}
                    </div>
                    <p className="text-xs text-secondary mt-1">
                      {details.repository.description || 'No description'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <Badge>
                      <Star className="w-3 h-3" /> {details.repository.stars}
                    </Badge>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => selectedRepoId && loadRepoDetails(selectedRepoId)}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Sync
                    </Button>
                    <a
                      href={details.repository.html_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex"
                    >
                      <Button variant="secondary" size="sm">
                        <ExternalLink className="w-3.5 h-3.5" />
                        GitHub
                      </Button>
                    </a>
                  </div>
                </div>

                {/* Tabs */}
                <div className="flex border-b border-[var(--border-subtle)] px-4 gap-4 text-xs">
                  {(
                    [
                      ['commits', `Commits (${details.commits.length})`],
                      ['pulls', `Pull Requests (${details.pull_requests.length})`],
                      ['issues', `Issues (${details.issues.length})`],
                      ['branches', `Branches (${details.branches.length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setActiveTab(key)}
                      className={`py-2.5 border-b-2 font-medium cursor-pointer ${
                        activeTab === key
                          ? 'border-[var(--accent)] text-primary'
                          : 'border-transparent text-secondary hover:text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="divide-y divide-[var(--border-subtle)] max-h-[55dvh] overflow-y-auto scroll-region">
                  {activeTab === 'commits' &&
                    details.commits.map((c) => (
                      <a
                        key={c.sha}
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <GitCommit className="w-4 h-4 text-[var(--accent)] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-primary truncate">
                              {c.message}
                            </div>
                            <div className="text-[11px] text-muted">
                              {c.author} · {new Date(c.date).toLocaleDateString()}
                            </div>
                          </div>
                        </div>
                        <code className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] text-secondary">
                          {c.sha}
                        </code>
                      </a>
                    ))}

                  {activeTab === 'pulls' &&
                    (details.pull_requests.length === 0 ? (
                      <p className="p-6 text-xs text-muted text-center">No pull requests found.</p>
                    ) : (
                      details.pull_requests.map((pr) => (
                        <a
                          key={pr.number}
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GitPullRequest className="w-4 h-4 text-emerald-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-primary truncate">
                                #{pr.number} {pr.title}
                              </div>
                              <div className="text-[11px] text-muted">
                                {pr.author} · {pr.head} → {pr.base}
                              </div>
                            </div>
                          </div>
                          <Badge
                            tone={
                              pr.state === 'open'
                                ? 'success'
                                : pr.state === 'merged'
                                ? 'accent'
                                : 'neutral'
                            }
                            className="capitalize"
                          >
                            {pr.state}
                          </Badge>
                        </a>
                      ))
                    ))}

                  {activeTab === 'issues' &&
                    (details.issues.length === 0 ? (
                      <p className="p-6 text-xs text-muted text-center">No issues found.</p>
                    ) : (
                      details.issues.map((iss) => (
                        <a
                          key={iss.number}
                          href={iss.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-hover)]/50"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-primary truncate">
                              #{iss.number} {iss.title}
                            </div>
                            <div className="text-[11px] text-muted">
                              Opened by {iss.author}
                            </div>
                          </div>
                          <Badge tone={iss.state === 'open' ? 'success' : 'neutral'}>
                            {iss.state}
                          </Badge>
                        </a>
                      ))
                    ))}

                  {activeTab === 'branches' &&
                    details.branches.map((b) => (
                      <div
                        key={b.name}
                        className="flex items-center justify-between px-4 py-3 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <GitBranch className="w-3.5 h-3.5 text-muted" />
                          <span className="font-mono text-primary">{b.name}</span>
                          {b.protected && <Badge tone="warning">protected</Badge>}
                        </div>
                        <code className="text-[11px] text-muted">{b.sha}</code>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

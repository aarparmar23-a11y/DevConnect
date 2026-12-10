import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl, uploadWithProgress } from '../../api/client';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { UserProfile, UsernameAvailability } from '../../types';
import { Avatar, Button, Input, Modal, Textarea } from '../ui/Primitives';

interface EditProfileModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  onSaved: (updated: UserProfile) => void;
}

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const USERNAME_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;

export function EditProfileModal({ open, onClose, user, onSaved }: EditProfileModalProps) {
  const { refreshUser, updateLocalUser } = useAuth();
  const { pushToast } = useToast();

  const [fullName, setFullName] = useState(user.full_name || '');
  const [username, setUsername] = useState(user.username || '');
  const [roleTitle, setRoleTitle] = useState(user.role_title || '');
  const [department, setDepartment] = useState(user.department || '');
  const [location, setLocation] = useState(user.location || '');
  const [statusText, setStatusText] = useState(user.status_text || '');
  const [bio, setBio] = useState(user.bio || '');
  const [showEmail, setShowEmail] = useState(Boolean(user.show_email));

  const [avatarUrl, setAvatarUrl] = useState<string | null>(user.avatar_url || null);
  const [coverUrl, setCoverUrl] = useState<string | null>(user.cover_url || null);
  const [avatarProgress, setAvatarProgress] = useState<number | null>(null);
  const [coverProgress, setCoverProgress] = useState<number | null>(null);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [removingCover, setRemovingCover] = useState(false);

  const [usernameCheck, setUsernameCheck] = useState<UsernameAvailability | null>(null);
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);
  const showEmailId = useId();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setFullName(user.full_name || '');
      setUsername(user.username || '');
      setRoleTitle(user.role_title || '');
      setDepartment(user.department || '');
      setLocation(user.location || '');
      setStatusText(user.status_text || '');
      setBio(user.bio || '');
      setShowEmail(Boolean(user.show_email));
      setAvatarUrl(user.avatar_url || null);
      setCoverUrl(user.cover_url || null);
      setAvatarProgress(null);
      setCoverProgress(null);
      setError(null);
      setUsernameCheck(null);
    }
    wasOpenRef.current = open;
  }, [open, user]);

  useEffect(() => {
    if (!open) return;
    const clean = username.trim().toLowerCase();
    if (!clean) {
      setUsernameCheck(null);
      return;
    }
    if (!USERNAME_REGEX.test(clean)) {
      setUsernameCheck({
        username: clean,
        available: false,
        message: 'Use 2–64 letters, numbers, underscores, or hyphens.',
      });
      return;
    }
    if (clean === user.username.toLowerCase()) {
      setUsernameCheck(null);
      return;
    }

    let cancelled = false;
    setCheckingUsername(true);
    const timer = window.setTimeout(() => {
      apiFetch<UsernameAvailability>(`/users/check-username?username=${encodeURIComponent(clean)}`)
        .then((res) => {
          if (!cancelled) setUsernameCheck(res);
        })
        .catch(() => {
          if (!cancelled) setUsernameCheck(null);
        })
        .finally(() => {
          if (!cancelled) setCheckingUsername(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [username, open, user.username]);

  const validateImageFile = (file: File, maxMb: number): string | null => {
    if (!ALLOWED_TYPES.has(file.type)) {
      return 'Please select a PNG, JPG, WEBP, or GIF image.';
    }
    if (file.size > maxMb * 1024 * 1024) {
      return `Image must be smaller than ${maxMb} MB.`;
    }
    return null;
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const invalid = validateImageFile(file, 5);
    if (invalid) {
      setError(invalid);
      return;
    }

    setError(null);
    setAvatarProgress(0);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const updated = await uploadWithProgress<UserProfile>(
        '/users/me/avatar',
        formData,
        (pct) => setAvatarProgress(pct)
      );
      setAvatarUrl(updated.avatar_url || null);
      updateLocalUser({ avatar_url: updated.avatar_url });
      await refreshUser();
      onSaved(updated);
      pushToast('Profile picture updated', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to upload profile picture';
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setAvatarProgress(null);
    }
  };

  const handleRemoveAvatar = async () => {
    setError(null);
    setRemovingAvatar(true);
    try {
      const updated = await apiFetch<UserProfile>('/users/me/avatar', { method: 'DELETE' });
      setAvatarUrl(null);
      updateLocalUser({ avatar_url: null });
      await refreshUser();
      onSaved(updated);
      pushToast('Profile picture removed', 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to remove profile picture';
      setError(msg);
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleCoverSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const invalid = validateImageFile(file, 8);
    if (invalid) {
      setError(invalid);
      return;
    }

    setError(null);
    setCoverProgress(0);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const updated = await uploadWithProgress<UserProfile>(
        '/users/me/cover',
        formData,
        (pct) => setCoverProgress(pct)
      );
      setCoverUrl(updated.cover_url || null);
      updateLocalUser({ cover_url: updated.cover_url });
      await refreshUser();
      onSaved(updated);
      pushToast('Cover image updated', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to upload cover image';
      setError(msg);
      pushToast(msg, 'error');
    } finally {
      setCoverProgress(null);
    }
  };

  const handleRemoveCover = async () => {
    setError(null);
    setRemovingCover(true);
    try {
      const updated = await apiFetch<UserProfile>('/users/me/cover', { method: 'DELETE' });
      setCoverUrl(null);
      updateLocalUser({ cover_url: null });
      await refreshUser();
      onSaved(updated);
      pushToast('Cover image removed', 'info');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to remove cover image';
      setError(msg);
    } finally {
      setRemovingCover(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = fullName.trim();
    const cleanUsername = username.trim().toLowerCase();

    if (!cleanName) {
      setError('Display name is required.');
      return;
    }
    if (!USERNAME_REGEX.test(cleanUsername)) {
      setError('Username must be 2–64 characters using letters, numbers, underscores, or hyphens.');
      return;
    }
    if (usernameCheck && !usernameCheck.available) {
      setError(usernameCheck.message);
      return;
    }

    setSaving(true);
    try {
      const updated = await apiFetch<UserProfile>('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: cleanName,
          username: cleanUsername,
          role_title: roleTitle.trim(),
          department: department.trim(),
          location: location.trim(),
          status_text: statusText.trim(),
          bio: bio.trim(),
          show_email: showEmail,
        }),
      });
      updateLocalUser(updated);
      await refreshUser();
      onSaved(updated);
      pushToast('Profile saved', 'success');
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save profile changes';
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  const resolvedCover = resolveMediaUrl(coverUrl);
  const isUploading = avatarProgress !== null || coverProgress !== null;

  return (
    <Modal open={open} onClose={onClose} title="Edit Profile" wide>
      <form onSubmit={handleSubmit} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-lg border border-rose-500/35 bg-rose-500/10 text-xs text-rose-300"
          >
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Cover & Avatar Media Section */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden">
          <div className="relative h-28 bg-[var(--bg-elevated)] hero-grid-bg overflow-hidden">
            {resolvedCover && (
              <img
                src={resolvedCover}
                alt="Profile cover preview"
                className="w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
            <div className="absolute top-2.5 right-2.5 flex items-center gap-2">
              <input
                ref={coverInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleCoverSelected}
                className="visually-hidden"
                aria-label="Upload cover image"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={coverProgress !== null}
                onClick={() => coverInputRef.current?.click()}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                {coverUrl ? 'Change Cover' : 'Add Cover'}
              </Button>
              {coverUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={removingCover}
                  onClick={handleRemoveCover}
                  aria-label="Remove cover image"
                  className="bg-black/50 text-white hover:bg-black/75"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
            {coverProgress !== null && (
              <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{ width: `${coverProgress}%` }}
                />
              </div>
            )}
          </div>

          <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="relative -mt-9">
                <Avatar
                  name={fullName || user.full_name}
                  avatarUrl={avatarUrl}
                  size="lg"
                  className="ring-4 ring-[var(--bg-canvas)] rounded-full"
                />
              </div>
              <div>
                <div className="text-xs font-medium text-primary">Profile Picture</div>
                <div className="text-[11px] text-muted">
                  PNG, JPG, WEBP, or GIF · Max 5 MB
                </div>
                {avatarProgress !== null && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="w-28 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-150"
                        style={{ width: `${avatarProgress}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono text-secondary tabular-nums">
                      {avatarProgress}%
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleAvatarSelected}
                className="visually-hidden"
                aria-label="Upload profile picture"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={avatarProgress !== null}
                onClick={() => avatarInputRef.current?.click()}
              >
                {avatarProgress !== null ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : avatarUrl ? (
                  <Camera className="w-3.5 h-3.5" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {avatarProgress !== null
                  ? 'Uploading…'
                  : avatarUrl
                    ? 'Replace Photo'
                    : 'Upload Photo'}
              </Button>
              {avatarUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={removingAvatar}
                  onClick={handleRemoveAvatar}
                  className="text-rose-400 hover:text-rose-300"
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Identity & Role Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <Input
            label="Display Name"
            placeholder="Alex Rivera"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            maxLength={120}
            required
          />

          <div className="flex flex-col gap-1.5">
            <Input
              label="Username"
              placeholder="alexrivera"
              value={username}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={64}
              error={usernameCheck && !usernameCheck.available ? usernameCheck.message : undefined}
              required
            />
            {checkingUsername && (
              <span className="text-[11px] font-mono text-muted">Checking availability…</span>
            )}
            {!checkingUsername && usernameCheck && usernameCheck.available && (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--success)]">
                <Check className="w-3 h-3" />
                {usernameCheck.message}
              </span>
            )}
          </div>

          <Input
            label="Designation / Job Title"
            placeholder="e.g., Staff Systems Engineer"
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            maxLength={100}
          />

          <Input
            label="Department"
            placeholder="e.g., Platform Infrastructure"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            maxLength={100}
          />

          <Input
            label="Location (optional)"
            placeholder="e.g., San Francisco, CA"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={120}
          />

          <Input
            label="Status Message"
            placeholder="e.g., Shipping v2.4"
            value={statusText}
            onChange={(e) => setStatusText(e.target.value)}
            maxLength={140}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Textarea
            label="Bio"
            rows={3}
            maxLength={1000}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Share what you focus on across OUTPOST workspaces..."
          />
          <div className="text-[11px] font-mono text-muted text-right tabular-nums">
            {bio.length}/1000
          </div>
        </div>

        {/* Email Privacy Toggle */}
        <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] flex items-start gap-3">
          <input
            id={showEmailId}
            type="checkbox"
            checked={showEmail}
            onChange={(e) => setShowEmail(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer"
          />
          <label htmlFor={showEmailId} className="cursor-pointer space-y-0.5">
            <div className="text-xs font-medium text-primary">
              Display email address on public profile
            </div>
            <p className="text-[11px] text-secondary">
              By default, your email ({user.email}) is kept private and hidden from other users.
            </p>
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={saving}
            disabled={isUploading || (usernameCheck !== null && !usernameCheck.available)}
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>
  );
}

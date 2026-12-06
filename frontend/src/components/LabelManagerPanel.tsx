import React, { useState } from 'react';
import { Check, Edit3, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { TaskLabel } from '../types';
import { Button, Input } from './ui/Primitives';

export const LABEL_PRESET_COLORS = [
  '#7c3aed',
  '#6366f1',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#64748b',
];

interface LabelManagerPanelProps {
  projectId: string;
  labels: TaskLabel[];
  canManageLabels: boolean;
  onLabelsChange: React.Dispatch<React.SetStateAction<TaskLabel[]>>;
  onLabelRenamed?: (updated: TaskLabel, oldName: string) => void;
  onLabelDeleted?: (deleted: TaskLabel) => void;
}

export function LabelManagerPanel({
  projectId,
  labels,
  canManageLabels,
  onLabelsChange,
  onLabelRenamed,
  onLabelDeleted,
}: LabelManagerPanelProps) {
  const { pushToast } = useToast();
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState('#7c3aed');
  const [creating, setCreating] = useState(false);

  const [editingLabel, setEditingLabel] = useState<TaskLabel | null>(null);
  const [editLabelName, setEditLabelName] = useState('');
  const [editLabelColor, setEditLabelColor] = useState('#7c3aed');
  const [savingEdit, setSavingEdit] = useState(false);

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabelName.trim();
    if (!projectId || !trimmed) return;
    setCreating(true);
    try {
      const created = await apiFetch<TaskLabel>(`/projects/${projectId}/labels`, {
        method: 'POST',
        body: JSON.stringify({ name: trimmed, color: newLabelColor }),
      });
      onLabelsChange((prev) =>
        prev.some((l) => l.id === created.id) ? prev : [...prev, created]
      );
      setNewLabelName('');
      pushToast(`Label '${created.name}' created`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create label', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveLabelEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editLabelName.trim();
    if (!editingLabel || !trimmed) return;
    const oldName = editingLabel.name;
    setSavingEdit(true);
    try {
      const updated = await apiFetch<TaskLabel>(`/labels/${editingLabel.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed, color: editLabelColor }),
      });
      onLabelsChange((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      onLabelRenamed?.(updated, oldName);
      setEditingLabel(null);
      pushToast('Label updated across project', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update label', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteLabel = async (lb: TaskLabel) => {
    if (!window.confirm(`Delete label "${lb.name}"? It will be removed from all tasks.`)) {
      return;
    }
    try {
      await apiFetch(`/labels/${lb.id}`, { method: 'DELETE' });
      onLabelsChange((prev) => prev.filter((l) => l.id !== lb.id));
      onLabelDeleted?.(lb);
      pushToast(`Label '${lb.name}' deleted`, 'info');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete label', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {canManageLabels && (
        <form
          onSubmit={handleCreateLabel}
          className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-3"
        >
          <div className="text-xs font-semibold text-primary">Create Project Label</div>
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <Input
                label="Label Name"
                placeholder="e.g., High Priority, Security, UI Polish..."
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                required
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                {LABEL_PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setNewLabelColor(hex)}
                    aria-label={`Select color ${hex}`}
                    className={`w-6 h-6 rounded-full cursor-pointer border-2 ${
                      newLabelColor === hex ? 'border-white scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <input
                type="color"
                aria-label="Custom label color"
                value={newLabelColor}
                onChange={(e) => setNewLabelColor(e.target.value)}
                className="w-8 h-8 rounded cursor-pointer bg-transparent border-0"
              />
            </div>
            <Button type="submit" size="sm" loading={creating}>
              <Plus className="w-3.5 h-3.5" />
              Add Label
            </Button>
          </div>
        </form>
      )}

      <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden">
        {labels.map((lb) =>
          editingLabel?.id === lb.id ? (
            <form
              key={lb.id}
              onSubmit={handleSaveLabelEdit}
              className="p-3 flex flex-wrap items-center gap-2 bg-[var(--bg-elevated)]"
            >
              <input
                type="color"
                aria-label="Edit label color"
                value={editLabelColor}
                onChange={(e) => setEditLabelColor(e.target.value)}
                className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
              />
              <input
                value={editLabelName}
                onChange={(e) => setEditLabelName(e.target.value)}
                aria-label="Edit label name"
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                required
              />
              <Button type="submit" size="sm" loading={savingEdit}>
                <Check className="w-3.5 h-3.5" />
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setEditingLabel(null)}>
                Cancel
              </Button>
            </form>
          ) : (
            <div key={lb.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <span
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border"
                style={{
                  borderColor: `${lb.color}55`,
                  backgroundColor: `${lb.color}18`,
                  color: lb.color,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: lb.color }}
                />
                {lb.name}
              </span>
              {canManageLabels && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLabel(lb);
                      setEditLabelName(lb.name);
                      setEditLabelColor(lb.color);
                    }}
                    aria-label={`Edit label ${lb.name}`}
                    className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteLabel(lb)}
                    aria-label={`Delete label ${lb.name}`}
                    className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )
        )}
        {labels.length === 0 && (
          <div className="p-4 text-xs text-muted">
            No custom labels yet.{canManageLabels ? ' Add one above to organize tasks.' : ''}
          </div>
        )}
      </div>
    </div>
  );
}

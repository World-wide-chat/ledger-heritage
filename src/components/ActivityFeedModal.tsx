import React, { useEffect, useMemo } from 'react';
import {
  Activity,
  Dna,
  MessageSquare,
  Package,
  UserRound,
  X,
} from 'lucide-react';
import type { ActivityLogEntry, Person } from '../types';

interface ActivityFeedModalProps {
  activities: ActivityLogEntry[];
  people: Person[];
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
}

function formatRelativeTime(createdAt: unknown): string {
  let ms = 0;
  if (createdAt && typeof createdAt === 'object') {
    const obj = createdAt as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') ms = obj.toMillis();
    else if (typeof obj.seconds === 'number') ms = obj.seconds * 1000;
  }
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString();
}

function getActionBadge(action: string): {
  label: string;
  className: string;
  icon: React.ComponentType<{ className?: string }>;
} {
  if (action.startsWith('comment')) {
    return {
      label: 'Comment',
      className: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200',
      icon: MessageSquare,
    };
  }
  if (action.startsWith('heirloom')) {
    return {
      label: 'Heirloom',
      className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
      icon: Package,
    };
  }
  if (action.startsWith('dna')) {
    return {
      label: 'DNA Link',
      className: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200',
      icon: Dna,
    };
  }
  if (action.startsWith('task')) {
    return {
      label: 'To-Do',
      className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200',
      icon: Activity,
    };
  }
  return {
    label: 'Update',
    className: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    icon: UserRound,
  };
}

export function ActivityFeedModal({
  activities,
  people,
  onClose,
  onSelectPerson,
}: ActivityFeedModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-800 dark:text-emerald-400" />
            <h2 className="font-serif text-xl text-zinc-900 dark:text-zinc-100">
              Family Activity Feed
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {activities.length === 0 ? (
            <div className="py-12 text-center">
              <Activity className="mx-auto h-8 w-8 text-zinc-400" />
              <p className="mt-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
                No activity recorded yet
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Edits, profile comments, heirlooms, research tasks, and DNA links appear here in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {activities.map((entry) => {
                const badge = getActionBadge(entry.action);
                const Icon = badge.icon;
                const linkedPerson = entry.personId ? personMap.get(entry.personId) : undefined;
                return (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3.5 dark:border-zinc-800 dark:bg-zinc-950/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badge.className}`}
                        >
                          <Icon className="h-3 w-3" />
                          {badge.label}
                        </span>
                        <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                          {entry.actorName}
                        </span>
                      </div>
                      <span className="text-[11px] text-zinc-500">
                        {formatRelativeTime(entry.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                      {entry.summary}
                    </p>
                    {linkedPerson && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectPerson(linkedPerson.id);
                        }}
                        className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline dark:text-emerald-400"
                      >
                        <UserRound className="h-3 w-3" />
                        Open {linkedPerson.firstName} {linkedPerson.lastName} →
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Circle,
  ClipboardList,
  Link2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type Citation,
  type Person,
  type ResearchTask,
  type TaskPriority,
  type TaskStatus,
} from '../types';

interface GlobalTasksViewProps {
  treeId: string;
  userId: string;
  userName: string;
  people: Person[];
  tasks: ResearchTask[];
  citations: Citation[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const PRIORITY_STYLES: Record<TaskPriority, string> = {
  high: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200',
  medium: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
  low: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function GlobalTasksView({
  treeId,
  userId,
  people,
  tasks,
  citations,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}: GlobalTasksViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | TaskStatus>('open');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [personFilter, setPersonFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [newPersonId, setNewPersonId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const personMap = useMemo(() => {
    const map = new Map<string, Person>();
    people.forEach((p) => map.set(p.id, p));
    return map;
  }, [people]);

  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const counts = useMemo(() => {
    const open = tasks.filter((t) => t.status === 'open').length;
    const done = tasks.filter((t) => t.status === 'done').length;
    const highOpen = tasks.filter((t) => t.status === 'open' && t.priority === 'high').length;
    return { total: tasks.length, open, done, highOpen };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks
      .filter((t) => {
        if (statusFilter !== 'all' && t.status !== statusFilter) return false;
        if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
        if (personFilter !== 'all' && t.personId !== personFilter) return false;
        if (q) {
          const p = personMap.get(t.personId);
          const pName = p ? `${p.firstName} ${p.lastName}`.toLowerCase() : '';
          if (
            !t.title.toLowerCase().includes(q) &&
            !(t.notes || '').toLowerCase().includes(q) &&
            !pName.includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      });
  }, [tasks, statusFilter, priorityFilter, personFilter, searchQuery, personMap]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedTitle = newTitle.trim();
    const targetPersonId = newPersonId || sortedPeople[0]?.id;
    if (!targetPersonId || !trimmedTitle) {
      setErrorMsg('Choose a relative and enter a task description.');
      return;
    }
    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'tasks'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId: targetPersonId,
        title: trimmedTitle.slice(0, MAX_LENGTHS.taskTitle),
        priority: newPriority,
        status: 'open' as TaskStatus,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (newNotes.trim()) {
        payload.notes = newNotes.trim().slice(0, MAX_LENGTHS.taskNotes);
      }
      await setDoc(ref, payload);
      const p = personMap.get(targetPersonId);
      onLogActivity?.(
        'task_added',
        `Added research task "${trimmedTitle.slice(0, 80)}"${p ? ` for ${p.firstName} ${p.lastName}` : ''}`,
        targetPersonId
      );
      setNewTitle('');
      setNewNotes('');
      setNewPriority('medium');
      setShowAdd(false);
    } catch (err) {
      setErrorMsg('Could not save task. Please try again.');
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/tasks`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (task: ResearchTask) => {
    if (!canEdit) return;
    const nextStatus: TaskStatus = task.status === 'open' ? 'done' : 'open';
    try {
      await updateDoc(doc(db, 'trees', treeId, 'tasks', task.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.(
        nextStatus === 'done' ? 'task_completed' : 'task_reopened',
        `${nextStatus === 'done' ? 'Completed' : 'Reopened'} task "${task.title.slice(0, 80)}"`,
        task.personId
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/tasks/${task.id}`);
    }
  };

  const handleLinkCitation = async (task: ResearchTask, citationId: string) => {
    if (!canEdit) return;
    try {
      await updateDoc(doc(db, 'trees', treeId, 'tasks', task.id), {
        linkedCitationId: citationId || '',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/tasks/${task.id}`);
    }
  };

  const handleDeleteTask = async (task: ResearchTask) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'tasks', task.id));
      setConfirmDeleteId(null);
      onLogActivity?.(
        'task_deleted',
        `Removed task "${task.title.slice(0, 80)}"`,
        task.personId
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/tasks/${task.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Global Research To-Do Board
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Track brick walls, missing certificates, and follow-up leads across your entire family tree.
          </p>
        </div>
        {canEdit && sortedPeople.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setShowAdd((prev) => !prev);
              if (!newPersonId && sortedPeople[0]) setNewPersonId(sortedPeople[0].id);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-emerald-800 dark:bg-emerald-700 dark:hover:bg-emerald-600"
          >
            <Plus className="h-4 w-4" />
            Add Research Task
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Total Tasks', value: counts.total, tone: 'text-zinc-900 dark:text-zinc-100' },
          { label: 'Open', value: counts.open, tone: 'text-emerald-800 dark:text-emerald-300' },
          { label: 'High Priority Open', value: counts.highOpen, tone: 'text-rose-700 dark:text-rose-300' },
          { label: 'Completed', value: counts.done, tone: 'text-zinc-600 dark:text-zinc-400' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              {stat.label}
            </div>
            <div className={`mt-1 font-serif text-2xl tabular-nums ${stat.tone}`}>{stat.value}</div>
          </div>
        ))}
      </div>

      {showAdd && canEdit && (
        <form
          onSubmit={handleCreateTask}
          className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Relative
              </label>
              <select
                value={newPersonId}
                onChange={(e) => setNewPersonId(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {sortedPeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Priority
              </label>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Task Title
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                maxLength={MAX_LENGTHS.taskTitle}
                placeholder="e.g., Order 1912 birth certificate from Cook County Clerk"
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Notes (optional)
              </label>
              <textarea
                rows={2}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                maxLength={MAX_LENGTHS.taskNotes}
                placeholder="Archive call number, microfilm reel, or clues to verify..."
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>
          {errorMsg && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-white dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-emerald-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 dark:bg-emerald-700"
            >
              {saving ? 'Saving…' : 'Save Task'}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tasks, notes, or relative…"
            className="w-full rounded-lg border border-zinc-200 bg-zinc-50 py-1.5 pl-8 pr-3 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | TaskStatus)}
          className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
        >
          <option value="open">Open Only</option>
          <option value="done">Completed Only</option>
          <option value="all">All Statuses</option>
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'all' | TaskPriority)}
          className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
        >
          <option value="all">All Priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          value={personFilter}
          onChange={(e) => setPersonFilter(e.target.value)}
          className="max-w-[180px] rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
        >
          <option value="all">All Relatives</option>
          {sortedPeople.map((p) => (
            <option key={p.id} value={p.id}>
              {p.firstName} {p.lastName}
            </option>
          ))}
        </select>
      </div>

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <ClipboardList className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No matching research tasks
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            {tasks.length === 0
              ? 'Add your first brick wall or record lookup here, or inside any relative’s To-Do tab.'
              : 'Try broadening your status, priority, or relative filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredTasks.map((task) => {
            const person = personMap.get(task.personId);
            const personCitations = citations.filter((c) => c.personId === task.personId);
            const linkedCitation = citations.find((c) => c.id === task.linkedCitationId);
            return (
              <div
                key={task.id}
                className={`rounded-xl border border-zinc-200 bg-white p-4 transition-colors dark:border-zinc-800 dark:bg-zinc-900 ${
                  task.status === 'done' ? 'opacity-70' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => handleToggleStatus(task)}
                    aria-label={task.status === 'open' ? 'Mark task done' : 'Reopen task'}
                    className="mt-0.5 shrink-0 text-zinc-400 hover:text-emerald-700 disabled:cursor-default dark:hover:text-emerald-400"
                  >
                    {task.status === 'done' ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-sm font-medium text-zinc-900 dark:text-zinc-100 ${
                          task.status === 'done' ? 'line-through' : ''
                        }`}
                      >
                        {task.title}
                      </span>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          PRIORITY_STYLES[task.priority]
                        }`}
                      >
                        {task.priority}
                      </span>
                    </div>
                    {task.notes && (
                      <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">
                        {task.notes}
                      </p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-3">
                      {person && (
                        <button
                          type="button"
                          onClick={() => onSelectPersonInTree(person.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:border-emerald-400 hover:text-emerald-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:text-emerald-300"
                        >
                          <UserRound className="h-3 w-3" />
                          {person.firstName} {person.lastName}
                        </button>
                      )}
                      {onOpenDeepSearch && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenDeepSearch({
                              title: `Deep Search Task: ${task.title.slice(0, 60)}`,
                              firstName: person?.firstName || '',
                              lastName: person?.lastName || '',
                              birthYear: person?.birthDate?.slice(0, 4) || '',
                              birthPlace: person?.birthPlace || '',
                              deathYear: person?.deathDate?.slice(0, 4) || '',
                              deathPlace: person?.deathPlace || '',
                              query: person
                                ? `${person.firstName} ${person.lastName} ${task.title}`.trim()
                                : task.title,
                              extraContext: task.notes || '',
                              personId: person?.id,
                              category: 'all',
                              deepMode: true,
                              autoRun: true,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-900/40 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          Deep Search
                        </button>
                      )}
                      {canEdit && personCitations.length > 0 ? (
                        <label className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                          <Link2 className="h-3 w-3" />
                          <select
                            value={task.linkedCitationId || ''}
                            onChange={(e) => handleLinkCitation(task, e.target.value)}
                            className="rounded border border-zinc-200 bg-transparent px-1.5 py-0.5 text-[11px] text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                          >
                            <option value="">Link citation…</option>
                            {personCitations.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title.slice(0, 40)}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : linkedCitation ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                          <Link2 className="h-3 w-3" />
                          {linkedCitation.title}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="shrink-0">
                      {confirmDeleteId === task.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(task)}
                            className="rounded bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-zinc-300 px-2 py-1 text-[11px] text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(task.id)}
                          aria-label="Delete task"
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

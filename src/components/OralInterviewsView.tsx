import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Loader2,
  MessageSquareQuote,
  Plus,
  Trash2,
  User,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_LENGTHS,
  type InterviewCategory,
  type OralInterview,
  type Person,
} from '../types';

interface OralInterviewsViewProps {
  treeId: string;
  userId: string;
  userName: string;
  people: Person[];
  interviews: OralInterview[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const CATEGORIES: Array<{ id: InterviewCategory; label: string }> = [
  { id: 'childhood', label: 'Childhood & Home' },
  { id: 'family_lore', label: 'Family Lore' },
  { id: 'traditions', label: 'Traditions & Food' },
  { id: 'work_life', label: 'Work & Daily Life' },
  { id: 'wisdom', label: 'Advice & Wisdom' },
  { id: 'other', label: 'Other' },
];

const CURATED_PROMPTS: Record<InterviewCategory, string[]> = {
  childhood: [
    'What is your earliest clear memory of the home you grew up in?',
    'What games, radio shows, or outdoor adventures filled your weekends?',
    'Who was the strictest and who was the funniest adult in your childhood?',
  ],
  family_lore: [
    'What is the most unforgettable story someone told you about your grandparents?',
    'How did your parents or grandparents first meet?',
    'Is there a family mystery or rumor you always wanted solved?',
  ],
  traditions: [
    'Which holiday dish or recipe always meant everyone was coming home?',
    'What songs, sayings, or blessings do you still remember from elders?',
    'What annual custom would you most love younger generations to keep alive?',
  ],
  work_life: [
    'What was your very first job and what did you spend your first paycheck on?',
    'What historical event felt the most life-changing when you lived through it?',
    'How did everyday life feel different before smartphones or modern conveniences?',
  ],
  wisdom: [
    'What lesson took you the longest to learn?',
    'What are you proudest of when you look back over the years?',
    'If great-grandchildren read this 50 years from now, what do you want them to know?',
  ],
  other: [
    'What favorite photograph deserves its full story written down?',
  ],
};

function makeId(prefix: string): string {
  return `${prefix}_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const OralInterviewsView: React.FC<OralInterviewsViewProps> = ({
  treeId,
  userId,
  userName,
  people,
  interviews,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [filterPersonId, setFilterPersonId] = useState<string>('all');
  const [filterCategory, setFilterCategory] = useState<'all' | InterviewCategory>('all');
  const [showForm, setShowForm] = useState(false);

  const [personId, setPersonId] = useState<string>(people.find((p) => p.isLiving)?.id || people[0]?.id || '');
  const [category, setCategory] = useState<InterviewCategory>('childhood');
  const [question, setQuestion] = useState(CURATED_PROMPTS.childhood[0]);
  const [answer, setAnswer] = useState('');
  const [interviewDate, setInterviewDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [interviewerName, setInterviewerName] = useState(userName || '');
  const [appendToBio, setAppendToBio] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const filtered = useMemo(() => {
    return interviews
      .filter((item) => (filterPersonId === 'all' ? true : item.personId === filterPersonId))
      .filter((item) => (filterCategory === 'all' ? true : item.promptCategory === filterCategory))
      .sort((a, b) => (b.interviewDate || '').localeCompare(a.interviewDate || ''));
  }, [interviews, filterPersonId, filterCategory]);

  const handleUsePrompt = (cat: InterviewCategory, prompt: string) => {
    setCategory(cat);
    setQuestion(prompt);
    setShowForm(true);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    if (!personId) {
      setErrorMsg('Please choose a family member.');
      return;
    }
    const cleanQ = question.trim().slice(0, MAX_LENGTHS.question);
    const cleanA = answer.trim().slice(0, MAX_LENGTHS.interviewAnswer);
    if (!cleanQ || !cleanA) {
      setErrorMsg('Please enter both a question and a response.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const id = makeId('int');
      await setDoc(doc(db, 'trees', treeId, 'interviews', id), {
        id,
        treeId,
        personId,
        promptCategory: category,
        question: cleanQ,
        answer: cleanA,
        interviewDate: interviewDate.trim().slice(0, MAX_LENGTHS.date),
        interviewerName: interviewerName.trim().slice(0, MAX_LENGTHS.caretaker),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const target = personMap.get(personId);
      if (appendToBio && target) {
        const snippet = `Q: ${cleanQ}\nA: ${cleanA}`;
        const nextBio = (target.bio ? `${target.bio}\n\n${snippet}` : snippet).slice(
          0,
          MAX_LENGTHS.bio
        );
        await updateDoc(doc(db, 'trees', treeId, 'people', personId), {
          bio: nextBio,
          updatedAt: serverTimestamp(),
        });
      }

      onLogActivity?.(
        'interview_saved',
        `Saved oral history interview answer for ${target ? `${target.firstName} ${target.lastName}` : 'a relative'}`,
        personId
      );

      setAnswer('');
      setAppendToBio(false);
      setShowForm(false);
      setStatusMsg(
        appendToBio
          ? 'Interview answer saved and added to their profile biography.'
          : 'Interview answer saved.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/interviews`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'interviews', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/interviews/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <MessageSquareQuote className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Oral History Interview Guide
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Use curated questions during calls or reunions and save stories directly to a relative&apos;s profile.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterPersonId}
            onChange={(e) => setFilterPersonId(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All Relatives</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
              </option>
            ))}
          </select>
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as 'all' | InterviewCategory)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All Topics</option>
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {canEdit && people.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPersonId(people.find((p) => p.isLiving)?.id || people[0]?.id || '');
                setShowForm((v) => !v);
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Answer
            </button>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      {/* Record Form */}
      {showForm && canEdit && (
        <form
          onSubmit={handleSave}
          className="border border-emerald-200 dark:border-emerald-900/60 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4"
        >
          {errorMsg && (
            <p className="text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
              {errorMsg}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <select
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                  {p.isLiving ? ' (Living)' : ''}
                </option>
              ))}
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as InterviewCategory)}
              className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={interviewDate}
              onChange={(e) => setInterviewDate(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <input
            type="text"
            required
            maxLength={MAX_LENGTHS.question}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Interview question..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <textarea
            rows={4}
            required
            maxLength={MAX_LENGTHS.interviewAnswer}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Write down their answer, memories, quotes, and details..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <input
                type="text"
                maxLength={MAX_LENGTHS.caretaker}
                value={interviewerName}
                onChange={(e) => setInterviewerName(e.target.value)}
                placeholder="Interviewer name"
                className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appendToBio}
                  onChange={(e) => setAppendToBio(e.target.checked)}
                  className="rounded border-zinc-300 text-emerald-900"
                />
                Also append to their profile biography
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Response
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Curated Prompt Bank */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
          Question Ideas — Click Any Prompt to Record an Answer
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {CATEGORIES.filter((c) => c.id !== 'other').map((cat) => (
            <div
              key={cat.id}
              className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-400">
                {cat.label}
              </p>
              <div className="space-y-1.5">
                {CURATED_PROMPTS[cat.id].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => handleUsePrompt(cat.id, prompt)}
                    className="w-full text-left text-xs text-zinc-700 dark:text-zinc-300 hover:text-emerald-900 dark:hover:text-emerald-300 leading-snug py-1 border-b border-zinc-200/70 dark:border-zinc-800 last:border-b-0 cursor-pointer disabled:cursor-default"
                  >
                    &ldquo;{prompt}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Saved Interview Answers */}
      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-10 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No interview answers saved yet. Pick a question above to capture a relative&apos;s story.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const rel = personMap.get(item.personId);
            const catLabel = CATEGORIES.find((c) => c.id === item.promptCategory)?.label || item.promptCategory;
            return (
              <article
                key={item.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
                      {catLabel}
                      {item.interviewDate ? ` · ${item.interviewDate}` : ''}
                    </p>
                    <h4 className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100 leading-snug">
                      &ldquo;{item.question}&rdquo;
                    </h4>
                  </div>
                  {canEdit &&
                    (confirmDeleteId === item.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => handleDelete(item.id)}
                          className="text-[11px] font-semibold text-red-700 dark:text-red-300 cursor-pointer"
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[11px] text-zinc-500 cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label="Delete interview answer"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                <p className="text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-line leading-relaxed">
                  {item.answer}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                  {rel ? (
                    <button
                      type="button"
                      onClick={() => onSelectPersonInTree(rel.id)}
                      className="inline-flex items-center gap-1 font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <User className="w-3.5 h-3.5" />
                      {rel.firstName} {rel.lastName}
                    </button>
                  ) : (
                    <span>Relative</span>
                  )}
                  {item.interviewerName && <span>Asked by {item.interviewerName}</span>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

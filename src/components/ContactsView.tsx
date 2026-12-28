import React, { useMemo, useState } from 'react';
import {
  ContactRound,
  FileDown,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportFamilyDirectoryPdf } from '../lib/directoryPdf';
import {
  MAX_LENGTHS,
  type FamilyContact,
  type Person,
} from '../types';

interface ContactsViewProps {
  treeId: string;
  treeTitle?: string;
  userId: string;
  people: Person[];
  contacts: FamilyContact[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

function makeId(): string {
  return `cnt_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  treeId,
  treeTitle = 'Family Tree',
  userId,
  people,
  contacts,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [personId, setPersonId] = useState('');
  const [fullName, setFullName] = useState('');
  const [relationshipNote, setRelationshipNote] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [mailingAddress, setMailingAddress] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const livingPeople = useMemo(() => people.filter((p) => p.isLiving), [people]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...contacts]
      .filter((c) => {
        if (!q) return true;
        return [c.fullName, c.relationshipNote, c.email, c.phone, c.mailingAddress]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [contacts, query]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanName = fullName.trim().slice(0, MAX_LENGTHS.caretaker);
    if (!cleanName) {
      setErrorMsg('Please enter a name.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'contacts', id), {
        id,
        treeId,
        personId: personId.slice(0, 128),
        fullName: cleanName,
        relationshipNote: relationshipNote.trim().slice(0, 80),
        phone: phone.trim().slice(0, MAX_LENGTHS.phone),
        email: email.trim().slice(0, MAX_LENGTHS.email),
        mailingAddress: mailingAddress.trim().slice(0, MAX_LENGTHS.mailingAddress),
        notes: notes.trim().slice(0, 600),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('contact_added', `Added contact "${cleanName}" to the family book`, personId || undefined);
      setPersonId('');
      setFullName('');
      setRelationshipNote('');
      setPhone('');
      setEmail('');
      setMailingAddress('');
      setNotes('');
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/contacts`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'contacts', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/contacts/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <ContactRound className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Family Contact Book
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Private directory visible only to members of this family tree.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <button
            type="button"
            onClick={() => exportFamilyDirectoryPdf(treeTitle, filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            Export PDF
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setShowForm((v) => !v);
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Contact
            </button>
          )}
        </div>
      </div>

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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select
              value={personId}
              onChange={(e) => {
                const pid = e.target.value;
                setPersonId(pid);
                if (pid) {
                  const p = personMap.get(pid);
                  if (p && !fullName.trim()) {
                    setFullName(`${p.firstName} ${p.lastName}`.trim());
                  }
                }
              }}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              <option value="">Link to living relative (optional)</option>
              {livingPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.caretaker}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full name *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={80}
              value={relationshipNote}
              onChange={(e) => setRelationshipNote(e.target.value)}
              placeholder="Branch or relation (e.g. Aunt, Cousin)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.phone}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone number"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="email"
              maxLength={MAX_LENGTHS.email}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.mailingAddress}
              value={mailingAddress}
              onChange={(e) => setMailingAddress(e.target.value)}
              placeholder="Mailing address"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <input
            type="text"
            maxLength={600}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Preferred contact method, reunion notes, etc."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <div className="flex justify-end gap-2">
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
              Save Contact
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <ContactRound className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No family contacts saved yet. Keep phone numbers and mailing addresses handy for cards and reunions.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((c) => {
            const linked = c.personId ? personMap.get(c.personId) : undefined;
            return (
              <article
                key={c.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {c.fullName}
                    </h3>
                    {c.relationshipNote && (
                      <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
                        {c.relationshipNote}
                      </p>
                    )}
                  </div>
                  {canEdit &&
                    (confirmDeleteId === c.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === c.id}
                          onClick={() => handleDelete(c.id)}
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
                        onClick={() => setConfirmDeleteId(c.id)}
                        aria-label="Delete contact"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                <div className="space-y-1 text-xs text-zinc-600 dark:text-zinc-300">
                  {c.phone && (
                    <p className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      {c.phone}
                    </p>
                  )}
                  {c.email && (
                    <p className="flex items-center gap-1.5 truncate">
                      <Mail className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      {c.email}
                    </p>
                  )}
                  {c.mailingAddress && (
                    <p className="flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                      <span>{c.mailingAddress}</span>
                    </p>
                  )}
                </div>

                {c.notes && (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
                    {c.notes}
                  </p>
                )}

                {linked && (
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(linked.id)}
                    className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-1 block cursor-pointer"
                  >
                    Open profile →
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

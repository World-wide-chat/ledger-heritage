import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  FileUp,
  Loader2,
  Share2,
  Shield,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { downloadGedcom } from '../lib/gedcom';
import { exportTreeToPdf } from '../lib/pdfExport';
import { exportFamilyBookPdf } from '../lib/familyBookPdf';
import type {
  Citation,
  FamilyTree,
  Heirloom,
  Marriage,
  Person,
  Story,
  TreeInvite,
  TreeMember,
} from '../types';

interface CollaborateAndExportModalProps {
  tree: FamilyTree;
  userId: string;
  userName?: string;
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  stories: Story[];
  heirlooms: Heirloom[];
  canEdit: boolean;
  isOwner: boolean;
  onClose: () => void;
  onOpenImport: () => void;
  onOpenReports?: () => void;
  onImportedTree?: (treeId: string) => void;
}

export const CollaborateAndExportModal: React.FC<CollaborateAndExportModalProps> = ({
  tree,
  userId,
  userName = 'Family Historian',
  people,
  marriages,
  citations,
  stories,
  heirlooms,
  canEdit,
  isOwner,
  onClose,
  onOpenImport,
  onOpenReports,
  onImportedTree,
}) => {
  const [members, setMembers] = useState<TreeMember[]>([]);
  const [invites, setInvites] = useState<TreeInvite[]>([]);
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [maskLiving, setMaskLiving] = useState(true);
  const livingCount = people.filter((p) => p.isLiving).length;

  useEffect(() => {
    const unsubMembers = onSnapshot(
      collection(db, 'trees', tree.id, 'members'),
      (snap) => setMembers(snap.docs.map((d) => d.data() as TreeMember)),
      (err) => handleFirestoreError(err, OperationType.LIST, `trees/${tree.id}/members`)
    );

    let unsubInvites = () => {};
    if (canEdit) {
      unsubInvites = onSnapshot(
        collection(db, 'trees', tree.id, 'invites'),
        (snap) => setInvites(snap.docs.map((d) => d.data() as TreeInvite)),
        (err) => handleFirestoreError(err, OperationType.LIST, `trees/${tree.id}/invites`)
      );
    }

    return () => {
      unsubMembers();
      unsubInvites();
    };
  }, [tree.id, canEdit]);

  const handleGenerateInvite = async () => {
    if (!canEdit) return;
    setCreatingInvite(true);
    try {
      const code = `INV_${Math.random().toString(36).slice(2, 8).toUpperCase()}_${Date.now()
        .toString(36)
        .slice(-4)
        .toUpperCase()}`;
      await setDoc(doc(db, 'trees', tree.id, 'invites', code), {
        code,
        treeId: tree.id,
        treeTitle: tree.title,
        role: inviteRole,
        active: true,
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${tree.id}/invites`);
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyToken = (code: string) => {
    const fullToken = `${tree.id}:${code}`;
    navigator.clipboard?.writeText(fullToken);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
      <div className="max-w-2xl w-full bg-white dark:bg-[#121821] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Share2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Collaborate & Export Lineage
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {/* Export Section */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Export Family Tree
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Download your complete tree ({people.length} people · {marriages.length} marriages · {citations.length} citations · {stories.length} chronicles) in universal genealogical formats.
            </p>
            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/50 cursor-pointer">
              <input
                type="checkbox"
                checked={maskLiving}
                onChange={(e) => setMaskLiving(e.target.checked)}
                className="mt-0.5 rounded border-zinc-300 accent-emerald-800 dark:accent-emerald-500"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                  Living-Person Privacy Mode
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Automatically mask names, dates, places, bios, and linked notes for{' '}
                  <strong className="text-zinc-700 dark:text-zinc-200">
                    {livingCount} living relative{livingCount === 1 ? '' : 's'}
                  </strong>{' '}
                  when downloading GEDCOM or PDF.
                </p>
              </div>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => downloadGedcom(tree, people, marriages, citations, { maskLiving })}
                className="flex items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 text-left transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    GEDCOM 5.5.1 (.ged)
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {maskLiving ? 'Privacy-masked lineage file' : 'Universal lineage & citation exchange'}
                  </p>
                </div>
                <Download className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() =>
                  exportTreeToPdf(tree, people, marriages, citations, stories, { maskLiving })
                }
                className="flex items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 text-left transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Archival PDF Dossier (.pdf)
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {maskLiving ? 'Privacy-masked printable dossier' : 'Compact family chronicle & directory'}
                  </p>
                </div>
                <FileText className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                exportFamilyBookPdf(tree, people, marriages, citations, stories, heirlooms, {
                  maskLiving,
                })
              }
              className="w-full flex items-center justify-between gap-3 p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 hover:border-emerald-700 dark:hover:border-emerald-500 text-left transition-colors cursor-pointer"
            >
              <div>
                <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                  Printable Family Book Builder (.pdf)
                </p>
                <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                  Full keepsake book with cover page, table of contents, stats, biographies, chronicles, {heirlooms.length} heirloom{heirlooms.length === 1 ? '' : 's'} &amp; citation index
                  {maskLiving ? ' (privacy masked)' : ''}
                </p>
              </div>
              <BookOpen className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
            </button>

            {onOpenReports && (
              <button
                type="button"
                onClick={onOpenReports}
                className="w-full flex items-center justify-between gap-3 p-4 rounded-xl border border-emerald-700/40 dark:border-emerald-500/40 bg-emerald-900 text-white dark:bg-emerald-700 hover:bg-emerald-800 dark:hover:bg-emerald-600 text-left transition-colors cursor-pointer"
              >
                <div>
                  <p className="text-sm font-semibold">
                    Professional Family History Reports Studio (9 Formats)
                  </p>
                  <p className="text-xs text-emerald-100/90 mt-0.5">
                    Generate individual dossiers, family group sheets, pedigree &amp; descendant charts, timelines, photo plates, citations, or complete books
                  </p>
                </div>
                <FileText className="w-4 h-4 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenImport}
              className="w-full flex items-center justify-between gap-3 p-4 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 bg-zinc-50/50 dark:bg-zinc-900/40 text-left transition-colors cursor-pointer"
            >
              <div>
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Import from Ancestry, MyHeritage &amp; Other Platforms
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Upload a .ged (GEDCOM), .csv, or .json file as a new tree or merge into this one
                </p>
              </div>
              <FileUp className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
            </button>
          </div>

          <hr className="border-zinc-200 dark:border-zinc-800" />

          {/* Collaborative Invite Section */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Collaborative Mode — Invite Family Editors
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Share an invite token so relatives can sign in and edit or view this tree in real time.
                </p>
              </div>
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800">
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}
                  className="px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                >
                  <option value="editor">Editor (Can add & edit relatives)</option>
                  <option value="viewer">Viewer (Read-only access)</option>
                </select>
                <button
                  type="button"
                  disabled={creatingInvite}
                  onClick={handleGenerateInvite}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  {creatingInvite ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  Generate Invite Token
                </button>
              </div>
            )}

            {invites.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Active Invite Tokens (share with family to paste on Home Page)
                </p>
                {invites.map((inv) => (
                  <div
                    key={inv.code}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-zinc-900 dark:text-zinc-100 truncate">
                        {tree.id}:{inv.code}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        Role: {inv.role} · {inv.active ? 'Active' : 'Revoked'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyToken(inv.code)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        {copiedCode === inv.code ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy
                          </>
                        )}
                      </button>
                      {isOwner && inv.active && (
                        <button
                          type="button"
                          onClick={() =>
                            updateDoc(doc(db, 'trees', tree.id, 'invites', inv.code), {
                              active: false,
                            })
                          }
                          className="text-zinc-400 hover:text-red-500 cursor-pointer"
                          title="Revoke invite"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Current Collaborators */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                Tree Members ({members.length})
              </p>
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg">
                {members.map((m) => (
                  <div key={m.uid} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">
                      {m.displayName}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-zinc-500 dark:text-zinc-400 capitalize">{m.role}</span>
                      {isOwner && m.uid !== userId && (
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteDoc(doc(db, 'trees', tree.id, 'members', m.uid));
                            await updateDoc(doc(db, 'trees', tree.id), {
                              memberIds: tree.memberIds.filter((id) => id !== m.uid),
                              editorIds: tree.editorIds.filter((id) => id !== m.uid),
                              updatedAt: serverTimestamp(),
                            });
                          }}
                          className="text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

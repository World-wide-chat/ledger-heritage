import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileUp,
  GitBranch,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  commitImportedTree,
  parseTreeFile,
  type ParsedTreeData,
} from '../lib/treeImport';
import type { FamilyTree } from '../types';

interface ImportTreeModalProps {
  userId: string;
  displayName: string;
  activeTree: FamilyTree | null;
  canEditActiveTree: boolean;
  defaultMode?: 'new-tree' | 'merge-active';
  onClose: () => void;
  onImported: (treeId: string) => void;
}

export const ImportTreeModal: React.FC<ImportTreeModalProps> = ({
  userId,
  displayName,
  activeTree,
  canEditActiveTree,
  defaultMode = 'new-tree',
  onClose,
  onImported,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [parsed, setParsed] = useState<ParsedTreeData | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [showInstructions, setShowInstructions] = useState(false);

  const canMerge = Boolean(activeTree && canEditActiveTree);
  const [mode, setMode] = useState<'new-tree' | 'merge-active'>(
    defaultMode === 'merge-active' && canMerge ? 'merge-active' : 'new-tree'
  );
  const [newTreeTitle, setNewTreeTitle] = useState('');
  const [newTreeDesc, setNewTreeDesc] = useState('');
  const [includeMarriages, setIncludeMarriages] = useState(true);
  const [includeCitations, setIncludeCitations] = useState(true);

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ written: 0, total: 1, label: '' });
  const [importError, setImportError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    treeId: string;
    peopleCount: number;
    marriagesCount: number;
    citationsCount: number;
  } | null>(null);

  const processFile = async (file: File) => {
    setParseError(null);
    setImportError(null);
    setResult(null);

    if (file.size > 15 * 1024 * 1024) {
      setParseError('File is larger than 15 MB. Try exporting a smaller branch or removing embedded media.');
      return;
    }

    try {
      const text = await file.text();
      const data = parseTreeFile(text, file.name);
      setFileName(file.name);
      setParsed(data);
      setNewTreeTitle(data.suggestedTitle);
      setNewTreeDesc(data.suggestedDescription);
    } catch (err) {
      setParsed(null);
      setParseError(err instanceof Error ? err.message : 'Unable to read this family tree file.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void processFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const handleReset = () => {
    setParsed(null);
    setFileName('');
    setParseError(null);
    setImportError(null);
    setResult(null);
  };

  const handleImport = async () => {
    if (!parsed || importing) return;
    setImporting(true);
    setImportError(null);
    setProgress({ written: 0, total: parsed.people.length || 1, label: 'Preparing records...' });

    try {
      const summary = await commitImportedTree({
        data: parsed,
        userId,
        displayName,
        mode: canMerge ? mode : 'new-tree',
        targetTreeId: activeTree?.id,
        newTreeTitle: newTreeTitle.trim() || parsed.suggestedTitle,
        newTreeDescription: newTreeDesc.trim(),
        includeMarriages,
        includeCitations,
        onProgress: (written, total, label) => setProgress({ written, total, label }),
      });
      setResult(summary);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Something went wrong while saving the imported tree.'
      );
    } finally {
      setImporting(false);
    }
  };

  const progressPct = Math.min(100, Math.round((progress.written / Math.max(1, progress.total)) * 100));

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="max-w-2xl w-full bg-white dark:bg-[#121821] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden max-h-[90vh] flex flex-col shadow-xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <FileUp className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <div>
              <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 leading-tight">
                Import Family Tree
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Upload from Ancestry, MyHeritage, Findmypast, RootsMagic, Gramps &amp; more
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            aria-label="Close import modal"
            className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {result ? (
            <div className="py-6 text-center space-y-4">
              <CheckCircle2 className="w-11 h-11 text-emerald-700 dark:text-emerald-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Import Complete
                </h3>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Successfully imported <span className="font-mono font-medium">{result.peopleCount}</span> relatives,{' '}
                  <span className="font-mono font-medium">{result.marriagesCount}</span> unions, and{' '}
                  <span className="font-mono font-medium">{result.citationsCount}</span> source citations.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onImported(result.treeId);
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
                >
                  Open Family Tree
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : !parsed ? (
            <>
              {/* Drop Zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-emerald-700 bg-emerald-50/50 dark:border-emerald-500 dark:bg-emerald-950/20'
                    : 'border-zinc-300 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 bg-zinc-50/60 dark:bg-zinc-900/40'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".ged,.gedcom,.csv,.json,text/plain,text/csv,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <Upload className="w-8 h-8 text-emerald-800 dark:text-emerald-400 mx-auto mb-3" />
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Drop your family tree file here, or click to browse
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">
                  Supports <span className="font-mono">.ged</span> (GEDCOM 5.5 / 5.5.1 / 7.0),{' '}
                  <span className="font-mono">.csv</span>, and <span className="font-mono">.json</span> files up to 15 MB
                </p>
              </div>

              {parseError && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Export Instructions */}
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowInstructions((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-900/60 cursor-pointer"
                >
                  <span>How to export a GEDCOM (.ged) file from Ancestry &amp; other platforms</span>
                  {showInstructions ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showInstructions && (
                  <div className="px-4 pb-4 pt-1 text-xs text-zinc-600 dark:text-zinc-400 space-y-2 border-t border-zinc-100 dark:border-zinc-800">
                    <p>
                      <strong className="text-zinc-800 dark:text-zinc-200">Ancestry.com:</strong> Open your tree &rarr; click the tree name &rarr;{' '}
                      <em>Tree Settings</em> &rarr; <em>Export tree</em> to download your <span className="font-mono">.ged</span> file.
                    </p>
                    <p>
                      <strong className="text-zinc-800 dark:text-zinc-200">MyHeritage:</strong> Go to <em>Family Tree</em> &rarr; <em>Manage Trees</em> &rarr;{' '}
                      <em>Export to GEDCOM</em>.
                    </p>
                    <p>
                      <strong className="text-zinc-800 dark:text-zinc-200">Findmypast, RootsMagic, Gramps, WikiTree &amp; Geni:</strong> Choose{' '}
                      <em>File &rarr; Export &rarr; GEDCOM</em> and upload the resulting <span className="font-mono">.ged</span> file above.
                    </p>
                    <p className="text-zinc-500 dark:text-zinc-400">
                      Files are parsed right in your browser before being saved privately to your account.
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Parsed Summary Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                <div className="flex items-center gap-3 min-w-0">
                  <GitBranch className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {fileName}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Detected source: <span className="font-medium">{parsed.sourcePlatform}</span> ({parsed.format.toUpperCase()})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleReset}
                  className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-40 cursor-pointer"
                >
                  Choose another file
                </button>
              </div>

              {/* Counts */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-center">
                  <p className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 font-mono tabular-nums">
                    {parsed.people.length}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Relatives</p>
                </div>
                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-center">
                  <p className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 font-mono tabular-nums">
                    {parsed.marriages.length}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Unions</p>
                </div>
                <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-center">
                  <p className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 font-mono tabular-nums">
                    {parsed.citations.length}
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Citations</p>
                </div>
              </div>

              {parsed.warnings.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                  {parsed.warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                </div>
              )}

              {/* Destination & Options */}
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  Import Destination
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => setMode('new-tree')}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      mode === 'new-tree'
                        ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                    }`}
                  >
                    <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Create new family tree
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Recommended for full GEDCOM exports
                    </p>
                  </button>

                  {canMerge && activeTree && (
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => setMode('merge-active')}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        mode === 'merge-active'
                          ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                      }`}
                    >
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Add to current tree
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                        {activeTree.title}
                      </p>
                    </button>
                  )}
                </div>

                {mode === 'new-tree' && (
                  <div className="grid grid-cols-1 gap-2.5 pt-1">
                    <input
                      type="text"
                      value={newTreeTitle}
                      onChange={(e) => setNewTreeTitle(e.target.value)}
                      disabled={importing}
                      maxLength={120}
                      placeholder="New tree title"
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                    <input
                      type="text"
                      value={newTreeDesc}
                      onChange={(e) => setNewTreeDesc(e.target.value)}
                      disabled={importing}
                      maxLength={500}
                      placeholder="Optional description or origin note"
                      className="w-full px-3.5 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-zinc-700 dark:text-zinc-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeMarriages}
                      disabled={importing || parsed.marriages.length === 0}
                      onChange={(e) => setIncludeMarriages(e.target.checked)}
                      className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                    />
                    Import {parsed.marriages.length} union records
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeCitations}
                      disabled={importing || parsed.citations.length === 0}
                      onChange={(e) => setIncludeCitations(e.target.checked)}
                      className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                    />
                    Import {parsed.citations.length} source citations
                  </label>
                </div>
              </div>

              {/* Preview Table */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  Preview ({Math.min(10, parsed.people.length)} of {parsed.people.length} relatives)
                </p>
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y divide-zinc-100 dark:divide-zinc-800 max-h-48 overflow-y-auto">
                  {parsed.people.slice(0, 10).map((p) => (
                    <div
                      key={p.tempId}
                      className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {p.firstName} {p.lastName}
                          {p.maidenName ? ` (née ${p.maidenName})` : ''}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          {p.birthDate || '?'} — {p.isLiving ? 'Living' : p.deathDate || 'Deceased'}
                          {p.birthPlace ? ` · ${p.birthPlace}` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-400 whitespace-nowrap shrink-0">
                        {p.parentTempIds.length}P · {p.spouseTempIds.length}S
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {importing && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                      {progress.label}
                    </span>
                    <span className="font-mono tabular-nums">{progressPct}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-800 dark:bg-emerald-500 transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {importError && (
                <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!result && (
          <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-2.5 bg-zinc-50/50 dark:bg-zinc-900/30">
            <button
              type="button"
              disabled={importing}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
            >
              Cancel
            </button>
            {parsed && (
              <button
                type="button"
                disabled={importing}
                onClick={handleImport}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
              >
                {importing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <FileUp className="w-3.5 h-3.5" />
                    Import {parsed.people.length} Relatives
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

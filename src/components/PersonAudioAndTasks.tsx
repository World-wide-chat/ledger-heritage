import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  ClipboardList,
  Link2,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Upload,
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
import { safeReadJson } from '../lib/deepSearch';
import { getAuthHeaders } from '../lib/historicalDbClient';
import {
  MAX_LENGTHS,
  type AudioMemory,
  type Citation,
  type Person,
  type ResearchTask,
  type TaskPriority,
} from '../types';

const MAX_AUDIO_BASE64_LEN = 690_000; // safely under Firestore 700,000 char rule cap
const MAX_RECORD_SECONDS = 45;

function makeId(prefix: string): string {
  const rand = doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  return `${prefix}_${rand || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`}`;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read audio data.'));
    };
    reader.onerror = () => reject(new Error('Failed to read audio file.'));
    reader.readAsDataURL(blob);
  });
}

interface PersonAudioTabProps {
  treeId: string;
  userId: string;
  person: Person;
  audioMemories: AudioMemory[];
  canEdit: boolean;
  onError: (msg: string | null) => void;
  onStatus: (msg: string | null) => void;
}

export const PersonAudioTab: React.FC<PersonAudioTabProps> = ({
  treeId,
  userId,
  person,
  audioMemories,
  canEdit,
  onError,
  onStatus,
}) => {
  const [title, setTitle] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [savingAudio, setSavingAudio] = useState(false);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [editingTranscriptId, setEditingTranscriptId] = useState<string | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const persistAudioBlob = async (blob: Blob, durationSec: number, defaultTitle: string) => {
    onError(null);
    onStatus(null);
    setSavingAudio(true);
    try {
      const dataUrl = await blobToDataUrl(blob);
      if (dataUrl.length > MAX_AUDIO_BASE64_LEN) {
        onError(
          'Audio clip exceeds the 500 KB storage limit. Please record a shorter clip (under 35 seconds) or upload a smaller compressed file.'
        );
        return;
      }

      const cleanMime = (blob.type || 'audio/webm').split(';')[0].trim().toLowerCase().slice(0, 80);
      const audioId = makeId('aud');
      const finalTitle = (title.trim() || defaultTitle).slice(0, MAX_LENGTHS.audioTitle);

      await setDoc(doc(db, 'trees', treeId, 'audioMemories', audioId), {
        id: audioId,
        treeId,
        personId: person.id,
        title: finalTitle,
        audioData: dataUrl,
        mimeType: cleanMime.length >= 5 ? cleanMime : 'audio/webm',
        durationSec: Math.max(0, Math.min(600, Math.round(durationSec))),
        transcript: '',
        uploadedBy: userId,
        createdAt: serverTimestamp(),
      });

      setTitle('');
      onStatus('Oral history recording saved.');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('{')) throw err;
      onError(err instanceof Error ? err.message : 'Failed to save audio memory.');
    } finally {
      setSavingAudio(false);
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const startRecording = async () => {
    onError(null);
    onStatus(null);
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      onError('Voice recording is not supported in this browser. Use "Upload Audio" instead.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t));

      const recorder = new MediaRecorder(stream, {
        ...(chosenType ? { mimeType: chosenType } : {}),
        audioBitsPerSecond: 32_000, // ~4 KB/s so 45s fits comfortably inside Firestore limits
      });
      mediaRecorderRef.current = recorder;
      startTimeRef.current = Date.now();
      setRecordSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const elapsed = Math.max(1, (Date.now() - startTimeRef.current) / 1000);
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const mime = recorder.mimeType || chosenType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        chunksRef.current = [];
        if (blob.size > 0) {
          void persistAudioBlob(blob, elapsed, `${person.firstName} Voice Memory`);
        }
      };

      recorder.start(500);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
        setRecordSec(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      onError(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : 'Could not access microphone.'
      );
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 510_000) {
      onError('Audio file is too large (max ~500 KB). Please upload a short voice clip.');
      return;
    }
    const baseTitle = file.name.replace(/\.[^.]+$/, '').slice(0, MAX_LENGTHS.audioTitle);
    await persistAudioBlob(file, 0, baseTitle || `${person.firstName} Audio Memory`);
  };

  const handleTranscribe = async (memory: AudioMemory) => {
    if (!canEdit || transcribingId) return;
    setTranscribingId(memory.id);
    onError(null);
    onStatus(null);
    try {
      const res = await fetch('/api/ai/transcribe-audio', {
        method: 'POST',
        headers: await getAuthHeaders(true),
        body: JSON.stringify({
          audioBase64: memory.audioData,
          mimeType: memory.mimeType,
        }),
      });
      const data = await safeReadJson<{ transcript?: string; error?: string }>(
        res,
        'Could not transcribe audio clip.'
      );
      if (!res.ok) {
        onError(data.error || 'Could not transcribe audio clip.');
        return;
      }
      const nextTranscript = (data.transcript || '').trim().slice(0, MAX_LENGTHS.transcript);
      if (!nextTranscript) {
        onStatus('No spoken words were detected in this recording.');
        return;
      }
      await updateDoc(doc(db, 'trees', treeId, 'audioMemories', memory.id), {
        transcript: nextTranscript,
      });
      onStatus('Audio transcript generated and saved.');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('{')) throw err;
      onError(err instanceof Error ? err.message : 'Transcription request failed.');
    } finally {
      setTranscribingId(null);
    }
  };

  const handleSaveTranscript = async (memoryId: string) => {
    if (!canEdit) return;
    try {
      await updateDoc(doc(db, 'trees', treeId, 'audioMemories', memoryId), {
        transcript: transcriptDraft.trim().slice(0, MAX_LENGTHS.transcript),
      });
      setEditingTranscriptId(null);
      onStatus('Transcript updated.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/audioMemories/${memoryId}`);
    }
  };

  const handleDeleteAudio = async (memoryId: string) => {
    if (!canEdit || busyDeleteId) return;
    setBusyDeleteId(memoryId);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'audioMemories', memoryId));
      setConfirmDeleteId(null);
      onStatus('Audio memory removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/audioMemories/${memoryId}`);
    } finally {
      setBusyDeleteId(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        Record a short voice story (up to {MAX_RECORD_SECONDS}s) or upload an audio clip (max 500 KB) to preserve {person.firstName}'s oral history.
      </p>

      {canEdit && (
        <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-2.5">
          <input
            type="text"
            maxLength={MAX_LENGTHS.audioTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Memory title (e.g., Story about the 1962 farm move)"
            className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
            className="hidden"
            onChange={handleFileUpload}
          />

          <div className="flex flex-wrap items-center gap-2">
            {isRecording ? (
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop ({formatDuration(recordSec)} / {formatDuration(MAX_RECORD_SECONDS)})
              </button>
            ) : (
              <button
                type="button"
                disabled={savingAudio}
                onClick={startRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5" />
                Record Voice Story
              </button>
            )}

            <button
              type="button"
              disabled={savingAudio || isRecording}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-60 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Audio
            </button>

            {savingAudio && (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Saving clip...
              </span>
            )}
          </div>
        </div>
      )}

      {audioMemories.length === 0 ? (
        <div className="py-8 text-center">
          <Mic className="w-7 h-7 text-zinc-300 dark:text-zinc-600 mx-auto mb-2" />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            No oral history recordings saved for {person.firstName} yet.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {audioMemories.map((mem) => (
            <div
              key={mem.id}
              className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141B24] space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {mem.title}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    {mem.mimeType.replace('audio/', '').toUpperCase()}
                    {mem.durationSec > 0 ? ` · ${formatDuration(mem.durationSec)}` : ''}
                  </p>
                </div>

                {canEdit && (
                  confirmDeleteId === mem.id ? (
                    <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded px-1.5 py-0.5 shrink-0">
                      <span className="text-[10px] text-red-700 dark:text-red-300">Delete?</span>
                      <button
                        type="button"
                        disabled={busyDeleteId === mem.id}
                        onClick={() => handleDeleteAudio(mem.id)}
                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-red-600 text-white cursor-pointer"
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300 cursor-pointer"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(mem.id)}
                      aria-label="Delete audio memory"
                      className="text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )
                )}
              </div>

              <audio controls src={mem.audioData} className="w-full h-9" />

              <div className="pt-1 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    Transcript
                  </span>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={transcribingId === mem.id}
                        onClick={() => handleTranscribe(mem)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-emerald-800 dark:text-emerald-400 disabled:opacity-50 cursor-pointer"
                      >
                        {transcribingId === mem.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        {transcribingId === mem.id
                          ? 'Transcribing...'
                          : mem.transcript
                          ? 'Re-transcribe'
                          : 'Auto-Transcribe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTranscriptId(mem.id);
                          setTranscriptDraft(mem.transcript || '');
                        }}
                        className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  )}
                </div>

                {editingTranscriptId === mem.id ? (
                  <div className="space-y-1.5">
                    <textarea
                      rows={3}
                      maxLength={MAX_LENGTHS.transcript}
                      value={transcriptDraft}
                      onChange={(e) => setTranscriptDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingTranscriptId(null)}
                        className="px-2 py-1 text-[11px] text-zinc-500 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveTranscript(mem.id)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : mem.transcript ? (
                  <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                    {mem.transcript}
                  </p>
                ) : (
                  <p className="text-[11px] italic text-zinc-400">
                    No transcript yet. Click Auto-Transcribe or Edit to add one.
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface PersonTasksTabProps {
  treeId: string;
  userId: string;
  person: Person;
  tasks: ResearchTask[];
  citations: Citation[];
  canEdit: boolean;
  onError: (msg: string | null) => void;
  onStatus: (msg: string | null) => void;
}

const PRIORITY_STYLES: Record<TaskPriority, string> = {
  high: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60',
  medium: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60',
  low: 'text-zinc-600 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800',
};

export const PersonTasksTab: React.FC<PersonTasksTabProps> = ({
  treeId,
  userId,
  person,
  tasks,
  citations,
  canEdit,
  onError,
  onStatus,
}) => {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [saving, setSaving] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const sortedTasks = [...tasks].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
    const rank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };
    return rank[a.priority] - rank[b.priority];
  });

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !title.trim() || saving) return;
    setSaving(true);
    onError(null);
    onStatus(null);
    const taskId = makeId('tsk');
    try {
      await setDoc(doc(db, 'trees', treeId, 'tasks', taskId), {
        id: taskId,
        treeId,
        personId: person.id,
        title: title.trim().slice(0, MAX_LENGTHS.taskTitle),
        notes: notes.trim().slice(0, MAX_LENGTHS.taskNotes),
        priority,
        status: 'open',
        linkedCitationId: '',
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTitle('');
      setNotes('');
      setPriority('medium');
      onStatus('Research task added.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/tasks/${taskId}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (task: ResearchTask) => {
    if (!canEdit || busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'tasks', task.id), {
        status: task.status === 'open' ? 'done' : 'open',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/tasks/${task.id}`);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleLinkCitation = async (task: ResearchTask, citationId: string) => {
    if (!canEdit || busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'tasks', task.id), {
        linkedCitationId: citationId,
        status: citationId ? 'done' : task.status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/tasks/${task.id}`);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!canEdit || busyTaskId) return;
    setBusyTaskId(taskId);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'tasks', taskId));
      onStatus('Research task removed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/tasks/${taskId}`);
    } finally {
      setBusyTaskId(null);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-zinc-600 dark:text-zinc-400">
        Track brick-wall questions and records to verify for {person.firstName}. Link a solved task directly to a citation.
      </p>

      {canEdit && (
        <form
          onSubmit={handleAddTask}
          className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-2.5"
        >
          <input
            type="text"
            required
            maxLength={MAX_LENGTHS.taskTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder='e.g., "Find 1920 census record" or "Verify mother maiden name"'
            className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          />
          <textarea
            rows={2}
            maxLength={MAX_LENGTHS.taskNotes}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Clues, repositories to check, or research notes..."
            className="w-full px-3 py-1.5 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
          />
          <div className="flex items-center justify-between gap-2">
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="px-2.5 py-1 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
            >
              <option value="high">High Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="low">Low Priority</option>
            </select>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Add To-Do
            </button>
          </div>
        </form>
      )}

      {sortedTasks.length === 0 ? (
        <div className="py-8 text-center">
          <ClipboardList className="w-7 h-7 text-zinc-300 dark:text-zinc-600 mx-auto mb-2" />
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            No open research questions for {person.firstName}.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedTasks.map((task) => {
            const linkedCite = task.linkedCitationId
              ? citations.find((c) => c.id === task.linkedCitationId)
              : null;
            return (
              <div
                key={task.id}
                className={`p-3 rounded-lg border space-y-2 transition-colors ${
                  task.status === 'done'
                    ? 'border-zinc-200/70 dark:border-zinc-800/70 bg-zinc-50/70 dark:bg-zinc-900/30 opacity-80'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141B24]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <button
                      type="button"
                      disabled={!canEdit || busyTaskId === task.id}
                      onClick={() => handleToggleStatus(task)}
                      aria-label={task.status === 'done' ? 'Mark task open' : 'Mark task done'}
                      className="mt-0.5 text-emerald-800 dark:text-emerald-400 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {task.status === 'done' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : (
                        <Circle className="w-4 h-4 text-zinc-400 hover:text-emerald-700" />
                      )}
                    </button>
                    <div className="min-w-0">
                      <p
                        className={`text-xs font-semibold ${
                          task.status === 'done'
                            ? 'line-through text-zinc-500 dark:text-zinc-400'
                            : 'text-zinc-900 dark:text-zinc-100'
                        }`}
                      >
                        {task.title}
                      </p>
                      {task.notes && (
                        <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
                          {task.notes}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded border capitalize ${
                        PRIORITY_STYLES[task.priority]
                      }`}
                    >
                      {task.priority}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={busyTaskId === task.id}
                        onClick={() => handleDeleteTask(task.id)}
                        aria-label="Delete task"
                        className="text-zinc-400 hover:text-red-500 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Link citation when verified */}
                {(citations.length > 0 || linkedCite) && (
                  <div className="pl-6 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <Link2 className="w-3 h-3 shrink-0" />
                    {canEdit ? (
                      <select
                        value={task.linkedCitationId || ''}
                        disabled={busyTaskId === task.id}
                        onChange={(e) => handleLinkCitation(task, e.target.value)}
                        className="px-2 py-0.5 text-[11px] rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 max-w-full"
                      >
                        <option value="">Link verifying source...</option>
                        {citations.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                    ) : linkedCite ? (
                      <span className="font-medium text-emerald-800 dark:text-emerald-400">
                        Verified by: {linkedCite.title}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

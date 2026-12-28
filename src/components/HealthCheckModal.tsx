import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  HeartPulse,
  Info,
  Unlink,
  X,
} from 'lucide-react';
import type { HealthIssueCategory, HealthSeverity, TreeHealthReport } from '../lib/treeHealth';

interface HealthCheckModalProps {
  report: TreeHealthReport;
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
}

const CATEGORY_LABELS: Record<HealthIssueCategory, string> = {
  'timeline-conflict': 'Timeline Conflict',
  'missing-birth': 'Missing Birth Date',
  'missing-death': 'Missing Death Date',
  unsourced: 'Unsourced Fact',
  unconnected: 'Unconnected Branch',
};

export const HealthCheckModal: React.FC<HealthCheckModalProps> = ({
  report,
  onClose,
  onSelectPerson,
}) => {
  const [severityFilter, setSeverityFilter] = useState<'all' | HealthSeverity>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | HealthIssueCategory>('all');

  const filteredIssues = useMemo(() => {
    return report.issues.filter((i) => {
      if (severityFilter !== 'all' && i.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      return true;
    });
  }, [report.issues, severityFilter, categoryFilter]);

  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (report.score / 100) * circumference;
  const scoreColor =
    report.score >= 85
      ? 'text-emerald-700 dark:text-emerald-400'
      : report.score >= 60
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-red-600 dark:text-red-400';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <HeartPulse className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            <div>
              <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Family Tree Health Check
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Review timeline conflicts, missing vital dates, unsourced profiles, and isolated branches.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close health check"
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Score Overview */}
        <div className="px-6 py-4 bg-zinc-50 dark:bg-[#0E131B] border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="relative w-20 h-20 flex items-center justify-center shrink-0">
              <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
                <circle
                  cx="40"
                  cy="40"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="7"
                  className="text-zinc-200 dark:text-zinc-800"
                />
                <circle
                  cx="40"
                  cy="40"
                  r={radius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={offset}
                  className={scoreColor}
                />
              </svg>
              <span className={`absolute text-lg font-mono font-bold tabular-nums ${scoreColor}`}>
                {report.score}
              </span>
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {report.issues.length === 0
                  ? 'Excellent Tree Integrity'
                  : report.counts.error > 0
                  ? 'Timeline issues need attention'
                  : 'Good foundation with room to verify'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {report.issues.length} total item{report.issues.length === 1 ? '' : 's'} detected across your tree.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSeverityFilter(severityFilter === 'error' ? 'all' : 'error')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors ${
                severityFilter === 'error'
                  ? 'border-red-600 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
              {report.counts.error} Errors
            </button>
            <button
              type="button"
              onClick={() => setSeverityFilter(severityFilter === 'warning' ? 'all' : 'warning')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors ${
                severityFilter === 'warning'
                  ? 'border-amber-600 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              {report.counts.warning} Warnings
            </button>
            <button
              type="button"
              onClick={() => setSeverityFilter(severityFilter === 'info' ? 'all' : 'info')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium cursor-pointer transition-colors ${
                severityFilter === 'info'
                  ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-300'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
              }`}
            >
              <Info className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              {report.counts.info} Unsourced
            </button>
          </div>
        </div>

        {/* Category Filter Strip */}
        <div className="px-6 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-1.5 overflow-x-auto bg-white dark:bg-[#121821]">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            All ({report.issues.length})
          </button>
          {(Object.keys(CATEGORY_LABELS) as HealthIssueCategory[]).map((cat) => {
            const count = report.counts.byCategory[cat];
            if (count === 0) return null;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>

        {/* Issue List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-2.5">
          {filteredIssues.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                {report.issues.length === 0
                  ? 'No issues found — your family tree looks clean and well-sourced!'
                  : 'No issues match the selected filter.'}
              </p>
            </div>
          ) : (
            filteredIssues.map((issue) => {
              const Icon =
                issue.category === 'unconnected'
                  ? Unlink
                  : issue.category === 'unsourced'
                  ? FileWarning
                  : issue.severity === 'error'
                  ? AlertCircle
                  : AlertTriangle;

              const badgeClass =
                issue.severity === 'error'
                  ? 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60'
                  : issue.severity === 'warning'
                  ? 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60'
                  : 'text-zinc-700 dark:text-zinc-300 bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800';

              return (
                <div
                  key={issue.id}
                  className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141B24] flex items-center justify-between gap-4 hover:border-zinc-300 dark:hover:border-zinc-600 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span className={`p-1.5 rounded-md border shrink-0 mt-0.5 ${badgeClass}`}>
                      <Icon className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {issue.personName}
                        </span>
                        <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          · {issue.title}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
                        {issue.description}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onSelectPerson(issue.personId);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-emerald-800 dark:hover:border-emerald-500 hover:text-emerald-900 dark:hover:text-emerald-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Fix Profile
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

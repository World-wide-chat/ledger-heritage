import React, { useMemo, useState } from 'react';
import {
  Cake,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  FileDown,
  Flower2,
  Heart,
} from 'lucide-react';
import {
  buildFamilyCalendarEvents,
  type CalendarEventKind,
  type FamilyCalendarEvent,
} from '../lib/calendarUtils';
import { exportFamilyCalendarPdf } from '../lib/calendarPdf';
import type { FamilyEvent, Marriage, Person } from '../types';

interface CalendarViewProps {
  treeTitle?: string;
  people: Person[];
  marriages: Marriage[];
  plannedEvents?: FamilyEvent[];
  onSelectPersonInTree: (personId: string) => void;
}

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const KIND_STYLES: Record<
  CalendarEventKind,
  { dot: string; text: string; bg: string; label: string }
> = {
  birthday: {
    dot: 'bg-emerald-700 dark:bg-emerald-400',
    text: 'text-emerald-800 dark:text-emerald-300',
    bg: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60',
    label: 'Birthday',
  },
  anniversary: {
    dot: 'bg-amber-600 dark:bg-amber-400',
    text: 'text-amber-800 dark:text-amber-300',
    bg: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900/60',
    label: 'Anniversary',
  },
  remembrance: {
    dot: 'bg-zinc-500 dark:bg-zinc-400',
    text: 'text-zinc-700 dark:text-zinc-300',
    bg: 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800',
    label: 'Remembrance',
  },
};

export const CalendarView: React.FC<CalendarViewProps> = ({
  treeTitle = 'Heritage Ledger Family Tree',
  people,
  marriages,
  plannedEvents = [],
  onSelectPersonInTree,
}) => {
  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0-indexed
  const [selectedDay, setSelectedDay] = useState<number | null>(today.getDate());
  const [kindFilter, setKindFilter] = useState<'all' | CalendarEventKind>('all');

  const allEvents = useMemo(
    () => buildFamilyCalendarEvents(people, marriages, today),
    [people, marriages]
  );

  const filteredEvents = useMemo(
    () => (kindFilter === 'all' ? allEvents : allEvents.filter((e) => e.kind === kindFilter)),
    [allEvents, kindFilter]
  );

  const monthEventsByDay = useMemo(() => {
    const map = new Map<number, FamilyCalendarEvent[]>();
    filteredEvents.forEach((ev) => {
      if (ev.month === viewMonth + 1) {
        const list = map.get(ev.day) || [];
        list.push(ev);
        map.set(ev.day, list);
      }
    });
    return map;
  }, [filteredEvents, viewMonth]);

  const upcoming60 = useMemo(
    () => filteredEvents.filter((e) => e.daysUntil >= 0 && e.daysUntil <= 90).slice(0, 14),
    [filteredEvents]
  );

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
    setSelectedDay(null);
  };

  const selectedDayEvents = selectedDay ? monthEventsByDay.get(selectedDay) || [] : [];

  const renderEventIcon = (kind: CalendarEventKind) => {
    if (kind === 'birthday') return <Cake className="w-3.5 h-3.5" />;
    if (kind === 'anniversary') return <Heart className="w-3.5 h-3.5" />;
    return <Flower2 className="w-3.5 h-3.5" />;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left: Month Calendar Grid */}
      <div className="lg:col-span-8 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              {MONTH_LABELS[viewMonth]} {viewYear}
            </h2>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewYear(today.getFullYear());
                  setViewMonth(today.getMonth());
                  setSelectedDay(today.getDate());
                }}
                className="px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="Next month"
                className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 text-xs">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'birthday', label: 'Birthdays' },
                { id: 'anniversary', label: 'Anniversaries' },
                { id: 'remembrance', label: 'Remembrance' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`px-2.5 py-1 font-medium rounded-md cursor-pointer ${
                  kindFilter === f.id
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => exportFamilyCalendarPdf(treeTitle, people, marriages, plannedEvents)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium uppercase tracking-wider text-zinc-400">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="py-1">
              {wd}
            </div>
          ))}
        </div>

        {/* Calendar Cells */}
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: firstWeekday }).map((_, i) => (
            <div key={`pad_${i}`} className="min-h-[72px] rounded-lg bg-zinc-50/50 dark:bg-zinc-900/20" />
          ))}

          {Array.from({ length: daysInMonth }).map((_, idx) => {
            const day = idx + 1;
            const dayEvents = monthEventsByDay.get(day) || [];
            const isToday =
              day === today.getDate() &&
              viewMonth === today.getMonth() &&
              viewYear === today.getFullYear();
            const isSelected = selectedDay === day;

            return (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDay(day)}
                className={`min-h-[72px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-emerald-800 dark:border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/30'
                    : isToday
                    ? 'border-amber-600/60 dark:border-amber-400/60 bg-amber-50/40 dark:bg-amber-950/20'
                    : 'border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 bg-white dark:bg-[#141B24]'
                }`}
              >
                <span
                  className={`text-xs font-mono tabular-nums font-medium ${
                    isToday
                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                      : 'text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  {day}
                </span>

                {dayEvents.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {dayEvents.slice(0, 4).map((ev) => (
                      <span
                        key={ev.id}
                        title={ev.title}
                        className={`w-2 h-2 rounded-full ${KIND_STYLES[ev.kind].dot}`}
                      />
                    ))}
                    {dayEvents.length > 4 && (
                      <span className="text-[10px] font-mono text-zinc-500">
                        +{dayEvents.length - 4}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Selected Day Details */}
        {selectedDay !== null && (
          <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {MONTH_LABELS[viewMonth]} {selectedDay}
            </h3>
            {selectedDayEvents.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No recorded birthdays, anniversaries, or remembrance dates on this day.
              </p>
            ) : (
              <div className="space-y-2">
                {selectedDayEvents.map((ev) => {
                  const style = KIND_STYLES[ev.kind];
                  return (
                    <div
                      key={ev.id}
                      className={`p-3 rounded-lg border flex items-center justify-between gap-3 ${style.bg}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={style.text}>{renderEventIcon(ev.kind)}</span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {ev.title}
                          </p>
                          <p className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                            {ev.subtitle}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectPersonInTree(ev.personId)}
                        className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        View →
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Upcoming Milestones List */}
      <div className="lg:col-span-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 md:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <CalendarIcon className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Upcoming Family Milestones
          </h3>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Next 90 days of birthdays, wedding anniversaries, and remembrance dates.
        </p>

        {allEvents.length === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 py-8 text-center">
            Add full birth, marriage, or death dates (YYYY-MM-DD) to profiles to populate your family calendar.
          </p>
        ) : upcoming60.length === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 py-8 text-center">
            No family milestones in the next 90 days. Browse other months on the calendar.
          </p>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {upcoming60.map((ev) => {
              const style = KIND_STYLES[ev.kind];
              return (
                <div key={ev.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className={`mt-0.5 ${style.text}`}>{renderEventIcon(ev.kind)}</span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectPersonInTree(ev.personId)}
                        className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 hover:text-emerald-800 dark:hover:text-emerald-400 text-left truncate block cursor-pointer"
                      >
                        {ev.title}
                      </button>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {ev.subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[11px] font-mono tabular-nums font-medium text-zinc-700 dark:text-zinc-300">
                      {MONTH_LABELS[ev.month - 1].slice(0, 3)} {ev.day}
                    </p>
                    <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                      {ev.daysUntil === 0
                        ? 'Today'
                        : ev.daysUntil === 1
                        ? 'Tomorrow'
                        : `in ${ev.daysUntil}d`}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

import type { Marriage, Person } from '../types';

export type CalendarEventKind = 'birthday' | 'anniversary' | 'remembrance';

export interface FamilyCalendarEvent {
  id: string;
  kind: CalendarEventKind;
  month: number; // 1–12
  day: number; // 1–31
  year?: number;
  title: string;
  subtitle: string;
  personId: string;
  secondaryPersonId?: string;
  isLiving?: boolean;
  yearsCount?: number;
  nextDate: Date;
  daysUntil: number;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function parseMonthDayYear(
  raw?: string
): { month: number; day: number; year?: number } | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { month, day, year };
    }
  }

  // DD MMM YYYY (e.g. 14 May 1952)
  const dmy = s.match(/(\d{1,2})\s+([A-Za-z]+)\.?,?\s*(\d{4})?/);
  if (dmy) {
    const month = MONTH_NAMES[dmy[2].toLowerCase()];
    const day = Number(dmy[1]);
    const year = dmy[3] ? Number(dmy[3]) : undefined;
    if (month && day >= 1 && day <= 31) {
      return { month, day, year };
    }
  }

  // MMM DD, YYYY (e.g. May 14, 1952)
  const mdy = s.match(/([A-Za-z]+)\.?\s+(\d{1,2}),?\s*(\d{4})?/);
  if (mdy) {
    const month = MONTH_NAMES[mdy[1].toLowerCase()];
    const day = Number(mdy[2]);
    const year = mdy[3] ? Number(mdy[3]) : undefined;
    if (month && day >= 1 && day <= 31) {
      return { month, day, year };
    }
  }

  // MM-DD
  const md = s.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (md) {
    const month = Number(md[1]);
    const day = Number(md[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { month, day };
    }
  }

  return null;
}

function computeNextOccurrence(month: number, day: number, ref: Date): { nextDate: Date; daysUntil: number } {
  const startToday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const clampedDay = (yr: number) => Math.min(day, new Date(yr, month, 0).getDate());

  let candidate = new Date(ref.getFullYear(), month - 1, clampedDay(ref.getFullYear()));
  if (candidate.getTime() < startToday.getTime()) {
    const ny = ref.getFullYear() + 1;
    candidate = new Date(ny, month - 1, clampedDay(ny));
  }
  const daysUntil = Math.round((candidate.getTime() - startToday.getTime()) / 86_400_000);
  return { nextDate: candidate, daysUntil };
}

export function buildFamilyCalendarEvents(
  people: Person[],
  marriages: Marriage[],
  refDate: Date = new Date()
): FamilyCalendarEvent[] {
  const events: FamilyCalendarEvent[] = [];
  const personMap = new Map(people.map((p) => [p.id, p]));

  people.forEach((p) => {
    const fullName = `${p.firstName} ${p.lastName}`.trim() || 'Relative';
    const birth = parseMonthDayYear(p.birthDate);
    if (birth) {
      const { nextDate, daysUntil } = computeNextOccurrence(birth.month, birth.day, refDate);
      const yearsCount = birth.year ? nextDate.getFullYear() - birth.year : undefined;
      events.push({
        id: `b_${p.id}`,
        kind: 'birthday',
        month: birth.month,
        day: birth.day,
        year: birth.year,
        title: `${fullName}'s Birthday`,
        subtitle: p.isLiving
          ? yearsCount !== undefined
            ? `Turning ${yearsCount}`
            : 'Living relative'
          : birth.year
          ? `Born ${birth.year}${yearsCount !== undefined ? ` (${yearsCount} yrs ago)` : ''}`
          : 'Ancestral birthday',
        personId: p.id,
        isLiving: p.isLiving,
        yearsCount,
        nextDate,
        daysUntil,
      });
    }

    if (!p.isLiving) {
      const death = parseMonthDayYear(p.deathDate);
      if (death) {
        const { nextDate, daysUntil } = computeNextOccurrence(death.month, death.day, refDate);
        const yearsCount = death.year ? nextDate.getFullYear() - death.year : undefined;
        events.push({
          id: `r_${p.id}`,
          kind: 'remembrance',
          month: death.month,
          day: death.day,
          year: death.year,
          title: `Remembering ${fullName}`,
          subtitle: death.year
            ? `Passed in ${death.year}${yearsCount !== undefined ? ` (${yearsCount} yrs)` : ''}`
            : 'Remembrance date',
          personId: p.id,
          isLiving: false,
          yearsCount,
          nextDate,
          daysUntil,
        });
      }
    }
  });

  marriages.forEach((m) => {
    const parsed = parseMonthDayYear(m.marriageDate);
    if (!parsed) return;
    const a = personMap.get(m.spouseAId);
    const b = personMap.get(m.spouseBId);
    if (!a && !b) return;
    const nameA = a ? `${a.firstName} ${a.lastName}`.trim() : 'Partner';
    const nameB = b ? `${b.firstName} ${b.lastName}`.trim() : 'Partner';
    const { nextDate, daysUntil } = computeNextOccurrence(parsed.month, parsed.day, refDate);
    const yearsCount = parsed.year ? nextDate.getFullYear() - parsed.year : undefined;

    events.push({
      id: `m_${m.id}`,
      kind: 'anniversary',
      month: parsed.month,
      day: parsed.day,
      year: parsed.year,
      title: `${nameA} & ${nameB}`,
      subtitle: parsed.year
        ? `${yearsCount !== undefined ? `${yearsCount}th ` : ''}Wedding Anniversary (${parsed.year})`
        : 'Wedding Anniversary',
      personId: a?.id || b!.id,
      secondaryPersonId: a && b ? b.id : undefined,
      yearsCount,
      nextDate,
      daysUntil,
    });
  });

  return events.sort((a, b) => a.daysUntil - b.daysUntil);
}

export function getUpcomingEvents(
  people: Person[],
  marriages: Marriage[],
  daysAhead = 60,
  refDate: Date = new Date()
): FamilyCalendarEvent[] {
  return buildFamilyCalendarEvents(people, marriages, refDate).filter(
    (e) => e.daysUntil >= 0 && e.daysUntil <= daysAhead
  );
}

export function getOnThisDayEvents(
  people: Person[],
  marriages: Marriage[],
  refDate: Date = new Date()
): FamilyCalendarEvent[] {
  return buildFamilyCalendarEvents(people, marriages, refDate).filter((e) => e.daysUntil === 0);
}

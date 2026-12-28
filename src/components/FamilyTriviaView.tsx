import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Flame,
  HelpCircle,
  RotateCcw,
  Trophy,
  XCircle,
} from 'lucide-react';
import type { Marriage, Person, Story } from '../types';

interface FamilyTriviaViewProps {
  people: Person[];
  marriages: Marriage[];
  stories: Story[];
  onSelectPersonInTree: (personId: string) => void;
}

interface TriviaQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  personId?: string;
}

const BEST_SCORE_KEY = 'kinfold-trivia-best';

function extractYear(str?: string): number | null {
  if (!str) return null;
  const m = str.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickDistractors(pool: string[], correct: string, count = 3): string[] {
  const unique = [...new Set(pool.map((v) => v.trim()).filter((v) => v && v.toLowerCase() !== correct.toLowerCase()))];
  return shuffle(unique).slice(0, count);
}

function buildQuestionBank(people: Person[], marriages: Marriage[], stories: Story[]): TriviaQuestion[] {
  const qs: TriviaQuestion[] = [];
  const personMap = new Map(people.map((p) => [p.id, p]));
  const fullName = (p: Person) => `${p.firstName} ${p.lastName}`.trim();
  const allNames = people.map(fullName);
  const allPlaces = people
    .flatMap((p) => [p.birthPlace || '', p.deathPlace || ''])
    .filter(Boolean);
  const allOccupations = people.map((p) => p.occupation || '').filter(Boolean);
  const allYears = people
    .map((p) => extractYear(p.birthDate))
    .filter((y): y is number => y !== null);

  // 1. Birth year questions
  people.forEach((p) => {
    const y = extractYear(p.birthDate);
    if (!y) return;
    const correct = String(y);
    const nearby = [y - 12, y - 7, y - 4, y + 4, y + 8, y + 15, ...allYears]
      .filter((v) => v >= 1600 && v <= new Date().getFullYear())
      .map(String);
    const distractors = pickDistractors(nearby, correct);
    if (distractors.length < 3) return;
    qs.push({
      id: `by_${p.id}`,
      prompt: `In what year was ${fullName(p)} born?`,
      options: shuffle([correct, ...distractors]),
      correctAnswer: correct,
      explanation: `${fullName(p)} was born in ${p.birthDate || correct}${p.birthPlace ? ` in ${p.birthPlace}` : ''}.`,
      personId: p.id,
    });
  });

  // 2. Birthplace questions
  people.forEach((p) => {
    if (!p.birthPlace) return;
    const fallbackPlaces = [
      'Boston, Massachusetts',
      'Chicago, Illinois',
      'Dublin, Ireland',
      'London, England',
      'Toronto, Canada',
      'Philadelphia, Pennsylvania',
    ];
    const distractors = pickDistractors([...allPlaces, ...fallbackPlaces], p.birthPlace);
    if (distractors.length < 3) return;
    qs.push({
      id: `bp_${p.id}`,
      prompt: `Where was ${fullName(p)} born?`,
      options: shuffle([p.birthPlace, ...distractors]),
      correctAnswer: p.birthPlace,
      explanation: `${fullName(p)}'s recorded birthplace is ${p.birthPlace}.`,
      personId: p.id,
    });
  });

  // 3. Occupation questions
  people.forEach((p) => {
    if (!p.occupation) return;
    const fallbackJobs = [
      'Blacksmith',
      'Schoolteacher',
      'Carpenter',
      'Farmer',
      'Merchant',
      'Nurse',
      'Clerk',
    ];
    const distractors = pickDistractors([...allOccupations, ...fallbackJobs], p.occupation);
    if (distractors.length < 3) return;
    qs.push({
      id: `occ_${p.id}`,
      prompt: `Which occupation is recorded for ${fullName(p)}?`,
      options: shuffle([p.occupation, ...distractors]),
      correctAnswer: p.occupation,
      explanation: `${fullName(p)} worked as a ${p.occupation}.`,
      personId: p.id,
    });
  });

  // 4. Spouse questions
  marriages.forEach((m) => {
    const a = personMap.get(m.spouseAId);
    const b = personMap.get(m.spouseBId);
    if (!a || !b) return;
    const correct = fullName(b);
    const distractors = pickDistractors(
      allNames.filter((n) => n !== fullName(a)),
      correct
    );
    if (distractors.length < 3) return;
    qs.push({
      id: `sp_${m.id}`,
      prompt: `Who married ${fullName(a)}${m.marriageDate ? ` (${m.marriageDate})` : ''}?`,
      options: shuffle([correct, ...distractors]),
      correctAnswer: correct,
      explanation: `${fullName(a)} and ${fullName(b)} are recorded together${m.marriagePlace ? ` in ${m.marriagePlace}` : ''}.`,
      personId: a.id,
    });
  });

  // 5. Parent questions
  people.forEach((p) => {
    if (p.parentIds.length === 0) return;
    const parent = personMap.get(p.parentIds[0]);
    if (!parent) return;
    const correct = fullName(parent);
    const parentSet = new Set(p.parentIds.map((pid) => personMap.get(pid)).filter(Boolean).map((x) => fullName(x!)));
    const distractors = pickDistractors(
      allNames.filter((n) => n !== fullName(p) && !parentSet.has(n)),
      correct
    );
    if (distractors.length < 3) return;
    qs.push({
      id: `par_${p.id}`,
      prompt: `Who is a recorded parent of ${fullName(p)}?`,
      options: shuffle([correct, ...distractors]),
      correctAnswer: correct,
      explanation: `${fullName(parent)} is recorded as a parent of ${fullName(p)}.`,
      personId: p.id,
    });
  });

  // 6. Story year questions
  stories.forEach((s) => {
    if (!s.year || !s.title) return;
    const correct = String(s.year);
    const distractors = pickDistractors(
      [s.year - 10, s.year - 5, s.year - 2, s.year + 3, s.year + 7, s.year + 14].map(String),
      correct
    );
    if (distractors.length < 3) return;
    qs.push({
      id: `st_${s.id}`,
      prompt: `In what year did the family chronicle "${s.title}" take place?`,
      options: shuffle([correct, ...distractors]),
      correctAnswer: correct,
      explanation: `"${s.title}" is dated to ${s.year}${s.location ? ` in ${s.location}` : ''}.`,
      personId: s.linkedPersonIds[0],
    });
  });

  return shuffle(qs);
}

export function FamilyTriviaView({
  people,
  marriages,
  stories,
  onSelectPersonInTree,
}: FamilyTriviaViewProps) {
  const [roundLength, setRoundLength] = useState<5 | 10>(5);
  const [sessionId, setSessionId] = useState(0);
  const [started, setStarted] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [finished, setFinished] = useState(false);
  const [bestScore, setBestScore] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(BEST_SCORE_KEY) || 0) || 0;
    } catch {
      return 0;
    }
  });

  const bank = useMemo(
    () => buildQuestionBank(people, marriages, stories),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [people, marriages, stories, sessionId]
  );

  const questions = useMemo(() => bank.slice(0, Math.min(roundLength, bank.length)), [bank, roundLength]);
  const currentQ = questions[currentIndex];

  const startRound = (len?: 5 | 10) => {
    if (len) setRoundLength(len);
    setSessionId((s) => s + 1);
    setCurrentIndex(0);
    setSelectedOption(null);
    setScore(0);
    setStreak(0);
    setBestStreak(0);
    setFinished(false);
    setStarted(true);
  };

  const handleAnswer = (option: string) => {
    if (!currentQ || selectedOption !== null) return;
    setSelectedOption(option);
    if (option === currentQ.correctAnswer) {
      const nextScore = score + 1;
      const nextStreak = streak + 1;
      setScore(nextScore);
      setStreak(nextStreak);
      setBestStreak((prev) => Math.max(prev, nextStreak));
      if (nextScore > bestScore) {
        setBestScore(nextScore);
        try {
          localStorage.setItem(BEST_SCORE_KEY, String(nextScore));
        } catch {
          // ignore storage errors
        }
      }
    } else {
      setStreak(0);
    }
  };

  const handleNext = () => {
    if (currentIndex + 1 >= questions.length) {
      setFinished(true);
    } else {
      setCurrentIndex((i) => i + 1);
      setSelectedOption(null);
    }
  };

  if (bank.length < 2) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-16 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
        <HelpCircle className="h-10 w-10 text-zinc-400" />
        <h3 className="mt-3 font-serif text-xl text-zinc-900 dark:text-zinc-100">
          Add More Family Details to Play
        </h3>
        <p className="mt-1 max-w-md text-xs text-zinc-500">
          Family Trivia builds multiple-choice questions automatically from real relatives, dates, birthplaces, occupations, marriages, and chronicles. Add at least 3 relatives with dates or details to unlock quiz rounds.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Family Trivia &amp; Discovery
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Test your knowledge using facts directly from your family tree.
          </p>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <Trophy className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          Best Score: <span className="font-semibold tabular-nums">{bestScore}</span>
        </div>
      </div>

      {!started && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300">
            <Trophy className="h-6 w-6" />
          </div>
          <h3 className="mt-4 font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Ready to test your family history?
          </h3>
          <p className="mx-auto mt-2 max-w-md text-xs text-zinc-500 dark:text-zinc-400">
            {bank.length} unique questions ready from your relatives, marriages, occupations, and chronicles.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => startRound(5)}
              className="rounded-xl bg-emerald-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700"
            >
              Quick Round (5 Questions)
            </button>
            {bank.length >= 6 && (
              <button
                type="button"
                onClick={() => startRound(10)}
                className="rounded-xl border border-zinc-300 bg-white px-5 py-2.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              >
                Full Round ({Math.min(10, bank.length)} Questions)
              </button>
            )}
          </div>
        </div>
      )}

      {started && finished && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <Trophy className="mx-auto h-10 w-10 text-amber-500" />
          <h3 className="mt-3 font-serif text-3xl text-zinc-900 dark:text-zinc-100">
            {score} / {questions.length} Correct
          </h3>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Longest streak this round: {bestStreak} · All-time best: {bestScore}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => startRound(roundLength)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700"
            >
              <RotateCcw className="h-4 w-4" />
              Play Again
            </button>
          </div>
        </div>
      )}

      {started && !finished && currentQ && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span className="font-medium">
              Question {currentIndex + 1} of {questions.length}
            </span>
            <div className="flex items-center gap-3">
              <span className="tabular-nums">Score: {score}</span>
              {streak > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                  <Flame className="h-3.5 w-3.5" />
                  {streak} streak
                </span>
              )}
            </div>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div
              className="h-full bg-emerald-800 transition-all duration-300 dark:bg-emerald-500"
              style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
            />
          </div>

          <h3 className="mt-6 font-serif text-xl leading-snug text-zinc-900 dark:text-zinc-100">
            {currentQ.prompt}
          </h3>

          <div className="mt-5 grid gap-2.5">
            {currentQ.options.map((opt) => {
              const isSelected = selectedOption === opt;
              const isCorrect = opt === currentQ.correctAnswer;
              let btnStyle =
                'border-zinc-200 bg-zinc-50/70 text-zinc-800 hover:border-emerald-400 hover:bg-emerald-50/40 dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-100';
              if (selectedOption !== null) {
                if (isCorrect) {
                  btnStyle =
                    'border-emerald-600 bg-emerald-50 text-emerald-950 dark:border-emerald-500 dark:bg-emerald-950/50 dark:text-emerald-100';
                } else if (isSelected) {
                  btnStyle =
                    'border-rose-500 bg-rose-50 text-rose-900 dark:border-rose-500 dark:bg-rose-950/50 dark:text-rose-100';
                } else {
                  btnStyle =
                    'border-zinc-200 bg-white text-zinc-400 opacity-70 dark:border-zinc-800 dark:bg-zinc-900';
                }
              }
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={selectedOption !== null}
                  onClick={() => handleAnswer(opt)}
                  className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm font-medium transition-colors ${btnStyle}`}
                >
                  <span>{opt}</span>
                  {selectedOption !== null && isCorrect && (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                  )}
                  {selectedOption !== null && isSelected && !isCorrect && (
                    <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  )}
                </button>
              );
            })}
          </div>

          {selectedOption !== null && (
            <div className="mt-5 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
              <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                {selectedOption === currentQ.correctAnswer ? 'Correct! ' : 'Not quite. '}
                <span className="font-normal text-zinc-600 dark:text-zinc-400">
                  {currentQ.explanation}
                </span>
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                {currentQ.personId ? (
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(currentQ.personId!)}
                    className="text-xs font-medium text-emerald-800 hover:underline dark:text-emerald-400"
                  >
                    View Profile →
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700"
                >
                  {currentIndex + 1 >= questions.length ? 'See Results' : 'Next Question'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

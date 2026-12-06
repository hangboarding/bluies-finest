// Points + leaderboard maths. Kept deliberately simple and explainable.
// The database (the "points v4" section of supabase/schema.sql) uses exactly the same rules; this copy is for
// the done screen, the edit sheet and demo mode.
//
// Points v4 (November 2026): every set scores, so one set can't earn what a whole session does.
//   set points  = 10 × time × share of the set done
//     time      = the set's full length in seconds (its planned reps × hang time, or more if more was
//                 logged) ÷ 10, in full up to 10s, then with diminishing returns (√): a 10s hang = 1,
//                 a 7s × 6 repeater set (42s) ≈ 2. A one-arm hang's time counts half, per arm, so
//                 left + right together count like one two-arm hang.
//     share     = seconds held ÷ the set's full length, so one rep of a six-rep set earns a sixth of
//                 it, never the whole set. Finishing a set earns no bonus on top.
//   A session's raw points = its set points × load × edge × hold:
//     load      = two-arm-equivalent load as a fraction of bodyweight, always worked out from the kg
//                 entered: bodyweight on two arms = 1.0, +20% added = 1.2, one arm = ×2. It counts in
//                 proportion, so +100% doubles a set's points (it used to be squared, which let one
//                 heavy set match a whole session). No-hang lifts use the weight lifted in each hand ÷
//                 half your bodyweight (35kg a hand for a 70kg climber = 1.0, the load on each arm of a
//                 two-arm bodyweight hang); lifting with one hand, its time counts half, so it earns
//                 half of that two-arm hang. Capped at 3. A hang counts as at least 0.4; a lift counts only what it
//                 lifts (at least 0.1, the floor of liftPct). With no bodyweight set, a 70kg climber is
//                 assumed. Abrahangs and Warm-up hangs are often feet on, which people rarely enter as
//                 assist, so unless weight is added their load counts up to the Target effort set (see
//                 intensity). Abrahangs counts at most 60%.
//     edge      = 20mm ÷ edge size, clamped 0.6–1.6 (smaller edges score more)
//     hold      = grip × fingers × one-arm, together at most ×2 (see GRIP_FACTOR, FINGER_FACTOR):
//                 full crimp ×1.3, half crimp, pinch and sloper ×1.2, open hand and drag ×1.05;
//                 three fingers ×1.15, two ×1.3, mono ×1.5; a one-arm hang (not a lift) ×1.5 on top
//                 of its doubled load.
// Points are scored per day (Sydney time), so splitting training into lots of little sessions
// never earns more than doing it in one:
//   day points  = the day's raw points, the first 200 in full, then 200 + 75 × ln(1 + rest ÷ 75)
//                 (more always scores more, but a mountain of volume in one day pays less and less)
//   each session gets what it adds to its day, × 1.1 if there were real sessions (15s+ under
//   tension) on 2 or more of the 7 days before, + 5 for the day's first real session,
//   + 10 for the day's first personal best.
// Points v6 (December 2026): a session scores by what was done, whichever protocol it was logged under.
// Points v7 (December 2026): light work can't out-earn hard training.
//   light        = load 60% or less (Abrahangs always is): 1 point for every 10s held (one Abrahang), at
//                  most 30 a day (210 a week), with no show-up, PB or regular-training bonus (lightUnits).
//                  The day's other sessions are scored as if the light ones weren't there.
//   max-strength = hangs of 15s or less, 30s or more rest between them, and load × edge at least
//                  bodyweight on 20mm: the day's first one × MAX_BOOST (raw points, before the day's curve)
//                  on the first 3 such days of a week (Monday–Sunday, Sydney time; see sessionRate).
// Points v8 (December 2026): Target effort on a one-arm Abrahangs or Warm-up hang is a share of a two-arm
//   bodyweight hang; only the day's first max-strength session is boosted.
//   Everything else scores as above. The weekly flock's birds come from the same points.
// Overall rank = points over the last 28 days + 15 per week of current weekly streak.
import type { HangResult, Session } from './types';
import { seasonOf, inSeason, tzParts } from './seasons';
import { isBar } from './protocols';

/** Assumed bodyweight when a climber hasn't set theirs. */
export const DEFAULT_BW = 70;
/** A session needs this much time under tension to count as real training: streaks, the show-up points,
 *  the Consistency board, the Training days badges and crew-challenge session counts. */
export const MIN_TUT = 15;

type Load = Pick<Session, 'mode' | 'loadPct' | 'hands' | 'addedKg' | 'assistKg' | 'liftKg'> & { protocolKey?: string; effortPct?: number };
/** Protocols whose hangs are often feet on (rarely entered as assist): a hang's load counts up to the Target
 *  effort set. Their lifts count the weight lifted, like any lift. */
export const EFFORT_LOAD = new Set(['abra', 'warm']);
/** Abrahangs are light, feet-on hangs by design: never more than 60% (no added weight, effort at most 60%). */
export const ABRA_MAX = 0.6;
type Hold = Pick<Session, 'mode' | 'hands' | 'grip' | 'fingers'>;
type Sets = Pick<Session, 'hands' | 'hangs' | 'reps' | 'hang'>;
type Worked = Load & Hold & Sets & Pick<Session, 'edgeMm'>;
type Scored = Worked & Pick<Session, 'tutS' | 'isPb' | 'createdAt' | 'rest'> & { id?: string };

/** Two-arm-equivalent load ÷ bodyweight: from the kg entered, except that an Abrahangs or Warm-up hang with no
 *  added weight (so perhaps feet on) counts up to its Target effort as a share of a two-arm bodyweight hang, even
 *  on one arm (points v8; an effort of 0, not set, counts as the 40% floor), and Abrahangs at most 60%. */
export function intensity(s: Load) {
  const pct = s.loadPct ?? (s.mode === 'lift' ? liftPct(DEFAULT_BW, s.liftKg) : loadPct(DEFAULT_BW, s.addedKg, s.assistKg))!;
  const arms = s.mode === 'hang' && s.hands !== 'both' ? 2 : 1; // lifts are already per hand × 2
  let raw = (pct / 100) * arms;
  if (s.mode === 'hang' && EFFORT_LOAD.has(s.protocolKey ?? '') && s.effortPct != null && !(s.addedKg > 0)) raw = Math.min(raw, s.effortPct / 100);
  return Math.min(s.protocolKey === 'abra' ? ABRA_MAX : 3, Math.max(s.mode === 'lift' ? 0.1 : 0.4, raw));
}
export const edgeFactor = (mm: number) => Math.min(1.6, Math.max(0.6, 20 / Math.max(1, mm)));

/** Harder grips score more. A grip that isn't picked (or isn't listed) counts ×1. */
export const GRIP_FACTOR: Record<string, number> = { 'Full crimp': 1.3, 'Half crimp': 1.2, Pinch: 1.2, Sloper: 1.2, Open: 1.05, Drag: 1.05 };
/** Fewer fingers score more. All 4 and Custom count ×1. */
export const FINGER_FACTOR: Record<string, number> = { 'Front 3': 1.15, 'Back 3': 1.15, 'Front 2': 1.3, 'Middle 2': 1.3, 'Back 2': 1.3, Mono: 1.5 };
/** A one-arm hang's bonus on top of its doubled load (a one-arm lift's weight is already per hand, so it gets none). */
export const ONE_ARM = 1.5;
/** grip × fingers × one-arm together count at most this much. */
export const HOLD_CAP = 2;
/** The type of hang: grip × fingers × one-arm (see the top of this file). */
export function holdFactor(s: Hold) {
  return Math.min(HOLD_CAP, (GRIP_FACTOR[s.grip] ?? 1) * (FINGER_FACTOR[s.fingers] ?? 1) * (s.mode === 'hang' && s.hands !== 'both' ? ONE_ARM : 1));
}

/** Each hold counts up to its target (as the database does). */
const heldOf = (h: HangResult) => Math.max(0, Math.min(h.held, h.target));
/** A set's full length: in full up to 10s, then √ (a 10s hang = 1, a 40s set = 2). */
const setTime = (t: number) => (t <= 10 ? t / 10 : Math.sqrt(t / 10));
/** Points from the sets in one session, before load, edge and hold (see the top of this file). A set ended
 *  early earns only its share: the log has just the hangs that were done, so the set's full length comes from
 *  the planned reps × hang time (or what was logged, if more). */
export function setPoints(s: Sets) {
  const sets = new Map<unknown, { held: number; target: number }>();
  for (const h of s.hangs) {
    const x = sets.get(h.set) ?? sets.set(h.set, { held: 0, target: 0 }).get(h.set)!;
    x.held += heldOf(h); x.target += Math.max(0, h.target);
  }
  const perArm = s.hands === 'both' ? 1 : 0.5; // one-arm: each arm's time at half
  const planned = (s.reps || 0) * (s.hang || 0) * (s.hands === 'LR' ? 2 : 1) * perArm;
  let p = 0;
  for (const x of sets.values()) {
    const full = Math.max(x.target * perArm, planned);
    if (full > 0) p += 10 * setTime(full) * (x.held * perArm) / full;
  }
  return p;
}
/** Raw points for one session: set points × load × edge × hold (see the top of this file). */
export function sessionWork(s: Worked) {
  return setPoints(s) * intensity(s) * edgeFactor(s.edgeMm) * holdFactor(s);
}
/** A day's raw points: the first 200 count in full, then with diminishing returns. */
export const DAY_FULL = 200;
const curve = (w: number) => (w <= DAY_FULL ? w : DAY_FULL + 75 * Math.log(1 + (w - DAY_FULL) / 75));
export const qualifies = (s: Pick<Session, 'tutS'>) => s.tutS >= MIN_TUT;
/** Points v6: a session is light at this load or less (see sessionKind). */
export const LIGHT_LOAD = 0.6;
/** Points v7: the most light sessions can earn in a day (30 Abrahangs; 210 a week). */
export const LIGHT_DAY_MAX = 30;
/** A max-strength session on one of the first 3 such days of a week counts this much. */
export const MAX_BOOST = 1.4;
/** Days a week at the usual rate (light) or boosted (max-strength). */
export const RATE_DAYS = 3;
export type Kind = 'light' | 'max' | '';
type Kinded = Load & Pick<Session, 'edgeMm' | 'hang' | 'rest'>;
/** What a session was, from its settings alone (never its protocol's name, apart from the Abrahangs and
 *  Warm-up load rules in intensity): light (load 60% or less), max-strength (hangs of 15s or less with 30s+
 *  rest, at least bodyweight on 20mm: load × edge ≥ 1), or neither. The database's session_kind() is the same. */
export function sessionKind(s: Kinded): Kind {
  const load = intensity(s);
  if (load <= LIGHT_LOAD) return 'light';
  return s.hang <= 15 && s.rest >= 30 && load * edgeFactor(s.edgeMm) >= 1 ? 'max' : '';
}
/** Points × this when there were real sessions on at least REGULAR_DAYS of the 7 days before. */
export const REGULAR_BONUS = 1.1, REGULAR_DAYS = 2;

/** The scoring day (YYYY-MM-DD in Sydney time, same as the database). */
export function scoringDay(iso: string) { const p = tzParts(new Date(iso)); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; }
/** The scoring day `n` days after `day` (calendar days, so daylight saving doesn't matter). */
export function shiftDay(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}
// same order as the database: by time, then id. A session not saved yet (no id) comes after a saved one at the same time.
const before = (a: Pick<Session, 'createdAt'> & { id?: string }, b: Pick<Session, 'createdAt'> & { id?: string }) => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && (b.id == null || (a.id != null && a.id < b.id)));
const WEEK_MS = 9 * 864e5; // a quick filter before working out Sydney days: more than the 7 days looked back, with room for time zones

/** Monday of the scoring week that `day` is in (Sydney calendar days, like the day itself). */
export function scoringWeek(day: string) { return shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7)); }
/** The rate a max-strength session scores at (see sessionKind): boosted if it's the day's first max-strength
 *  real session (points v8) and fewer than 3 earlier days this week (Monday–Sunday) had one. It depends on the
 *  other sessions' settings, never their points. Anything else is ×1 (light sessions score by lightUnits). */
export function sessionRate(s: Kinded & Pick<Session, 'createdAt'> & { id?: string }, others: readonly (Kinded & Pick<Session, 'createdAt' | 'tutS'> & { id?: string })[]) {
  if (sessionKind(s) !== 'max') return 1;
  const day = scoringDay(s.createdAt), from = scoringWeek(day), t = +new Date(s.createdAt), days = new Set<string>();
  for (const o of others) {
    if (o === s || !qualifies(o) || Math.abs(+new Date(o.createdAt) - t) > WEEK_MS || sessionKind(o) !== 'max') continue;
    const d = scoringDay(o.createdAt);
    if (d === day && before(o, s)) return 1; // a later max-strength session that day isn't boosted
    if (d >= from && d < day) days.add(d);
  }
  return days.size < RATE_DAYS ? MAX_BOOST : 1;
}
/** A light session's points before the daily cap: 1 for every 10 seconds held (one standard Abrahang). A one-arm
 *  hang's time counts half, per arm, so left + right together count like one two-arm hang. */
export const lightUnits = (s: Pick<Session, 'tutS' | 'hands'>) => (s.tutS * (s.hands === 'both' ? 1 : 0.5)) / 10;

/** Trained regularly: real sessions on at least 2 different days of the 7 before `day`. */
export function trainedRegularly(day: string, others: readonly Pick<Session, 'createdAt' | 'tutS'>[]) {
  const from = shiftDay(day, -7), t = +new Date(day);
  const days = new Set<string>();
  for (const o of others) {
    if (!qualifies(o) || Math.abs(+new Date(o.createdAt) - t) > WEEK_MS) continue;
    const d = scoringDay(o.createdAt);
    if (d >= from && d < day) days.add(d);
  }
  return days.size >= REGULAR_DAYS;
}

/** Points for `s`, given the same climber's other sessions (any day: earlier the same day for what it adds,
 *  earlier this week for its rate, the 7 days before for the regular-training bonus). A light session earns
 *  what it adds to the day's light points (lightUnits, at most LIGHT_DAY_MAX a day) and nothing else; every
 *  other session is scored as if the day's light sessions weren't there (they don't take its show-up 5 or PB 10). */
export function sessionPoints(s: Scored, others: readonly Scored[] = []) {
  const day = scoringDay(s.createdAt), t = +new Date(s.createdAt);
  const near = others.filter(o => o !== s && (o.id == null || o.id !== s.id) && Math.abs(+new Date(o.createdAt) - t) <= WEEK_MS);
  const earlier = near.filter(o => before(o, s) && scoringDay(o.createdAt) === day);
  const light = (x: Scored) => sessionKind(x) === 'light';
  if (light(s)) {
    const l0 = earlier.filter(light).reduce((a, o) => a + lightUnits(o), 0);
    return Math.round(Math.min(LIGHT_DAY_MAX, l0 + lightUnits(s)) - Math.min(LIGHT_DAY_MAX, l0));
  }
  const heavier = earlier.filter(o => !light(o));
  const work = (x: Scored) => sessionWork(x) * sessionRate(x, near); // only earlier days count for the rate, so x itself never does
  const w0 = heavier.reduce((a, o) => a + work(o), 0);
  const gain = curve(w0 + work(s)) - curve(w0);
  const showUp = qualifies(s) && !heavier.some(qualifies) ? 5 : 0;
  const pb = s.isPb && !heavier.some(o => o.isPb) ? 10 : 0;
  return Math.round(showUp + gain * (trainedRegularly(day, near) ? REGULAR_BONUS : 1) + pb);
}
/** Re-score `userId`'s sessions on `day` and the 7 days after it in place, after a save, edit or delete
 *  (later sessions that day depend on what came before, the rest of the week's on how many max-strength
 *  days came before, and the next week's on whether you trained). */
export function rescoreFrom(sessions: Session[], userId: string, day: string) {
  const mine = sessions.filter(s => s.userId === userId), last = shiftDay(day, 7);
  for (const s of mine) { const d = scoringDay(s.createdAt); if (d >= day && d <= last) s.points = sessionPoints(s, mine); }
}

/** Load, edge, grip, fingers and hang-or-lift can be changed for this long after a session, then they're
 *  locked so points can't be raised later (the database enforces the same). A finished season is locked too. */
export const EDIT_HOURS = 24;
export const scoringLocked = (s: Pick<Session, 'createdAt'>, now = new Date()) =>
  +now - +new Date(s.createdAt) > EDIT_HOURS * 3600e3 || +new Date(s.createdAt) < +seasonOf(now).start;

/** Whole % only (finer values would reveal bodyweight), kept inside the 10–400% the database accepts
 *  so an extreme assist or added weight can't make a session impossible to save. */
export const loadPct = (bw: number | null, add: number, assist: number) =>
  bw && bw > 0 ? Math.min(400, Math.max(10, Math.round(((bw + add - assist) / bw) * 100))) : null;
/** No-hang lifts: weight lifted per hand × 2 as % of bodyweight (the same scale as a two-arm hang). */
export const liftPct = (bw: number | null, liftKg: number) =>
  bw && bw > 0 ? Math.min(400, Math.max(10, Math.round(((2 * liftKg) / bw) * 100))) : null;

/** Monday 00:00 (local time) of the week containing d. */
export function weekStart(d: Date) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
/** Add whole calendar days in local time. Unlike adding 864e5 ms, this is correct across daylight-saving changes. */
export function addDays(d: Date | number, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
/** Parse a "YYYY-MM-DD" day key as local midnight (new Date('YYYY-MM-DD') would be UTC). */
export function parseDayKey(k: string) { const [y, m, d] = k.split('-').map(Number); return new Date(y!, m! - 1, d!); }

/** Week start (ms) → how many different days that week had a real session. */
function trainingDaysPerWeek(sessions: Pick<Session, 'createdAt' | 'tutS'>[]) {
  const days = new Map<number, Set<string>>();
  for (const s of sessions) {
    if (!qualifies(s)) continue;
    const d = new Date(s.createdAt), w = +weekStart(d);
    (days.get(w) ?? days.set(w, new Set()).get(w)!).add(dayKey(d));
  }
  return new Map([...days].map(([w, ds]) => [w, ds.size]));
}
/** The longest run ever of consecutive weeks with real sessions on at least 2 different days. */
export function bestWeekStreak(sessions: Pick<Session, 'createdAt' | 'tutS'>[]) {
  const good = [...trainingDaysPerWeek(sessions)].filter(([, n]) => n >= 2).map(([w]) => w).sort((a, b) => a - b);
  let best = 0, run = 0;
  good.forEach((w, i) => { run = i > 0 && +addDays(good[i - 1]!, 7) === w ? run + 1 : 1; best = Math.max(best, run); });
  return best;
}
/** Consecutive weeks (ending this week or last) with real sessions on at least 2 different days. */
export function weekStreak(sessions: Pick<Session, 'createdAt' | 'tutS'>[], now = new Date()) {
  const counts = trainingDaysPerWeek(sessions);
  let w = weekStart(now), n = 0;
  if ((counts.get(+w) ?? 0) < 2) w = addDays(w, -7); // this week isn't over yet — don't break the streak
  while ((counts.get(+w) ?? 0) >= 2) { n++; w = addDays(w, -7); }
  return n;
}

/** Longest run of consecutive calendar days with a session. */
export function bestDayRun(days: Set<string>) {
  let best = 0;
  for (const d of days) {
    const prev = addDays(parseDayKey(d), -1);
    if (days.has(dayKey(prev))) continue;
    let n = 1; const x = parseDayKey(d);
    for (;;) { x.setDate(x.getDate() + 1); if (days.has(dayKey(x))) n++; else break; }
    best = Math.max(best, n);
  }
  return best;
}
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const isCrimp = (g: string) => /crimp/i.test(g);
export const maxBy = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((m, x) => Math.max(m, f(x)), -Infinity);

// ---------- leaderboard categories ----------
export interface Category { id: string; icon: string; name: string; desc: string; unit: string; lower?: boolean; group: string;
  value: (mine: Session[], all: Session[], now: Date) => number | null;
  /** Works over any stretch of time: the Ranks page shows it for this week, month, season or the last 90 days
   *  (see rankRows), and `value` only looks at the sessions it's given. */
  periodic?: boolean; }
const days = (n: number, now: Date) => +now - n * 864e5;
const recent = (xs: Session[], n: number, now: Date) => xs.filter(s => +new Date(s.createdAt) >= days(n, now));
/** Points from sessions at or after `from` (ms); null when there are none, so empty climbers stay off the board. */
const pointsSince = (xs: Session[], from: number) => { const ys = xs.filter(s => +new Date(s.createdAt) >= from); return ys.length ? ys.reduce((a, s) => a + s.points, 0) : null; };
// strength boards compare two-arm hangs (one-arm hangs have their own board)
const maxHang = (xs: Session[]) => xs.filter(s => s.mode === 'hang' && s.hands === 'both' && s.hang <= 15 && s.fullHangs > 0 && !isBar(s.protocolKey)); // a bar isn't a board
/** Best load (% bodyweight) on a two-arm ≤15s hang with one grip type. */
const gripBest = (xs: Session[], grip: string) => { const v = maxBy(maxHang(xs).filter(s => s.grip === grip && s.loadPct != null), s => s.loadPct!); return isFinite(v) ? v : null; };
/** Sets where every hang (both hands, every rep) was held full time. */
export function completedSets(s: Pick<Session, 'hangs'>) {
  const ok = new Map<number, boolean>();
  for (const h of s.hangs) ok.set(h.set, (ok.get(h.set) ?? true) && h.full);
  return [...ok.values()].filter(Boolean).length;
}

export const CATEGORIES: Category[] = [
  // Overall stays first: it's the default board (placeOf, the #1 overall crown).
  { id: 'overall', icon: 'award', name: 'Overall', group: 'Points', unit: 'pts', desc: 'Points over the last 28 days + streak bonus',
    value: (m, _a, now) => recent(m, 28, now).reduce((a, s) => a + s.points, 0) + 15 * weekStreak(m, now) },
  { id: 'loadpct', periodic: true, icon: 'bolt', name: '% Bodyweight', group: 'Strength', unit: '%', desc: 'Best load on a two-arm ≤15s hang, as % of bodyweight',
    value: m => { const v = maxBy(maxHang(m).filter(s => s.loadPct != null), s => s.loadPct!); return isFinite(v) ? v : null; } },
  { id: 'added', periodic: true, icon: 'add', name: 'Added weight', group: 'Strength', unit: 'kg', desc: 'Heaviest added weight on a two-arm ≤15s hang, 18–22mm edge',
    value: m => { const v = maxBy(maxHang(m).filter(s => s.edgeMm >= 18 && s.edgeMm <= 22), s => s.addedKg - s.assistKg); return isFinite(v) ? v : null; } },
  { id: 'edge', periodic: true, icon: 'edge', name: 'Smallest edge', group: 'Strength', unit: 'mm', lower: true, desc: 'Smallest edge held full time for 5s or more, at bodyweight or more',
    value: m => { const xs = m.filter(s => s.mode === 'hang' && s.assistKg === 0 && s.fullHangs > 0 && s.hang >= 5 && !isBar(s.protocolKey)); return xs.length ? Math.min(...xs.map(s => s.edgeMm)) : null; } },
  { id: 'onearm', periodic: true, icon: 'fingers', name: 'One-arm', group: 'Strength', unit: 's', desc: 'Longest single one-arm hang at bodyweight or more (no assist)',
    value: m => { const v = maxBy(m.filter(s => s.mode === 'hang' && s.assistKg === 0).flatMap(s => s.hangs.filter(h => h.hand !== 'both')), h => h.held); return isFinite(v) ? v : null; } },
  { id: 'lift', periodic: true, icon: 'lift', name: 'No-hang lift', group: 'Strength', unit: 'kg', desc: 'Heaviest no-hang lift held full time',
    value: m => { const v = maxBy(m.filter(s => s.mode === 'lift' && s.fullHangs > 0), s => s.liftKg); return isFinite(v) ? v : null; } },
  { id: 'half', periodic: true, icon: 'half', name: 'Half crimp', group: 'Grip type', unit: '%', desc: 'Best half-crimp load as % of bodyweight', value: m => gripBest(m, 'Half crimp') },
  { id: 'fullc', periodic: true, icon: 'full', name: 'Full crimp', group: 'Grip type', unit: '%', desc: 'Best full-crimp load as % of bodyweight', value: m => gripBest(m, 'Full crimp') },
  { id: 'openh', periodic: true, icon: 'open', name: 'Open hand', group: 'Grip type', unit: '%', desc: 'Best open-hand load as % of bodyweight', value: m => gripBest(m, 'Open') },
  { id: 'drag', periodic: true, icon: 'drag', name: 'Drag', group: 'Grip type', unit: '%', desc: 'Best drag load as % of bodyweight', value: m => gripBest(m, 'Drag') },
  { id: 'pinch', periodic: true, icon: 'pinch', name: 'Pinch', group: 'Grip type', unit: '%', desc: 'Best pinch load as % of bodyweight', value: m => gripBest(m, 'Pinch') },
  { id: 'sloper', periodic: true, icon: 'sloper', name: 'Sloper', group: 'Grip type', unit: '%', desc: 'Best sloper load as % of bodyweight', value: m => gripBest(m, 'Sloper') },
  { id: 'tut', periodic: true, icon: 'hang', name: 'Hang time', group: 'Volume', unit: 's', desc: 'Time under tension',
    value: m => m.reduce((a, s) => a + s.tutS, 0) },
  { id: 'sets', periodic: true, icon: 'sets', name: 'Sets', group: 'Volume', unit: '', desc: 'Sets with every hang held full time',
    value: m => m.reduce((a, s) => a + completedSets(s), 0) },
  { id: 'hangs', periodic: true, icon: 'mountain', name: 'Total hangs', group: 'Volume', unit: '', desc: 'Hangs held full time',
    value: m => m.reduce((a, s) => a + s.fullHangs, 0) },
  { id: 'streak', icon: 'streak', name: 'Weekly streak', group: 'Consistency', unit: 'wks', desc: 'Consecutive weeks training on 2+ days',
    value: (m, _a, now) => weekStreak(m, now) },
  { id: 'consist', periodic: true, icon: 'calendar', name: 'Days trained', group: 'Consistency', unit: '', desc: `Days with ${MIN_TUT}s or more under tension`,
    value: m => new Set(m.filter(qualifies).map(s => dayKey(new Date(s.createdAt)))).size },
  { id: 'improved', icon: 'chart', name: 'Most improved', group: 'Consistency', unit: '%', desc: 'Best load %BW this month vs the month before',
    value: (m, _a, now) => {
      const a = maxBy(maxHang(recent(m, 30, now)).filter(s => s.loadPct != null), s => s.loadPct!);
      const b = maxBy(maxHang(m.filter(s => { const t = +new Date(s.createdAt); return t < days(30, now) && t >= days(60, now); })).filter(s => s.loadPct != null), s => s.loadPct!);
      return isFinite(a) && isFinite(b) && b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null;
    } },
  { id: 'week', icon: 'calendar', name: 'This week', group: 'Points', unit: 'pts', desc: 'Points since Monday',
    value: (m, _a, now) => pointsSince(m, +weekStart(now)) },
  { id: 'month', icon: 'calendar', name: 'This month', group: 'Points', unit: 'pts', desc: 'Points since the 1st of the month',
    value: (m, _a, now) => pointsSince(m, +new Date(now.getFullYear(), now.getMonth(), 1)) },
  { id: 'season', icon: 'crown', name: 'This season', group: 'Points', unit: 'pts', desc: 'Points this season. The winner is crowned season champion',
    value: (m, _a, now) => { const se = seasonOf(now), xs = m.filter(x => inSeason(x, se)); return xs.length ? Math.round(xs.reduce((a, x) => a + x.points, 0)) : null; } },
];

/** Most-used protocol (warm-ups don't count). Ties go to the one used most recently. */
export function favouriteProtocol(sessions: Session[]): { key: string; name: string; count: number; pct: number } | null {
  const xs = sessions.filter(s => s.protocolKey !== 'warm');
  if (!xs.length) return null;
  const tally = new Map<string, { name: string; count: number; last: string }>();
  for (const s of xs) {
    const t = tally.get(s.protocolKey) ?? { name: s.protocolName, count: 0, last: '' };
    t.count++; if (s.createdAt > t.last) { t.last = s.createdAt; t.name = s.protocolName; }
    tally.set(s.protocolKey, t);
  }
  const [key, best] = [...tally.entries()].sort((a, b) => b[1].count - a[1].count || b[1].last.localeCompare(a[1].last))[0]!;
  return { key, name: best.name, count: best.count, pct: Math.round((best.count / xs.length) * 100) };
}

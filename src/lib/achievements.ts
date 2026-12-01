import type { Session } from './types';
import { bestWeekStreak, dayKey, isCrimp, parseDayKey, qualifies } from './scoring';
import { seasonOf } from './seasons';
import { FEELS, GRIPS, isBar } from './protocols';
import { SPECIES_ORDER, type BirdWeek } from './flock';

export const TIER_NAMES = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grand Master', 'GOAT'];
export const TIER_COLOURS = ['#8a8f94', '#c8814a', '#c9d1d9', '#f2c14e', '#9fd8d1', '#2ecc71', '#7ad7f0', '#b48cff', '#ff5a8a', '#ffd700'];

export interface Ctx {
  sessions: Session[];      // mine, any order
  flags: Record<string, any>; // one-off event flags + counters kept in private settings
  hasAvatar: boolean;
  customBoards: number; customProtocols: number;
  heartsReceived: number; commentsGiven: number;
  pointsTotal: number;
  seasonsWon?: number;
}
export interface Tiered { icon: string; name: string; desc: string; thresholds: number[]; lower?: boolean; value: (c: Ctx) => number | null;
  /** Raised when the rule is tightened, so tiers earned under the old rule are worked out again (see recheckSeen). */
  rev?: number; }
export interface OneOff { icon: string; name: string; desc: string; secret?: boolean; hint?: string; got: (c: Ctx) => boolean; }

/** Sessions needed at a level before a "best" badge counts it: one lucky hang isn't enough. */
export const REPEATS = 3;
/** The level reached in at least REPEATS different sessions (one value per session), or null. */
const repeated = (perSession: number[], lower = false) => {
  if (perSession.length < REPEATS) return null;
  const sorted = [...perSession].sort((a, b) => (lower ? a - b : b - a));
  return sorted[REPEATS - 1]!;
};
const hr = (s: Session) => new Date(s.createdAt).getHours();

export const TIERED: Tiered[] = [
  { icon: '🧗', name: 'Sessions', desc: 'Complete hangboard sessions.', thresholds: [1, 5, 10, 25, 50, 100, 200, 365, 500, 1000], value: c => c.sessions.length },
  { icon: '🔥', name: 'Week streak', desc: 'Your longest run of consecutive weeks training on at least 2 different days.', thresholds: [1, 2, 4, 8, 12, 20, 26, 40, 52, 104], value: c => bestWeekStreak(c.sessions) },
  { icon: '🏔️', name: 'Total hangs', desc: "Every hang you've logged, all time.", thresholds: [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000], value: c => c.sessions.reduce((a, s) => a + s.totalHangs, 0) },
  { icon: '🏋️', name: 'Added weight', desc: 'Added weight held full time on a two-arm ≤15s hang on an 18–22mm edge (the Added weight board’s standard), in 3 different sessions (kg).', thresholds: [2.5, 5, 10, 15, 20, 25, 30, 40, 50, 60], rev: 1,
    value: c => repeated(c.sessions.filter(s => s.mode === 'hang' && s.hands === 'both' && s.hang <= 15 && s.edgeMm >= 18 && s.edgeMm <= 22 && s.fullHangs > 0 && s.addedKg > 0).map(s => s.addedKg)) },
  { icon: '📏', name: 'Smallest edge', desc: 'Smallest edge held full time for 5s or more at bodyweight, in 3 different sessions (mm).', lower: true, thresholds: [25, 20, 18, 15, 14, 12, 10, 8, 6, 5], rev: 1,
    value: c => repeated(c.sessions.filter(s => s.mode === 'hang' && s.assistKg === 0 && s.hang >= 5 && s.fullHangs > 0 && !isBar(s.protocolKey)).map(s => s.edgeMm), true) },
  { icon: '⏱', name: 'Longest hang', desc: 'Longest hang at bodyweight or more (no assist), any edge, held in 3 different sessions (seconds). No-hang lifts and Dead Hangs on a bar don’t count.', thresholds: [10, 20, 30, 45, 60, 75, 90, 120, 150, 180], rev: 1,
    value: c => repeated(c.sessions.filter(s => s.mode === 'hang' && s.assistKg === 0 && s.hangs.length && !isBar(s.protocolKey)).map(s => Math.max(...s.hangs.map(h => h.held)))) },
  { icon: '🌱', name: 'Abrahang days', desc: "Days you've done Abrahangs.", thresholds: [1, 7, 14, 30, 60, 100, 150, 200, 300, 365], value: c => new Set(c.sessions.filter(s => s.protocolKey === 'abra' && qualifies(s)).map(s => dayKey(new Date(s.createdAt)))).size },
  { icon: '🐒', name: 'Dead Hang days', desc: "Days you've done Dead Hangs.", thresholds: [1, 7, 14, 30, 60, 100, 150, 200, 300, 365], value: c => new Set(c.sessions.filter(s => s.protocolKey === 'dead' && qualifies(s)).map(s => dayKey(new Date(s.createdAt)))).size },
  { icon: '🤏', name: 'Crimp sessions', desc: 'Sessions using half or full crimp.', thresholds: [1, 5, 10, 25, 50, 75, 100, 150, 200, 300], value: c => c.sessions.filter(s => isCrimp(s.grip)).length },
  { icon: '✋', name: 'Open-hand sessions', desc: 'Sessions using open hand.', thresholds: [1, 5, 10, 25, 50, 75, 100, 150, 200, 300], value: c => c.sessions.filter(s => s.grip === 'Open').length },
  { icon: '🤚', name: 'Drag sessions', desc: 'Sessions using a drag grip.', thresholds: [1, 5, 10, 25, 50, 75, 100, 150, 200, 300], value: c => c.sessions.filter(s => s.grip === 'Drag').length },
  { icon: '🤌', name: 'Pinch sessions', desc: 'Sessions using a pinch grip.', thresholds: [1, 5, 10, 25, 50, 75, 100, 150, 200, 300], value: c => c.sessions.filter(s => s.grip === 'Pinch').length },
  { icon: '🫳', name: 'Sloper sessions', desc: 'Sessions using a sloper.', thresholds: [1, 5, 10, 25, 50, 75, 100, 150, 200, 300], value: c => c.sessions.filter(s => s.grip === 'Sloper').length },
  { icon: '☝️', name: 'One-arm hangs', desc: 'Single-arm hangs completed. No-hang lifts don’t count.', thresholds: [1, 5, 10, 25, 50, 100, 150, 250, 400, 600], rev: 1, value: c => c.sessions.filter(s => s.mode === 'hang').reduce((a, s) => a + s.hangs.filter(h => h.hand !== 'both' && h.full).length, 0) },
  { icon: '🪨', name: 'No-hang lift', desc: 'No-hang lift managed in 3 different sessions (kg).', thresholds: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100], value: c => repeated(c.sessions.filter(s => s.mode === 'lift' && s.fullHangs > 0).map(s => s.liftKg)) },
  { icon: '⏳', name: 'Time on the board', desc: 'Total minutes under tension, all time.', thresholds: [5, 15, 30, 60, 120, 240, 500, 1000, 2000, 5000], value: c => Math.floor(c.sessions.reduce((a, s) => a + (s.tutS || 0), 0) / 60) },
  { icon: '📅', name: 'Training days', desc: 'Different days you trained (15s or more under tension).', thresholds: [1, 7, 14, 30, 60, 100, 150, 200, 300, 365], value: c => new Set(c.sessions.filter(qualifies).map(s => dayKey(new Date(s.createdAt)))).size },
  { icon: '👑', name: 'Seasons won', desc: 'Finish a season (Summer, Autumn, Winter or Spring) with the most points.', thresholds: [1, 2, 3, 4, 6, 8, 10, 12, 16, 20], value: c => c.seasonsWon ?? 0 },
  { icon: '💎', name: 'Points', desc: 'All-time points earned.', thresholds: [50, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000], value: c => c.pointsTotal },
];

const sameProtoRun = (ss: Session[]) => {
  const byDay = new Map<string, Set<string>>();
  for (const s of ss) { const k = dayKey(new Date(s.createdAt)); (byDay.get(k) ?? byDay.set(k, new Set()).get(k)!).add(s.protocolKey); }
  for (const [k, protos] of byDay) for (const p of protos) {
    let n = 1; const d = parseDayKey(k);
    while (n < 7) { d.setDate(d.getDate() + 1); if (byDay.get(dayKey(d))?.has(p)) n++; else break; }
    if (n >= 7) return true;
  }
  return false;
};
/** Times seed has to be dropped in the flock's clearing for Seed Funding. */
export const SEED_FEEDS = 1000;
/** Days off before coming back earns Comeback Kid. */
export const COMEBACK_DAYS = 30;
/** Calendar days from one session to the next of at least COMEBACK_DAYS (in days, so daylight saving can't shift it). */
const cameBack = (ss: Session[]) => {
  const days = [...new Set(ss.map(s => +parseDayKey(dayKey(new Date(s.createdAt)))))].sort((a, b) => a - b);
  return days.some((d, i) => i > 0 && Math.round((d - days[i - 1]!) / 864e5) >= COMEBACK_DAYS);
};
/** Every grip on one day. */
const allGripsOneDay = (ss: Session[]) => {
  const byDay = new Map<string, Set<string>>();
  for (const s of ss) { const k = dayKey(new Date(s.createdAt)); (byDay.get(k) ?? byDay.set(k, new Set()).get(k)!).add(s.grip); }
  return [...byDay.values()].some(g => GRIPS.every(([name]) => g.has(name)));
};
const onDay = (s: Session, f: (d: Date) => boolean) => f(new Date(s.createdAt));
/** Every species ticked off in a flag kept as species → anything. */
const allSpecies = (x: Record<string, unknown> | undefined) => SPECIES_ORDER.every(sp => x?.[sp] != null);

export const ONE_OFFS: OneOff[] = [
  { icon: '👶', name: 'First Hang', desc: 'Complete your very first session.', got: c => c.sessions.length > 0 },
  { icon: '📸', name: 'Say Cheese', desc: 'Upload a profile photo.', got: c => c.hasAvatar },
  { icon: '🪵', name: 'Board Collector', desc: 'Add your own hangboard.', got: c => c.customBoards > 0 },
  { icon: '🛠️', name: 'Mad Scientist', desc: 'Create a custom protocol.', got: c => c.customProtocols > 0 },
  { icon: '🌅', name: 'Dawn Patrol', desc: 'Finish a session before 6am.', got: c => c.sessions.some(s => hr(s) < 6 && hr(s) >= 4) },
  { icon: '🦉', name: 'Night Owl', desc: 'Finish a session after 11pm.', got: c => c.sessions.some(s => hr(s) >= 23) },
  { icon: '💯', name: 'Perfect Session', desc: 'Every hang held full time on Max Hangs.', got: c => c.sessions.some(s => s.protocolKey === 'max' && s.totalHangs > 0 && s.fullHangs === s.totalHangs) },
  { icon: '🙌', name: 'Ambidextrous', desc: 'Left and right within 5% in a one-arm session.', got: c => c.sessions.some(s => { const L = s.hangs.filter(h => h.hand === 'L').reduce((a, h) => a + h.held, 0), R = s.hangs.filter(h => h.hand === 'R').reduce((a, h) => a + h.held, 0); return L > 0 && R > 0 && Math.abs(L - R) / Math.max(L, R) <= 0.05; }) },
  { icon: '⚡', name: 'Speedrun', desc: 'Finish a ⚡ Quick Sesh session.', got: c => c.sessions.some(s => s.protocolKey === 'jlmh') },
  { icon: '🏅', name: 'PB Machine', desc: 'Set 3 personal bests in one week.', got: c => { const pbs = c.sessions.filter(s => s.isPb).map(s => +new Date(s.createdAt)).sort((a, b) => a - b); return pbs.some((t, i) => pbs[i + 2] !== undefined && pbs[i + 2]! - t <= 7 * 864e5); } },
  { icon: '💬', name: 'Hype Squad', desc: "Comment on 10 other climbers' sessions.", got: c => c.commentsGiven >= 10 },
  { icon: '❤️', name: 'Heart Throb', desc: 'Get 50 hearts on your activity.', got: c => c.heartsReceived >= 50 },
  // secrets
  { secret: true, icon: '🫠', name: 'Let It Go', desc: 'Let go early 5 times in one session.', hint: 'Sometimes you just have to…', got: c => c.sessions.some(s => s.hangs.filter(h => !h.full).length >= 5) },
  { secret: true, icon: '😭', name: 'Feelings Valid', desc: 'Finish a session after picking 😭 as your mood.', hint: 'Cry, then crimp.', got: c => c.sessions.some(s => s.feel === '😭') },
  { secret: true, icon: '🏳️', name: 'Dramatic Exit', desc: 'Give up within 10 seconds of starting.', hint: 'Not today, Satan.', got: c => !!c.flags.dramaticExit },
  { secret: true, icon: '🎄', name: 'Ho Ho Hang', desc: 'Hang on Christmas Day.', hint: 'Santa crimps too.', got: c => c.sessions.some(s => { const d = new Date(s.createdAt); return d.getMonth() === 11 && d.getDate() === 25; }) },
  { secret: true, icon: '🐸', name: 'Leap Hang', desc: 'Hang on February 29th.', hint: 'Only every four years…', got: c => c.sessions.some(s => { const d = new Date(s.createdAt); return d.getMonth() === 1 && d.getDate() === 29; }) },
  { secret: true, icon: '🌚', name: '3am Thoughts', desc: 'Finish a session between 3 and 4am.', hint: "Can't sleep? Hang.", got: c => c.sessions.some(s => hr(s) === 3) },
  { secret: true, icon: '🔁', name: 'Groundhog Day', desc: 'Same protocol, 7 days in a row.', hint: 'Again. Again. Again.', got: c => sameProtoRun(c.sessions) },
  { secret: true, icon: '🐌', name: 'Slow Burn', desc: 'Stay paused for 30+ minutes mid-session.', hint: 'Take your time…', got: c => !!c.flags.slowBurn },
  { secret: true, icon: '😎', name: 'Nice.', desc: 'Finish a session with exactly 69s under tension.', hint: 'Nice.', got: c => c.sessions.some(s => s.tutS === 69) },
  { secret: true, icon: '🌀', name: 'Spin Cycle', desc: 'Change your accent colour 10 times in one day.', hint: 'Indecisive? Fabulous.', got: c => !!c.flags.spinCycle },
  { secret: true, icon: '👀', name: 'Peeping Tom', desc: 'Check the leaderboard 20 times in a day.', hint: 'Obsessed? Never.', got: c => !!c.flags.peepingTom },
  { secret: true, icon: '🧂', name: 'Chalk Bucket', desc: 'Tap the “Chalk up” text 10 times during get-ready.', hint: 'Too much chalk is never enough.', got: c => !!c.flags.chalkBucket },
  { secret: true, icon: '🌾', name: 'Seed Funding', desc: `Drop seed for the birds ${SEED_FEEDS} times.`, hint: 'Invest in the flock.', got: c => (c.flags.seedTaps ?? 0) >= SEED_FEEDS },
  { secret: true, icon: '🍽️', name: 'Bird Buffet', desc: `Feed a bird of every species (all ${SPECIES_ORDER.length}) with seed you dropped.`, hint: 'Something for every beak.', got: c => allSpecies(c.flags.birdsFed) },
  { secret: true, icon: '🔭', name: 'Twitcher', desc: `Bring a bird to the flock in every species’ week (all ${SPECIES_ORDER.length}; the all-birds week doesn’t count).`, hint: 'Tick them all off.', got: c => allSpecies(c.flags.birdsEarned) },
  { secret: true, icon: '🪃', name: 'Comeback Kid', desc: `Train again after ${COMEBACK_DAYS} or more days off.`, hint: 'It always comes back.', got: c => cameBack(c.sessions) },
  { secret: true, icon: '🎰', name: 'One-Armed Bandit', desc: 'Hold a one-arm hang full time with added weight.', hint: 'Pull the lever. With one arm.',
    got: c => c.sessions.some(s => s.mode === 'hang' && s.addedKg > 0 && s.hangs.some(h => h.hand !== 'both' && h.full)) },
  { secret: true, icon: '⏰', name: 'Buzzer Beater', desc: 'Finish a session in the last hour of a season.', hint: 'Cutting it fine.',
    got: c => c.sessions.some(s => { const t = new Date(s.createdAt); return +seasonOf(t).end - +t <= 3600e3; }) },
  { secret: true, icon: '🎲', name: 'Grip Roulette', desc: `Use all ${GRIPS.length} grips on the same day.`, hint: 'One of everything, please.', got: c => allGripsOneDay(c.sessions) },
  { secret: true, icon: '🪞', name: 'Mirror Mirror', desc: 'Heart your own session.', hint: 'Who’s the strongest of them all?', got: c => !!c.flags.mirrorMirror },
  { secret: true, icon: '💍', name: 'Mood Ring', desc: `Pick every mood (all ${FEELS.length}) at least once.`, hint: 'All the feels.', got: c => FEELS.every(f => c.sessions.some(s => s.feel === f)) },
  { secret: true, icon: '🐈‍⬛', name: 'Friday the 13th', desc: 'Hang on a Friday the 13th.', hint: 'Unlucky for some.', got: c => c.sessions.some(s => onDay(s, d => d.getDay() === 5 && d.getDate() === 13)) },
  { secret: true, icon: '🎆', name: 'New Year, New Me', desc: 'Hang on New Year’s Day.', hint: 'Resolutions start now.', got: c => c.sessions.some(s => onDay(s, d => d.getMonth() === 0 && d.getDate() === 1)) },
];

export function tierOf(v: number | null, t: number[], lower?: boolean) {
  if (v == null) return 0;
  return t.filter(x => (lower ? v <= x : v >= x)).length;
}

/** Returns names of achievements (tier-ups and one-offs) newly unlocked between two contexts. */
export function diffUnlocks(before: Ctx, after: Ctx): { icon: string; text: string }[] {
  const out: { icon: string; text: string }[] = [];
  for (const a of TIERED) {
    const b = tierOf(a.value(before), a.thresholds, a.lower), n = tierOf(a.value(after), a.thresholds, a.lower);
    if (n > b) out.push({ icon: a.icon, text: `${a.name} → ${TIER_NAMES[n - 1]}` });
  }
  for (const o of ONE_OFFS) if (!o.got(before) && o.got(after)) out.push({ icon: o.icon, text: `${o.secret ? 'Secret: ' : ''}${o.name}` });
  return out;
}

/** A tiered badge's key in earned() and Settings.achSeen: `t:<name>`, plus `@<rev>` once its rule has been tightened. */
export const keyOf = (a: Tiered) => `t:${a.name}${a.rev ? `@${a.rev}` : ''}`;
/** Everything earned so far: keyOf(badge) → tier reached for tiered badges, `o:<name>` → 1 for one-offs. */
export function earned(c: Ctx): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of TIERED) { const n = tierOf(a.value(c), a.thresholds, a.lower); if (n) out[keyOf(a)] = n; }
  for (const o of ONE_OFFS) if (o.got(c)) out[`o:${o.name}`] = 1;
  return out;
}
export interface Unlock { icon: string; name: string; tier?: string; colour?: string; secret?: boolean }
/** What `now` has beyond `seen` (both from earned()): one-offs and secrets first, then tier-ups.
 *  A tier lost and earned again doesn't count twice. */
export function newUnlocks(seen: Record<string, number>, now: Record<string, number>): Unlock[] {
  const out: Unlock[] = [];
  for (const o of ONE_OFFS) if (now[`o:${o.name}`] && !seen[`o:${o.name}`]) out.push({ icon: o.icon, name: o.name, secret: o.secret });
  for (const a of TIERED) {
    const n = now[keyOf(a)] ?? 0;
    if (n > (seen[keyOf(a)] ?? 0)) out.push({ icon: a.icon, name: a.name, tier: TIER_NAMES[n - 1], colour: TIER_COLOURS[n - 1] });
  }
  return out;
}
/** The tier a badge shows: what your sessions say now, but never below one already earned (`seen` is
 *  Settings.achSeen), so deleting a session, comment or custom protocol doesn't take a badge away. */
export const shownTier = (a: Tiered, c: Ctx, seen: Record<string, number> = {}) => Math.max(tierOf(a.value(c), a.thresholds, a.lower), seen[keyOf(a)] ?? 0);
/** Whether a one-off shows as unlocked: earned now, or earned before (see shownTier). */
export const hasOneOff = (o: OneOff, c: Ctx, seen: Record<string, number> = {}) => o.got(c) || !!seen[`o:${o.name}`];
/** A badge whose rule was tightened (a new `rev`) keeps what was shown under the old rule only as far as the new
 *  rule agrees: tiers it no longer gives are dropped, and ones already celebrated don't pop up again.
 *  The old key is left alone, so a phone still on an older version can't bring the old tier back. Returns true if
 *  `seen` changed. */
export function recheckSeen(seen: Record<string, number>, now: Record<string, number>) {
  let changed = false;
  for (const a of TIERED) {
    const k = keyOf(a); if (!a.rev || k in seen) continue;
    const before = Math.max(0, ...Object.entries(seen).filter(([x]) => x === `t:${a.name}` || x.startsWith(`t:${a.name}@`)).map(([, v]) => v));
    if (!before) continue; // never earned: nothing to carry over
    seen[k] = Math.min(before, now[k] ?? 0); changed = true;
  }
  return changed;
}
/** The higher tier of each (what's been shown, merged across devices). */
export function mergeSeen(a: Record<string, number> = {}, b: Record<string, number> = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
}

/** Bump a per-day counter flag; returns the new count. */
export function bumpDaily(flags: Record<string, any>, key: string) {
  const today = dayKey(new Date());
  const c = flags[key + 'Day'] === today ? (flags[key + 'Count'] ?? 0) + 1 : 1;
  flags[key + 'Day'] = today; flags[key + 'Count'] = c;
  return c;
}

// ---- the flock's secrets: kept in flags as they happen ----
/** Seed dropped in the clearing (Seed Funding). Returns true when this drop just earned it. */
export function noteSeed(flags: Record<string, any>) {
  flags.seedTaps = (flags.seedTaps ?? 0) + 1;
  return flags.seedTaps === SEED_FEEDS;
}
/** A bird of species `sp` ate seed I dropped (Bird Buffet). Returns true the first time for each species. */
export function noteFed(flags: Record<string, any>, sp: string) {
  if (flags.birdsFed?.[sp]) return false;
  flags.birdsFed = { ...flags.birdsFed, [sp]: 1 };
  return true;
}
/** I have `birds` in this week's flock of `week` (Twitcher): ticks off the week's species, remembering which
 *  week (`weekNo`) did it. The all-birds week ticks nothing off. Returns true if it ticked a new one off. */
export function noteBirdEarned(flags: Record<string, any>, week: BirdWeek, birds: number, weekNo: number) {
  if (week === 'all' || birds < 1 || flags.birdsEarned?.[week] != null) return false;
  flags.birdsEarned = { ...flags.birdsEarned, [week]: weekNo };
  return true;
}

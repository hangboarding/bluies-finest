// Activity feed grouping. A session doesn't record the workout it came from (each exercise is saved
// as its own ordinary session), so grouping goes by time: one person's sessions, each within an hour
// of the one before, make one feed item. A workout's exercises are at most ~30 min apart (the longest
// rest plus the exercise), so a whole workout always lands in one item, as does a long evening of
// separate sessions.
import type { Comment, FeedItem } from './types';

export const GROUP_GAP_MS = 60 * 60e3;

export interface FeedGroup {
  /** The newest session's id: the item keeps the id it had when it was a single session. */
  id: string;
  userId: string;
  /** Oldest first, the order they were done in. */
  items: FeedItem[];
}

const at = (x: FeedItem) => +new Date(x.session.createdAt);

/** Group feed items (any order) into feed groups, newest group first. */
export function groupFeed(items: FeedItem[], gapMs = GROUP_GAP_MS): FeedGroup[] {
  const desc = [...items].sort((a, b) => at(b) - at(a)); // stable: ties keep their order
  const groups: { g: FeedGroup; oldest: number }[] = [], open = new Map<string, { g: FeedGroup; oldest: number }>();
  for (const x of desc) {
    const t = at(x), cur = open.get(x.session.userId);
    if (cur && cur.oldest - t <= gapMs) { cur.g.items.push(x); cur.oldest = t; continue; }
    const fresh = { g: { id: x.session.id, userId: x.session.userId, items: [x] }, oldest: t };
    groups.push(fresh); open.set(x.session.userId, fresh);
  }
  return groups.map(({ g }) => ({ ...g, items: g.items.sort((a, b) => at(a) - at(b)) }));
}

/** The group holding session `sessionId` (a notification opens the feed at a session). */
export const groupOf = (groups: FeedGroup[], sessionId: string) => groups.find(g => g.items.some(x => x.session.id === sessionId));

/** The newest session in the group: new comments go on it. */
export const newest = (g: FeedGroup) => g.items[g.items.length - 1]!;

/** Hearts on the group: each person counts once, however many of its sessions they hearted. */
export function groupLikes(g: FeedGroup): number {
  const who = new Set<string>(); let unknown = 0;
  for (const x of g.items) { if (x.likers) x.likers.forEach(u => who.add(u)); else unknown += x.likes; }
  return who.size + unknown;
}
export const groupLikedByMe = (g: FeedGroup) => g.items.some(x => x.likedByMe);

/** Every comment on the group's sessions, oldest first. */
export const groupComments = (g: FeedGroup): Comment[] =>
  g.items.flatMap(x => x.comments).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export function groupTotals(g: FeedGroup) {
  const s = g.items.map(x => x.session), sum = (f: (x: typeof s[number]) => number) => s.reduce((a, x) => a + f(x), 0);
  return {
    count: s.length,
    tutS: sum(x => x.tutS),
    points: Math.round(sum(x => x.points)),
    fullHangs: sum(x => x.fullHangs),
    totalHangs: sum(x => x.totalHangs),
    pbs: s.filter(x => x.isPb).length,
  };
}

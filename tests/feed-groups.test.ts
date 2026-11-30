// Activity feed grouping: one person's sessions, each within an hour of the one before, are one feed
// item (a workout's exercises always are), with one heart and one comment thread.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { groupFeed, groupOf, newest, groupLikes, groupLikedByMe, groupComments, groupTotals } from '../src/lib/feed-groups';
import { session } from './helpers';
import type { Comment, FeedItem, Session } from '../src/lib/types';

vi.mock('../src/main', () => ({ go: vi.fn(async () => true), ACCENTS: ['#8fb3d1'], applyTheme() {}, refreshHeader() {}, rerender: async () => {} }));

const T0 = Date.UTC(2026, 10, 25, 18); // 25 Nov 2026, 18:00 UTC
const min = (m: number) => new Date(T0 + m * 60e3).toISOString();
const item = (over: Partial<Session>, social: Partial<FeedItem> = {}): FeedItem =>
  ({ session: session(over), likes: 0, likedByMe: false, likers: [], comments: [], ...social });
const ids = (gs: ReturnType<typeof groupFeed>) => gs.map(g => g.items.map(x => x.session.id));
const cmt = (id: string, sessionId: string, m: number, userId = 'u2'): Comment => ({ id, sessionId, userId, body: id, createdAt: min(m) });

describe('groupFeed', () => {
  it('puts one person’s sessions within an hour of each other in one item, oldest first', () => {
    const gs = groupFeed([item({ id: 'c', createdAt: min(50) }), item({ id: 'b', createdAt: min(20) }), item({ id: 'a', createdAt: min(0) })]);
    expect(ids(gs)).toEqual([['a', 'b', 'c']]);
    expect(gs[0]!.id).toBe('c'); // keeps the newest session's id
  });
  it('chains: each one only needs to be within an hour of the one before', () => {
    const gs = groupFeed([0, 55, 110, 165].map(m => item({ id: `m${m}`, createdAt: min(m) })));
    expect(ids(gs)).toEqual([['m0', 'm55', 'm110', 'm165']]);
  });
  it('exactly an hour apart still groups; a minute more starts a new item', () => {
    expect(ids(groupFeed([item({ id: 'a', createdAt: min(0) }), item({ id: 'b', createdAt: min(60) })]))).toEqual([['a', 'b']]);
    expect(ids(groupFeed([item({ id: 'a', createdAt: min(0) }), item({ id: 'b', createdAt: min(61) })]))).toEqual([['b'], ['a']]);
  });
  it('never mixes people, even when their sessions are interleaved', () => {
    const gs = groupFeed([
      item({ id: 'a3', userId: 'a', createdAt: min(40) }),
      item({ id: 'b2', userId: 'b', createdAt: min(30) }),
      item({ id: 'a2', userId: 'a', createdAt: min(20) }),
      item({ id: 'b1', userId: 'b', createdAt: min(10) }),
      item({ id: 'a1', userId: 'a', createdAt: min(0) }),
    ]);
    expect(ids(gs)).toEqual([['a1', 'a2', 'a3'], ['b1', 'b2']]);
    expect(gs.map(g => g.userId)).toEqual(['a', 'b']);
  });
  it('a workout’s exercises (up to 30 min of rest apart) are one item, the next day’s workout another', () => {
    const day = 24 * 60, w = (d: number) => [0, 12, 45, 80].map(m => item({ id: `d${d}-${m}`, createdAt: min(d * day + m) }));
    expect(ids(groupFeed([...w(1), ...w(0)]))).toEqual([['d1-0', 'd1-12', 'd1-45', 'd1-80'], ['d0-0', 'd0-12', 'd0-45', 'd0-80']]);
  });
  it('sorts items given in any order, and orders groups newest first', () => {
    const gs = groupFeed([item({ id: 'x', userId: 'a', createdAt: min(0) }), item({ id: 'z', userId: 'b', createdAt: min(300) }), item({ id: 'y', userId: 'a', createdAt: min(30) })]);
    expect(ids(gs)).toEqual([['z'], ['x', 'y']]);
  });
  it('a lone session is a group of one; nothing gives nothing', () => {
    expect(ids(groupFeed([item({ id: 'solo' })]))).toEqual([['solo']]);
    expect(groupFeed([])).toEqual([]);
  });
  it('groupOf finds the item holding a session (notifications open the feed at a session)', () => {
    const gs = groupFeed([item({ id: 'a', createdAt: min(0) }), item({ id: 'b', createdAt: min(10) })]);
    expect(groupOf(gs, 'a')?.id).toBe('b');
    expect(groupOf(gs, 'nope')).toBeUndefined();
  });
});

describe('a group’s hearts, comments and totals', () => {
  const g = groupFeed([
    item({ id: 'a', createdAt: min(0), tutS: 50, points: 10.4, fullHangs: 5, totalHangs: 5, isPb: true }, { likes: 2, likers: ['u2', 'u3'], comments: [cmt('c2', 'a', 30)] }),
    item({ id: 'b', createdAt: min(20), tutS: 70, points: 20.4, fullHangs: 3, totalHangs: 6 }, { likes: 2, likers: ['u2', 'me'], likedByMe: true, comments: [cmt('c1', 'b', 25), cmt('c3', 'b', 40)] }),
  ])[0]!;
  it('counts each person who hearted once', () => expect(groupLikes(g)).toBe(3));
  it('is hearted by me if I hearted any of it', () => expect(groupLikedByMe(g)).toBe(true));
  it('shows every comment in one thread, oldest first', () => expect(groupComments(g).map(c => c.id)).toEqual(['c1', 'c2', 'c3']));
  it('new comments go on the newest session', () => expect(newest(g).session.id).toBe('b'));
  it('adds up the sessions', () => expect(groupTotals(g)).toEqual({ count: 2, tutS: 120, points: 31, fullHangs: 8, totalHangs: 11, pbs: 1 }));
  it('falls back to the plain count when who hearted isn’t known', () => {
    const old = groupFeed([{ session: session({ id: 'o' }), likes: 4, likedByMe: false, comments: [] } as any])[0]!;
    expect(groupLikes(old)).toBe(4);
  });
});

describe('the Activity page', () => {
  let S: typeof import('../src/lib/state');
  const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
  const flush = () => new Promise(r => setTimeout(r, 0));
  let liked: [string, boolean][], commented: [string, string][];

  beforeEach(async () => {
    vi.useRealTimers();
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as any;
    Element.prototype.scrollIntoView = () => {};
    localStorage.clear();
    document.body.innerHTML = '<div id="view-feed"></div><div id="toast"></div>';
    vi.resetModules();
    S = await import('../src/lib/state');
    S.state.me = { id: 'u1', name: 'Tess', avatarUrl: null, isAdmin: false, createdAt: '2026-01-01T00:00:00Z' };
    S.state.profiles = new Map([['u1', S.state.me], ['u2', { ...S.state.me, id: 'u2', name: 'Bo' }]]);
    S.state.priv = { bodyweightKg: 70, settings: {} };
    S.state.sessions = [];
    S.state.settings = S.DEFAULT_SETTINGS();
    S.state.loaded = true;
    liked = []; commented = [];
    const now = Date.now(), ago = (m: number) => new Date(now - m * 60e3).toISOString();
    const feed: FeedItem[] = [
      item({ id: 'w3', userId: 'u2', createdAt: ago(5), protocolName: 'Repeaters', note: 'Pumped!' }),
      item({ id: 'w2', userId: 'u2', createdAt: ago(20), protocolName: 'Max Hangs', isPb: true }, { likes: 1, likers: ['u1'], likedByMe: true }),
      item({ id: 'w1', userId: 'u2', createdAt: ago(30), protocolName: 'Warm-up' }, { comments: [cmt('k1', 'w1', 0, 'u1')] }),
      item({ id: 'm1', userId: 'u1', createdAt: ago(300), protocolName: 'Max Hangs' }),
    ];
    S.state.store = {
      kind: 'local', currentUserId: () => 'u1', savePrivate: async () => {},
      feed: async () => structuredClone(feed),
      setLike: async (id: string, on: boolean) => { liked.push([id, on]); },
      addComment: async (sessionId: string, body: string) => { commented.push([sessionId, body]); return { id: 'new', sessionId, userId: 'u1', body, createdAt: new Date().toISOString() }; },
    } as any;
  });
  const open = async () => { const f = await import('../src/views/feed'); await f.renderFeed($('#view-feed')); return f; };

  it('shows a workout as one item listing each session, and a lone session as before', async () => {
    await open();
    const posts = [...document.querySelectorAll<HTMLElement>('#feed .post')];
    expect(posts.map(p => p.dataset.id)).toEqual(['w3', 'm1']);
    const g = posts[0]!;
    expect(g.classList.contains('group')).toBe(true);
    expect(g.querySelector('.gsum')!.textContent).toContain('3 sessions');
    expect([...g.querySelectorAll('.glist .what')].map(x => x.firstChild!.textContent!.trim())).toEqual(['Warm-up', 'Max Hangs', 'Repeaters']);
    expect(g.querySelector('.glist li:last-child .note')!.textContent).toBe('Pumped!');
    expect(g.querySelector('.who .badge')!.textContent).toContain('PB');
    expect(g.querySelector('[data-like]')!.textContent!.trim()).toBe('1');
    expect(g.querySelector('[data-cm]')!.textContent!.trim()).toBe('1');
    expect(posts[1]!.classList.contains('group')).toBe(false);
    expect(posts[1]!.querySelector('.glist')).toBeNull();
  });
  it('un-hearting removes my heart from each session I hearted; hearting hearts every session', async () => {
    await open();
    $('.post[data-id="w3"] [data-like]').click(); await flush();
    expect(liked).toEqual([['w2', false]]);
    expect($('.post[data-id="w3"] [data-like]').textContent!.trim()).toBe('0');
    liked = [];
    $('.post[data-id="w3"] [data-like]').click(); await flush();
    expect(liked.sort()).toEqual([['w1', true], ['w2', true], ['w3', true]]);
    expect($('.post[data-id="w3"] [data-like]').textContent!.trim()).toBe('1'); // still one person
  });
  it('a failed heart is put back', async () => {
    (S.state.store as any).setLike = async (id: string) => { if (id === 'w1') throw new Error('Offline'); };
    await open();
    $('.post[data-id="w3"] [data-like]').click(); await flush(); // un-heart: only w2 is touched, fine
    $('.post[data-id="w3"] [data-like]').click(); await flush(); // heart all three: w1 fails
    expect($('.post[data-id="w3"] [data-like]').classList.contains('on')).toBe(true); // w2 and w3 saved
    expect($('#toast').textContent).toContain('Offline');
  });
  it('a new comment goes on the newest session and shows in the one thread', async () => {
    await open();
    $('.post[data-id="w3"] [data-cm]').click();
    $<HTMLInputElement>('.post[data-id="w3"] .cmts input').value = 'Nice one';
    $('.post[data-id="w3"] [data-send]').click(); await flush();
    expect(commented).toEqual([['w3', 'Nice one']]);
    expect($<HTMLInputElement>('.post[data-id="w3"] .cmts input').value).toBe(''); // sent, so the box is empty again
    expect([...document.querySelectorAll('.post[data-id="w3"] .cmt')].map(c => c.textContent)).toEqual([expect.stringContaining('k1'), expect.stringContaining('Nice one')]);
  });
  it('a notification about any session in it opens its item', async () => {
    const f = await import('../src/views/feed');
    f.focusPost('w1');
    await f.renderFeed($('#view-feed'));
    expect($('.post[data-id="w3"] .cmts').classList.contains('hide')).toBe(false);
    expect($('.post[data-id="w3"]').classList.contains('flash')).toBe(true);
  });
});

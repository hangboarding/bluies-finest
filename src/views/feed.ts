import { $, esc, avatar, relTime, toast, confirmSheet, vibrate } from '../lib/ui';
import { ic, hydrateIcons } from '../lib/icons';
import { state, profileOf, refreshShared, shownName, protoLine, saveSettings } from '../lib/state';
import { refreshNotifs } from './notifs';
import type { FeedItem } from '../lib/types';
import { edgeText } from '../lib/protocols';
import { weeklyRecap } from '../lib/recap';
import { addDays } from '../lib/scoring';
import { challengeCard, championBanner, maybeCelebrate, SHOW_FOR } from './challenge-card';
import { checkUnlocks } from './unlocks';
import { groupFeed, groupOf, newest, groupLikes, groupLikedByMe, groupComments, groupTotals, type FeedGroup } from '../lib/feed-groups';

let items: FeedItem[] = [];
let groups: FeedGroup[] = [];
let filter: 'all' | 'me' | 'pb' = 'all';
let open = '';
const liking = new Set<string>();

export async function renderFeed(root: HTMLElement) {
  feedRoot = root;
  root.innerHTML = `<div class="ptr" id="ptr" aria-hidden="true"><i class="ptr-sp"></i></div><div class="chips g g3" id="feedF" style="margin-bottom:12px">
      <span class="chip ${filter === 'all' ? 'on' : ''}" data-f="all" role="button" tabindex="0" aria-pressed="${filter === 'all'}">${ic('globe')} Everyone</span><span class="chip ${filter === 'me' ? 'on' : ''}" data-f="me" role="button" tabindex="0" aria-pressed="${filter === 'me'}">${ic('users')} Me</span><span class="chip ${filter === 'pb' ? 'on' : ''}" data-f="pb" role="button" tabindex="0" aria-pressed="${filter === 'pb'}">${ic('medal')} PBs</span></div>
    ${championBanner()}
    ${challengeCard()}
    ${recapCard()}
    <div id="feed"><p class="sub center">Loading…</p></div>`;
  hydrateIcons(root);
  maybeCelebrate(root);
  root.onclick = onClick;
  root.onkeydown = e => { if (e.key === 'Enter' && (e.target as HTMLElement).matches('.cmts input')) ((e.target as HTMLElement).nextElementSibling as HTMLElement).click(); };
  try { items = await state.store.feed(60); } catch (e: any) { $('#feed').innerHTML = `<p class="sub center">${esc(e.message)}</p>`; return; }
  if (focusId) { filter = 'all'; open = groupOf(groupFeed(items), focusId)?.id ?? focusId; }
  draw();
  if (focusId) {
    const id = open; focusId = '';
    const el = document.querySelector(`.post[data-id="${CSS.escape(id)}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'center' }); el?.classList.add('flash');
  }
}

// ---------- pull to refresh ----------
let feedRoot: HTMLElement | null = null, pullY: number | null = null, pulled = 0, refreshing = false;
const PULL = 70; // how far to drag (px) before letting go refreshes
const feedVisible = () => !!feedRoot?.isConnected && !feedRoot.closest('.hide') && !document.querySelector('.modal');
/** dist = how far it's pulled; the spinner turns as you pull and spins while refreshing. */
function ptrShow(dist: number, spin = false, dragging = false) {
  const p = $('#ptr'); if (!p) return;
  p.style.height = `${dist}px`; p.classList.toggle('spin', spin); p.classList.toggle('drag', dragging);
  p.style.setProperty('--pull', String(Math.min(1, dist / PULL)));
}
export async function refreshFeed() {
  if (refreshing || !feedRoot) return;
  refreshing = true; ptrShow(48, true);
  try { await refreshShared(); refreshNotifs(); await renderFeed(feedRoot); }
  catch (e: any) { toast(e?.message ?? 'Couldn’t refresh. Check your connection.'); ptrShow(0); }
  finally { refreshing = false; }
}
addEventListener('touchstart', e => {
  pullY = feedVisible() && scrollY <= 0 && !refreshing && e.touches.length === 1 ? e.touches[0]!.clientY : null; pulled = 0;
}, { passive: true });
addEventListener('touchmove', e => {
  if (pullY == null) return;
  const dy = e.touches[0]!.clientY - pullY;
  if (dy <= 0 || scrollY > 0) { pulled = 0; ptrShow(0); return; }
  pulled = Math.min(110, dy * 0.5); // resistance, like the native gesture
  ptrShow(pulled, false, true);
}, { passive: true });
addEventListener('touchend', () => {
  if (pullY == null) return;
  pullY = null;
  if (pulled >= PULL) { vibrate(10); refreshFeed(); } else ptrShow(0);
  pulled = 0;
});

/** Open the feed at a particular post (used by notifications). */
let focusId = '';
export const focusPost = (id: string) => { focusId = id; };

function recapCard() {
  const r = weeklyRecap(state.sessions);
  if (Date.now() - +addDays(r.to, 1) > SHOW_FOR) return ''; // Monday to Wednesday, then the week has moved on
  const name = (id: string) => esc(state.profiles.get(id)?.name ?? 'Someone');
  const range = `${r.from.getDate()} ${r.from.toLocaleString('en-GB', { month: 'short' })} – ${r.to.getDate()} ${r.to.toLocaleString('en-GB', { month: 'short' })}`;
  if (!r.sessions) return `<div class="card recap"><div class="recap-hd">${ic('party')}<b>Last week</b><small>${range}</small></div>
    <p class="sub" style="margin:6px 0 0">A quiet week. ${r.thisWeek ? `${r.thisWeek} session${r.thisWeek > 1 ? 's' : ''} so far this week. Keep it going!` : 'Be the first to hang this week 🧗'}</p></div>`;
  const mins = Math.round(r.tutS / 60);
  const pbLine = r.pbs.length ? r.pbs.slice(0, 3).map(p => `<b>${name(p.userId)}</b> set ${p.count} PB${p.count > 1 ? 's' : ''}`).join(', ') + (r.pbs.length > 3 ? ` and ${r.pbs.length - 3} more` : '') : '';
  return `<div class="card recap"><div class="recap-hd">${ic('party')}<b>Last week</b><small>${range}</small></div>
    <div class="recap-big">Everyone logged <b>${r.sessions}</b> session${r.sessions > 1 ? 's' : ''}${mins ? ` · <b>${mins}</b> min on the board` : ''}</div>
    <ul class="recap-list">
      ${pbLine ? `<li>${ic('medal')} ${pbLine}</li>` : ''}
      ${r.mostActive && r.climbers > 1 ? `<li>${ic('streak')} Most sessions: <b>${name(r.mostActive.userId)}</b> (${r.mostActive.count})</li>` : ''}
      ${r.topPoints ? `<li>${ic('award')} Top scorer: <b>${name(r.topPoints.userId)}</b> (${r.topPoints.points} pts)</li>` : ''}
      <li>${ic('users')} ${r.climbers} climber${r.climbers > 1 ? 's' : ''} trained${r.thisWeek ? ` · ${r.thisWeek} session${r.thisWeek > 1 ? 's' : ''} so far this week` : ''}</li>
    </ul></div>`;
}

function meta(s: FeedItem['session']) {
  const load = s.mode === 'lift' ? `lift ${s.liftKg}kg` : s.addedKg ? `+${s.addedKg}kg` : s.assistKg ? `−${s.assistKg}kg` : 'BW';
  const lr = s.hands === 'LR' ? (() => { const L = s.hangs.filter(h => h.hand === 'L').reduce((a, h) => a + h.held, 0), R = s.hangs.filter(h => h.hand === 'R').reduce((a, h) => a + h.held, 0); return `L ${L}s · R ${R}s`; })() : '';
  return [edgeText(s.protocolKey, s.edgeMm), load, s.grip, `${s.fullHangs}/${s.totalHangs} full`, lr, s.rpe ? `RPE ${s.rpe}` : ''].filter(Boolean);
}

function draw() {
  // keep anything typed into comment boxes (a heart elsewhere redraws the whole feed)
  const drafts = new Map<string, string>(), focused = (document.activeElement as HTMLElement | null)?.closest?.('.post')?.getAttribute('data-id');
  document.querySelectorAll<HTMLInputElement>('#feed .post .cmts input').forEach(i => { const id = i.closest('.post')?.getAttribute('data-id'); if (id && i.value) drafts.set(id, i.value); });
  drawFeed();
  for (const [id, v] of drafts) { const i = document.querySelector<HTMLInputElement>(`#feed .post[data-id="${CSS.escape(id)}"] .cmts input`); if (i) i.value = v; }
  if (focused && document.activeElement === document.body) document.querySelector<HTMLInputElement>(`#feed .post[data-id="${CSS.escape(focused)}"] .cmts input`)?.focus({ preventScroll: true });
}
const tutText = (s: number) => s < 60 ? `${Math.round(s)}s` : `${Math.round(s / 60)} min`;

function drawFeed() {
  const me = state.me?.id;
  const xs = items.filter(x => filter === 'all' || (filter === 'me' && x.session.userId === me) || (filter === 'pb' && x.session.isPb));
  groups = groupFeed(xs);
  $('#feed').innerHTML = groups.map(g => {
    const p = profileOf(g.userId), mine = g.userId === me, last = newest(g).session, one = g.items.length === 1;
    const likes = groupLikes(g), likedByMe = groupLikedByMe(g), comments = groupComments(g), T = groupTotals(g);
    const body = one
      ? `<div class="what">${esc(shownName(last))}${protoLine(last) ? `<small>${esc(protoLine(last))}</small>` : ''}</div><div class="meta">${meta(last).map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${last.note ? `<div class="note">${esc(last.note)}</div>` : ''}`
      : `<div class="gsum"><b>${T.count} sessions</b> · ${tutText(T.tutS)} under tension · ${T.fullHangs}/${T.totalHangs} full${T.points ? ` · +${T.points} pts` : ''}</div>
      <ol class="glist">${g.items.map(({ session: s }) => `<li>
        <div class="what">${esc(shownName(s))}${s.isPb ? ` <span class="gpb">${ic('medal')} PB</span>` : ''}${protoLine(s) ? `<small>${esc(protoLine(s))}</small>` : ''}</div>
        <div class="meta">${meta(s).map(m => `<span>${esc(m)}</span>`).join('')}</div>
        ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}</li>`).join('')}</ol>`;
    return `<div class="card post${one ? '' : ' group'}" data-id="${g.id}">
      <div class="who" data-uid="${g.userId}">${avatar(p)}<span><b>${esc(p?.name ?? 'Climber')}${mine ? ' (you)' : ''}</b><small>${relTime(last.createdAt)}</small></span>${T.pbs ? `<span class="badge" style="margin-left:auto">${ic('medal')} ${T.pbs > 1 ? `${T.pbs} PBs` : 'PB'}</span>` : ''}</div>
      ${body}
      <div class="acts"><button class="${likedByMe ? 'on' : ''}" data-like aria-label="Heart, ${likes}" aria-pressed="${likedByMe}">${ic(likedByMe ? 'hearted' : 'heart')} ${likes}</button><button data-cm aria-label="Comments, ${comments.length}" aria-expanded="${open === g.id}">${ic('comment')} ${comments.length}</button></div>
      <div class="cmts ${open === g.id ? '' : 'hide'}">${comments.map(c => {
        const cp = profileOf(c.userId), canDel = c.userId === me || state.me?.isAdmin;
        return `<div class="cmt"><b>${esc(cp?.name ?? 'Climber')}</b>${esc(c.body)}${canDel ? `<button class="cdel" data-cdel="${c.id}" aria-label="Delete comment">✕</button>` : ''}</div>`; }).join('')}
        <div class="addrow"><input class="tx" maxlength="500" placeholder="Say something nice…" aria-label="Write a comment"><button data-send aria-label="Send">➤</button></div></div>
    </div>`;
  }).join('') || `<p class="sub center">Nothing here yet. Go hang! 🧗</p>`;
  hydrateIcons($('#feed'));
}

/** Heart (or un-heart) a whole feed item: every session in it that isn't already the way you want. */
function likeOne(it: FeedItem, want: boolean) {
  const me = state.me?.id ?? '';
  it.likedByMe = want; it.likes += want ? 1 : -1;
  it.likers = want ? [...(it.likers ?? []), me] : (it.likers ?? []).filter(u => u !== me);
}

async function onClick(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const f = t.closest('#feedF .chip') as HTMLElement | null;
  if (f) { filter = f.dataset.f as any; document.querySelectorAll('#feedF .chip').forEach(c => c.classList.toggle('on', c === f)); draw(); return; }
  const post = t.closest('.post') as HTMLElement | null; if (!post) return;
  const g = groups.find(x => x.id === post.dataset.id); if (!g) return;
  if (t.closest('[data-like]')) {
    if (liking.has(g.id)) return; // ignore double-taps while the last one is in flight
    const want = !groupLikedByMe(g), todo = g.items.filter(x => x.likedByMe !== want);
    liking.add(g.id);
    todo.forEach(x => likeOne(x, want)); if (want) vibrate(15); draw();
    const res = await Promise.allSettled(todo.map(x => state.store.setLike(x.session.id, want)));
    const bad = res.flatMap((r, j) => r.status === 'rejected' ? [{ x: todo[j]!, err: r.reason }] : []);
    if (bad.length) { bad.forEach(({ x }) => likeOne(x, !want)); draw(); toast(bad[0]!.err?.message ?? 'Couldn’t save that heart'); }
    else {
      const F = state.settings.flags;
      if (want && g.userId === state.me?.id && !F.mirrorMirror) { F.mirrorMirror = true; saveSettings(); checkUnlocks(); } // Mirror Mirror
    }
    liking.delete(g.id);
    return;
  }
  const it = newest(g);
  if (t.closest('[data-send]')) {
    const i = post.querySelector('.cmts input') as HTMLInputElement, btn = post.querySelector('[data-send]') as HTMLButtonElement, body = i.value.trim(); if (!body) return;
    i.disabled = btn.disabled = true;
    try {
      const c = await state.store.addComment(it.session.id, body); // a group's comments go on its newest session
      i.value = ''; // sent, so it isn't kept as a draft by the redraw
      it.comments.push(c); if (g.userId !== state.me?.id) { state.social.commentsGiven++; checkUnlocks(); } open = g.id; draw();
    } catch (err: any) { i.disabled = btn.disabled = false; toast(err.message ?? 'Couldn’t post that comment'); }
    return;
  }
  try {
    if (t.closest('[data-cm]')) {
      open = open === g.id ? '' : g.id; draw();
      if (open) (document.querySelector(`.post[data-id="${open}"] .cmts input`) as HTMLInputElement)?.focus();
    } else if (t.closest('[data-cdel]')) {
      if (!await confirmSheet('Delete comment?', 'This can’t be undone.', 'Delete')) return;
      const id = (t.closest('[data-cdel]') as HTMLElement).dataset.cdel!;
      await state.store.deleteComment(id);
      for (const x of g.items) x.comments = x.comments.filter(c => c.id !== id);
      draw();
    }
  } catch (err: any) { toast(err.message ?? 'Something went wrong'); }
}

// 우리 게시판 — 목록 순서(공지 먼저 → 최근 활동 순)와 "짝꿍의 새 글·댓글" 빨간 점 계산.

export const TOPICS = { free: '자유', opinion: '의견', decide: '정해야 할 것', info: '정보' };

/**
 * @param posts    지워지지 않은 글
 * @param comments 지워지지 않은 댓글
 * @param seen     { [post_id]: seen_at }  — 내가 그 글을 마지막으로 본 때
 * @param me       내 user_id
 */
export function boardList(posts, comments, seen, me) {
  const byPost = new Map();
  for (const c of comments) {
    if (c.deleted_at) continue;
    if (!byPost.has(c.post_id)) byPost.set(c.post_id, []);
    byPost.get(c.post_id).push(c);
  }
  const items = posts.filter((p) => !p.deleted_at).map((p) => {
    const cs = (byPost.get(p.id) || []).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    const times = [p.created_at, ...cs.map((c) => c.created_at)];
    const partnerTimes = [...(p.author !== me ? [p.created_at] : []), ...cs.filter((c) => c.author !== me).map((c) => c.created_at)];
    const lastPartner = partnerTimes.sort().pop() || null;
    const mySeen = seen[p.id] || null;
    return {
      post: p,
      comments: cs,
      commentCount: cs.length,
      lastActivity: times.sort().pop(),
      unread: Boolean(lastPartner && (!mySeen || mySeen < lastPartner)),
    };
  });
  items.sort((a, b) => {
    if (a.post.notice !== b.post.notice) return a.post.notice ? -1 : 1;
    return a.lastActivity < b.lastActivity ? 1 : -1;
  });
  return items;
}

export function unreadCount(items) {
  return items.filter((i) => i.unread).length;
}

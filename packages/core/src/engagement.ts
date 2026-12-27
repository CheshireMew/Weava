import type Database from 'better-sqlite3';
import { WeavaError } from '@weava/contracts';
import type { ArticleComment } from '@weava/contracts';
export type { ArticleComment } from '@weava/contracts';
import { ReaderPolicy } from './reader-policy.ts';
import { CommentCaptcha } from './comment-captcha.ts';
import { CommentThreads } from './comment-threads.ts';
import { CommentPosting } from './comment-posting.ts';
import { CommentModeration } from './comment-moderation.ts';

export class Engagement {
  private policy: ReaderPolicy;
  private threads: CommentThreads;
  private captcha: CommentCaptcha;
  private posting: CommentPosting;
  private moderation: CommentModeration;
  constructor(
    private db: Database.Database,
    secret: string,
    options: { clock?: () => number; code?: () => string } = {},
  ) {
    this.policy = new ReaderPolicy(db, secret, options.clock ?? Date.now);
    this.threads = new CommentThreads(db);
    this.captcha = new CommentCaptcha(db, this.policy, options.code);
    this.posting = new CommentPosting(db, this.policy, this.threads, this.captcha);
    this.moderation = new CommentModeration(db, this.threads);
  }
  createCaptcha(...args: Parameters<CommentCaptcha['createCaptcha']>) {
    return this.captcha.createCaptcha(...args);
  }
  postComment(...args: Parameters<CommentPosting['postComment']>) {
    return this.posting.postComment(...args);
  }
  replyAsOwner(...args: Parameters<CommentPosting['replyAsOwner']>) {
    return this.posting.replyAsOwner(...args);
  }
  comments(...args: Parameters<CommentModeration['comments']>) {
    return this.moderation.comments(...args);
  }
  moderateMany(...args: Parameters<CommentModeration['moderateMany']>) {
    return this.moderation.moderateMany(...args);
  }
  moderate(...args: Parameters<CommentModeration['moderate']>) {
    return this.moderation.moderate(...args);
  }
  counts(entryId: string) {
    return this.countsFor([entryId]).get(entryId)!;
  }
  countsFor(entryIds: string[]) {
    const result = new Map(entryIds.map((id) => [id, { likes: 0, comments: 0 }]));
    for (let offset = 0; offset < entryIds.length; offset += 200) {
      const batch = entryIds.slice(offset, offset + 200),
        marks = batch.map(() => '?').join(',');
      for (const [table, key, condition] of [
        ['article_likes', 'likes', ''],
        ['article_comments', 'comments', " AND status='visible'"],
      ] as const) {
        const rows = this.db
          .prepare(
            `SELECT entry_id,COUNT(*) count FROM ${table} WHERE entry_id IN (${marks})${condition} GROUP BY entry_id`,
          )
          .all(...batch) as { entry_id: string; count: number }[];
        for (const row of rows) result.get(row.entry_id)![key] = row.count;
      }
    }
    return result;
  }
  summary(entryId: string, token?: string, page = 1, sort: 'latest' | 'oldest' = 'latest') {
    const counts = this.counts(entryId);
    const liked = token
      ? !!this.db
          .prepare('SELECT 1 FROM article_likes WHERE entry_id=? AND reader_key=?')
          .get(entryId, this.policy.reader(token))
      : false;
    const offset = (Math.max(1, Math.min(10000, Math.floor(page) || 1)) - 1) * 20;
    const rows = this.db
      .prepare(
        `SELECT c.id,c.entry_id entryId,c.author,c.body,c.created_at createdAt,
      (SELECT COUNT(*) FROM comment_likes WHERE comment_id=c.id) likes,
      EXISTS(SELECT 1 FROM comment_likes WHERE comment_id=c.id AND reader_key=?) liked
      FROM article_comments c WHERE c.entry_id=? AND c.status='visible' ORDER BY c.created_at ${sort === 'oldest' ? 'ASC' : 'DESC'},c.rowid ${sort === 'oldest' ? 'ASC' : 'DESC'} LIMIT 20 OFFSET ?`,
      )
      .all(token ? this.policy.reader(token) : '', entryId, offset) as (Omit<ArticleComment, 'liked'> & {
      liked: number;
    })[];
    return {
      ...counts,
      liked,
      items: rows.map((row) => this.threads.decorate({ ...row, liked: !!row.liked })),
      hasMore: offset + rows.length < counts.comments,
    };
  }
  setCommentLike(
    entryId: string,
    commentId: string,
    token: string,
    liked: boolean,
    network = 'unknown',
  ) {
    const reader = this.policy.reader(token);
    this.policy.rate('comment-likes', this.policy.hash('network:' + network), 120, 60000);
    return this.db
      .transaction(() => {
        if (
          !this.db
            .prepare("SELECT 1 FROM article_comments WHERE id=? AND entry_id=? AND status='visible'")
            .get(commentId, entryId)
        )
          throw new WeavaError('评论不存在或暂不可见。', 404);
        if (liked)
          this.db
            .prepare('INSERT OR IGNORE INTO comment_likes VALUES(?,?,?)')
            .run(commentId, reader, new Date(this.policy.clock()).toISOString());
        else
          this.db
            .prepare('DELETE FROM comment_likes WHERE comment_id=? AND reader_key=?')
            .run(commentId, reader);
        const count = (
          this.db
            .prepare('SELECT COUNT(*) count FROM comment_likes WHERE comment_id=?')
            .get(commentId) as { count: number }
        ).count;
        return { id: commentId, likes: count, liked };
      })
      .immediate();
  }
  setLike(entryId: string, token: string, liked: boolean, network = 'unknown') {
    const reader = this.policy.reader(token);
    this.policy.rate('likes', this.policy.hash('network:' + network), 120, 60000);
    if (liked)
      this.db
        .prepare('INSERT OR IGNORE INTO article_likes VALUES(?,?,?)')
        .run(entryId, reader, new Date(this.policy.clock()).toISOString());
    else
      this.db
        .prepare('DELETE FROM article_likes WHERE entry_id=? AND reader_key=?')
        .run(entryId, reader);
    return { ...this.counts(entryId), liked };
  }
}

import type Database from 'better-sqlite3';
import { WeavaError } from '@weava/contracts';
import { appendSiteEvent } from './site-events.ts';
import type { ArticleComment } from '@weava/contracts';
import { randomBytes } from 'node:crypto';
import type { ReaderPolicy } from './reader-policy.ts';
import type { CommentThreads } from './comment-threads.ts';
import type { CommentCaptcha } from './comment-captcha.ts';

export class CommentPosting {
  constructor(
    private db: Database.Database,
    private policy: ReaderPolicy,
    private threads: CommentThreads,
    private captcha: CommentCaptcha,
  ) {}
  postComment(
    entryId: string,
    token: string,
    network: string,
    value: {
      author: string;
      body: string;
      captchaId: string;
      captcha: string;
      clientId: string;
      parentId?: string | null;
    },
    status: 'visible' | 'pending' = 'visible',
  ) {
    const reader = this.policy.reader(token),
      networkKey = this.policy.hash('network:' + network),
      time = this.policy.clock();
    const author = String(value.author ?? '').trim(),
      body = String(value.body ?? '').trim();
    if (!author || author.length > 40 || !body || body.length > 4000)
      throw new WeavaError('请填写称呼（40 字以内）和评论（4000 字以内）。');
    if (!/^[a-zA-Z0-9-]{10,100}$/.test(value.clientId ?? ''))
      throw new WeavaError('评论请求标识无效，请刷新后重试。');
    const existing = this.threads.existing(entryId, reader, value.clientId);
    if (existing) {
      const parent = this.db
        .prepare('SELECT parent_id FROM comment_threads WHERE comment_id=?')
        .get(existing.id) as any;
      if (
        existing.author !== author ||
        existing.body !== body ||
        (parent?.parent_id ?? null) !== (value.parentId ?? null)
      )
        throw new WeavaError('评论请求内容已改变，请重新提交。', 409);
      return this.threads.decorate(existing);
    }
    this.threads.validateParent(entryId, value.parentId);
    this.captcha.consume(value, reader, time);
    return this.db
      .transaction(() => {
        const cutoff = new Date(time - 3600000).toISOString();
        const recent = this.db
          .prepare(
            'SELECT COUNT(*) count,MAX(created_at) latest FROM article_comments WHERE reader_key=? AND created_at>?',
          )
          .get(reader, cutoff) as { count: number; latest: string | null };
        const networkCount = (
          this.db
            .prepare('SELECT COUNT(*) count FROM article_comments WHERE network_key=? AND created_at>?')
            .get(networkKey, cutoff) as any
        ).count;
        if (
          recent.count >= 10 ||
          networkCount >= 30 ||
          (recent.latest && time - Date.parse(recent.latest) < 15000)
        )
          throw new WeavaError('评论提交太频繁，请稍后再试。', 429);
        const comment: ArticleComment = {
          id: randomBytes(16).toString('hex'),
          entryId,
          author,
          body,
          createdAt: new Date(time).toISOString(),
          status,
        };
        const result = this.threads.insert(
          comment,
          reader,
          networkKey,
          value.clientId,
          value.parentId ?? null,
          false,
        );
        if (status === 'pending')
          appendSiteEvent(
            this.db,
            'comment.pending',
            { id: comment.id, entryId, author: comment.author },
            'comment:' + comment.id,
          );
        return result;
      })
      .immediate();
  }
  replyAsOwner(parentId: string, body: string, author: string, clientId: string) {
    const parent = this.db.prepare('SELECT entry_id FROM article_comments WHERE id=?').get(parentId) as
      { entry_id: string } | undefined;
    if (!parent) throw new WeavaError('评论不存在。', 404);
    this.threads.validateParent(parent.entry_id, parentId);
    body = body.trim();
    author = author.trim().slice(0, 40);
    if (!body || body.length > 4000 || !author || !/^[a-zA-Z0-9-]{10,100}$/.test(clientId))
      throw new WeavaError('回复需要 1～4000 字及有效的请求标识。');
    return this.db
      .transaction(() => {
        const reader = this.policy.hash('owner'),
          existing = this.threads.existing(parent.entry_id, reader, clientId);
        if (existing) {
          const value = this.threads.decorate(existing, true);
          if (value.parentId !== parentId || existing.body !== body)
            throw new WeavaError('回复请求内容已改变。', 409);
          return value;
        }
        const comment: ArticleComment = {
          id: randomBytes(16).toString('hex'),
          entryId: parent.entry_id,
          body,
          author,
          status: 'visible',
          createdAt: new Date(this.policy.clock()).toISOString(),
        };
        return this.threads.insert(comment, reader, reader, clientId, parentId, true);
      })
      .immediate();
  }
}

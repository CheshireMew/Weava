import type Database from 'better-sqlite3';
import { WeavaError } from '@weava/contracts';
import type { ArticleComment } from '@weava/contracts';

export class CommentThreads {
  constructor(private db: Database.Database) {}
  decorate(comment: ArticleComment, admin = false) {
    const thread = this.db
      .prepare('SELECT parent_id parentId,owner FROM comment_threads WHERE comment_id=?')
      .get(comment.id) as { parentId: string | null; owner: number } | undefined;
    const parent = thread?.parentId
      ? (this.db
          .prepare('SELECT author,status FROM article_comments WHERE id=? AND entry_id=?')
          .get(thread.parentId, comment.entryId) as { author: string; status: string } | undefined)
      : undefined;
    return {
      ...comment,
      parentId: parent && (admin || parent.status === 'visible') ? thread!.parentId : null,
      replyTo: parent && (admin || parent.status === 'visible') ? parent.author : null,
      isOwner: !!thread?.owner,
    };
  }
  validateParent(entryId: string, parentId?: string | null) {
    if (
      parentId &&
      !this.db
        .prepare("SELECT 1 FROM article_comments WHERE id=? AND entry_id=? AND status='visible'")
        .get(parentId, entryId)
    )
      throw new WeavaError('回复的评论不存在或暂不可见。', 409);
  }
  existing(entry: string, reader: string, client: string) {
    return this.db
      .prepare(
        'SELECT id,entry_id entryId,author,body,status,created_at createdAt FROM article_comments WHERE entry_id=? AND reader_key=? AND client_id=?',
      )
      .get(entry, reader, client) as ArticleComment | undefined;
  }
  insert(
    comment: ArticleComment,
    reader: string,
    network: string,
    client: string,
    parent: string | null,
    owner: boolean,
  ) {
    this.db
      .prepare('INSERT INTO article_comments VALUES(?,?,?,?,?,?,?,?,?)')
      .run(
        comment.id,
        comment.entryId,
        reader,
        network,
        client,
        comment.author,
        comment.body,
        comment.status,
        comment.createdAt,
      );
    this.db.prepare('INSERT INTO comment_threads VALUES(?,?,?)').run(comment.id, parent, owner ? 1 : 0);
    return this.decorate(comment, owner);
  }
}

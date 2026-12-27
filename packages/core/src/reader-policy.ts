import type Database from 'better-sqlite3';
import { WeavaError } from '@weava/contracts';
import { createHmac } from 'node:crypto';

export class ReaderPolicy {
  constructor(
    private db: Database.Database,
    private secret: string,
    readonly clock: () => number,
  ) {}
  hash(value: string) {
    return createHmac('sha256', this.secret).update(value).digest('hex');
  }
  reader(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new WeavaError('请刷新页面后重试。');
    return this.hash('reader:' + token);
  }
  rate(scope: string, key: string, maximum: number, windowMs: number) {
    const time = this.clock(),
      bucket = Math.floor(time / windowMs),
      id = scope + ':' + key + ':' + bucket;
    const row = this.db
      .prepare(
        `INSERT INTO engagement_limits VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count`,
      )
      .get(id, (bucket + 1) * windowMs) as { count: number };
    if (row.count > maximum) throw new WeavaError('操作太频繁，请稍后再试。', 429);
  }
}

import type Database from 'better-sqlite3';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { ReaderPolicy } from './reader-policy.ts';
import sharp from 'sharp';
import { WeavaError } from '@weava/contracts';

export class CommentCaptcha {
  private code: () => string;
  constructor(
    private db: Database.Database,
    private policy: ReaderPolicy,
    code?: () => string,
  ) {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    this.code =
      code ?? (() => Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join(''));
  }
  async createCaptcha(token: string, network: string) {
    const reader = this.policy.reader(token),
      time = this.policy.clock();
    this.db.prepare('DELETE FROM comment_captchas WHERE expires_at<?').run(time);
    this.db.prepare('DELETE FROM engagement_limits WHERE reset_at<?').run(time);
    this.policy.rate('captcha-reader', reader, 10, 60000);
    this.policy.rate('captcha-network', this.policy.hash('network:' + network), 40, 60000);
    const word = this.code();
    if (!/^[A-Z2-9]{5}$/.test(word)) throw new Error('Invalid captcha generator');
    const glyphs = [...word]
      .map(
        (letter, index) =>
          `<text x="${25 + index * 29}" y="${40 + randomInt(-3, 4)}" transform="rotate(${randomInt(-13, 14)} ${25 + index * 29} 30)" font-family="sans-serif" font-size="29" font-weight="700" fill="#4a514c">${letter}</text>`,
      )
      .join('');
    const noise = Array.from(
      { length: 5 },
      () =>
        `<path d="M${randomInt(180)} ${randomInt(58)} Q${randomInt(180)} ${randomInt(58)} ${randomInt(180)} ${randomInt(58)}" stroke="#bcc8c0" stroke-width="1" fill="none"/>`,
    ).join('');
    const png = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="58"><rect width="180" height="58" rx="5" fill="#f2f4f1"/>${noise}${glyphs}</svg>`,
      ),
    )
      .png()
      .toBuffer();
    const id = randomBytes(24).toString('hex'),
      expiresAt = time + 5 * 60000;
    this.db
      .prepare('INSERT INTO comment_captchas VALUES(?,?,?,?,0)')
      .run(id, reader, this.policy.hash('captcha:' + id + ':' + word), expiresAt);
    return { id, image: 'data:image/png;base64,' + png.toString('base64'), expiresAt };
  }
  consume(value: { captchaId: string; captcha: string }, reader: string, time: number) {
    // Claim once outside the posting transaction: wrong answers and failed posts cannot reuse a challenge.
    const challenge = this.db
      .prepare(
        'UPDATE comment_captchas SET used=1 WHERE id=? AND reader_key=? AND used=0 RETURNING answer_hash,expires_at',
      )
      .get(String(value.captchaId ?? ''), reader) as
      { answer_hash: string; expires_at: number } | undefined;
    const answer = this.policy.hash(
      'captcha:' +
        String(value.captchaId ?? '') +
        ':' +
        String(value.captcha ?? '')
          .replace(/\s/g, '')
          .toUpperCase(),
    );
    if (
      !challenge ||
      challenge.expires_at < time ||
      !timingSafeEqual(Buffer.from(answer), Buffer.from(challenge.answer_hash))
    )
      throw new WeavaError('验证码错误或已过期，请换一张后重试。');
  }
}

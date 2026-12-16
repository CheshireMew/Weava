import type { CheerioAPI } from 'cheerio';

/** Referral semantics for imported Crypto links. */
export function repairSemantics($: CheerioAPI) {
  // Referral parameters are applied after rich-text sanitization. Qualify the
  // resulting links here too, including invitations embedded in imported prose.
  $('a[href]').each((_index, element) => {
    const anchor = $(element);
    try {
      const url = new URL(anchor.attr('href')!);
      if (!/(^|\.)(binance\.com|okx\.com|bitget\.com)$/.test(url.hostname)) return;
      const rel = new Set((anchor.attr('rel') ?? '').split(/\s+/).filter(Boolean));
      const referral = ['ref', 'clacCode', 'channelId'].some(key => url.searchParams.has(key)) ||
        /\/(join|register|registration|signup|referral|joindex)(\/|$)/i.test(url.pathname);
      if (!referral) {
        if (/\/(support|fee|download)(\/|$)/i.test(url.pathname)) {
          rel.delete('sponsored');
          if (rel.size) anchor.attr('rel', [...rel].join(' '));
          else anchor.removeAttr('rel');
        }
        return;
      }
      rel.add('sponsored');
      if (anchor.attr('target') === '_blank') rel.add('noopener');
      anchor.attr('rel', [...rel].join(' '));
    } catch { /* Relative links and non-HTTP actions are unaffected. */ }
  });
}

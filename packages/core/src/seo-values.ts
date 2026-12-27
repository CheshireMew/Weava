import { WeavaError, type Entry } from '@weava/contracts';
export function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
export function webUrl(value: string, base: string) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new WeavaError('网址需要使用 HTTP 或 HTTPS。');
  return url.href;
}
export function evidenceCurrent(
  item: NonNullable<Entry['evidence']>[number],
  at = new Date().toISOString(),
) {
  return (
    item.status === 'verified' &&
    !!item.url &&
    !!item.verifiedAt &&
    validDate(item.verifiedAt) &&
    item.verifiedAt <= at.slice(0, 10) &&
    (!item.validUntil || Date.parse(item.validUntil + 'T23:59:59.999Z') >= Date.parse(at))
  );
}

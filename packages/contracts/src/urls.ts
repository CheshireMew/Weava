import {isUploadFormat} from './media-rules.ts';

/** Complete recognizable web addresses while preserving explicit relative links. */
export function normalizeContentUrl(value: string): string {
  let url = value.trim();
  if (!url || /[\x00-\x1f\x7f\\]/.test(url)) return url;
  // Recover common pasted forms such as https:/host and https//host.
  url = url.replace(/^(https?)\/\//i, '$1://');
  if (/^https?:/i.test(url)) url = url.replace(/^(https?):\/*/i, '$1://');
  else if (url.startsWith('//')) url = 'https:' + url;
  else if (!/^[/.#?]/.test(url)) {
    const domain = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+(?:[\p{L}]{2,}|xn--[a-z\d-]+)$/iu;
    const email = url.split('@');
    if (email.length === 2 && /^[^\s/:?#]+$/.test(email[0]) && domain.test(email[1])) url = 'mailto:' + url;
    else {
      const authority = url.split(/[/?#]/, 1)[0], host = authority.replace(/:\d+$/, '');
      // A bare document filename remains relative; ./ and / always stay relative.
      const filename = !/^www\./i.test(host) && (isUploadFormat(host) || /\.(?:html?|md|json|xml|css|[cm]?[jt]sx?|vue|astro|py|ps1|sh|ya?ml|toml|ini|svg)$/i.test(host));
      if (!filename && (domain.test(host) || host === 'localhost' || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host))) {
        try { new URL('https://' + url); url = 'https://' + url; } catch {}
      }
    }
  }
  return url.replaceAll(' ', '%20');
}

/** Browser and server share protocol rules, including control normalization. */
export function safeContentUrl(value: unknown, media = false): boolean {
  if (typeof value !== 'string') return false;
  if (!value) return true;
  if (/[\x00-\x20\x7f\\]/.test(value) || value.startsWith('//')) return false;
  try {
    const url = new URL(value, 'https://weava.invalid/');
    return (media ? ['http:', 'https:'] : ['http:', 'https:', 'mailto:', 'tel:', 'entry:']).includes(url.protocol);
  } catch { return false; }
}

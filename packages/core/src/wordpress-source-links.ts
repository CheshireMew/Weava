export function wordpressMarkdownRewriter(home: URL, replacements: Map<string, string>) {
  const rewriteUrl = (url: string) => {
    const embeddedLink = /^\[[^\]]*\]\(([^)]+)\)$/.exec(url);
    if (embeddedLink) url = embeddedLink[1];
    const image = replacements.get(url) ?? replacements.get(url.replaceAll('&amp;', '&'));
    if (image) return image;
    try {
      if (url === home.host || url.startsWith(home.host + '/')) url = home.protocol + '//' + url;
      const parsed = new URL(url, home);
      if (parsed.hostname === home.hostname) return parsed.pathname + parsed.search + parsed.hash;
    } catch {}
    return url;
  };
  const rewriteSegment = (text: string) => {
    text = text.replace(/[ \t]*\{\.alignnone\}/g, '');
    // Change link/image destinations while retaining visible text, labels and code.
    text = text.replace(/(\]\(\s*<?)([^\s)>]+)/g, (_all, prefix, url) => prefix + rewriteUrl(url));
    text = text.replace(
      /((?:href|src|poster)\s*=\s*["'])([^"']+)/gi,
      (_all, prefix, url) => prefix + rewriteUrl(url),
    );
    text = text.replace(
      /^(\s*\[[^\]\r\n]+\]:\s*<?)([^\s>]+)/gm,
      (_all, prefix, url) => prefix + rewriteUrl(url),
    );
    return text.replace(/<(https?:\/\/[^\s<>]+)>/g, (all, url) => {
      const rewritten = rewriteUrl(url);
      return rewritten === url ? all : `[${url.replace(/[\\[\]_*`]/g, '\\$&')}](${rewritten})`;
    });
  };
  const rewrite = (text: string) => {
    const code =
      /(?:^ {0,3}(`{3,}|~{3,})[^\r\n]*\r?\n[\s\S]*?^ {0,3}\1[ \t]*$)|(?:`+[^`\r\n]*`+)/gm;
    let result = '',
      cursor = 0;
    for (const match of text.matchAll(code)) {
      result += rewriteSegment(text.slice(cursor, match.index)) + match[0];
      cursor = match.index! + match[0].length;
    }
    return result + rewriteSegment(text.slice(cursor));
  };
  return rewrite;
}

import { load } from 'cheerio';
import type { Entry, Release, Seo } from '@weava/contracts';
import { documentNavigation } from './editorial.ts';
import { evidenceCurrent, webUrl } from './seo-values.ts';

interface GraphInput {
  entry?: Entry;
  release: Release;
  seo: Partial<Seo>;
  base: string;
  canonical: string;
  socialTitle: string;
  description: string;
  image: string;
  imageUrl: string;
  pageImage: string;
  hidden: boolean;
  options: { html?: string; media?: boolean; contribution?: { schema?: Record<string, any>[] } };
}

export function metadataGraph(input: GraphInput) {
  const {
    entry,
    release,
    seo,
    base,
    canonical,
    socialTitle,
    description,
    image,
    imageUrl,
    pageImage,
    hidden,
    options,
  } = input;
  const settings = release.settings;
  const type =
    seo.schemaType ||
    release.types.find((type) => type.id === entry?.type)?.schemaType ||
    (entry?.kind === 'content' && entry.type === 'post' ? 'Article' : 'WebPage');
  const article = ['Article', 'TechArticle'].includes(type);
  const graph: Record<string, any>[] = [
    {
      '@type': 'WebSite',
      '@id': base + '/#website',
      name: settings.name,
      url: base + '/',
      inLanguage: settings.language,
    },
  ];
  const publisher = settings.seo?.publisherType
    ? {
        '@type': settings.seo.publisherType,
        '@id': base + '/#publisher',
        name: settings.seo.publisherName || settings.name,
        url: webUrl(settings.seo.publisherUrl || '/', base),
        ...(settings.logo ? { image: webUrl(settings.logo, base) } : {}),
        ...(settings.seo.sameAs?.length
          ? { sameAs: settings.seo.sameAs.map((value) => webUrl(value, base)) }
          : {}),
      }
    : undefined;
  if (publisher) graph.push(publisher);
  const main: Record<string, any> = {
    '@type': type,
    '@id': canonical + '#content',
    name: socialTitle,
    url: canonical,
    description,
    inLanguage: settings.language,
    isPartOf: { '@id': base + '/#website' },
    ...(pageImage ? { image: imageUrl } : {}),
    ...(publisher ? { publisher: { '@id': publisher['@id'] } } : {}),
  };
  if (article)
    Object.assign(main, {
      headline: socialTitle,
      datePublished: entry?.publishedAt,
      dateModified: (entry as any)?.modifiedAt ?? entry?.updatedAt,
      ...(entry?.author
        ? {
            author: {
              '@type': seo.authorType || 'Person',
              name: entry.author,
              ...(seo.authorUrl ? { url: webUrl(seo.authorUrl, base) } : {}),
              ...(entry.seo?.authorBio?.trim() ? { description: entry.seo.authorBio.trim() } : {}),
            },
          }
        : publisher
          ? { author: { '@id': publisher['@id'] } }
          : {}),
    });
  const citations = entry?.evidence
    ?.filter((item) => evidenceCurrent(item))
    .map((item) => ({
      '@type': 'CreativeWork',
      name: item.title || item.claim,
      url: webUrl(item.url, base),
      dateModified: item.verifiedAt,
    }));
  if (citations?.length) main.citation = citations;
  graph.push(main);
  const navigation = entry?.documentation ? documentNavigation(entry, release) : null;
  if (navigation?.breadcrumbs.length)
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': canonical + '#breadcrumbs',
      itemListElement: [...navigation.breadcrumbs, entry!].map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.title,
        item: webUrl(item.path, base),
      })),
    });
  for (const node of options.contribution?.schema ?? []) {
    if (!node || typeof node !== 'object' || !node['@type']) continue;
    const existing = graph.findIndex((item) =>
      node['@id']
        ? item['@id'] === node['@id']
        : item['@type'] === node['@type'] && item.url === node.url,
    );
    if (existing < 0) graph.push(node);
    else graph[existing] = { ...node, ...graph[existing] };
  }
  if (
    options.html &&
    (/\bdata-weava-faq\b/i.test(options.html) ||
      (options.media && entry && !hidden && /<video\b/i.test(options.html)))
  ) {
    const $ = load(options.html),
      questions: Record<string, any>[] = [];
    $('[data-weava-faq] details').each((_index, element) => {
      const question = $(element).children('summary').first().text().trim(),
        answer = $(element).children('div').text().trim();
      if (question && answer)
        questions.push({
          '@type': 'Question',
          name: question,
          acceptedAnswer: { '@type': 'Answer', text: answer },
        });
    });
    if (questions.length)
      graph.push({ '@type': 'FAQPage', '@id': canonical + '#faq', mainEntity: questions });
    if (options.media && entry && !hidden)
      $('video[src]').each((index, node) => {
        const video = $(node),
          poster = video.attr('poster') || image;
        if (!poster) return;
        graph.push({
          '@type': 'VideoObject',
          '@id': canonical + '#video-' + index,
          name: socialTitle,
          description: description || socialTitle,
          thumbnailUrl: webUrl(poster, base),
          contentUrl: webUrl(video.attr('src')!, base),
          ...(entry.publishedAt ? { uploadDate: entry.publishedAt } : {}),
        });
      });
  }
  return { graph, article };
}

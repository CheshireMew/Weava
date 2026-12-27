import type * as z from 'zod';
import type { siteSeoSchema } from './seo.ts';
export interface Navigation {
  label: string;
  url: string;
  children?: Navigation[];
}
export interface Settings {
  mediaUploadLimits?: import('./media-rules.ts').MediaUploadLimits;
  rssMode?: 'summary' | 'full';
  featuredOrder?: string[];
  sidebar?: import('./site-presentation.ts').SiteSidebar;
  siteInfo?: import('./site-info.ts').SiteInfo;
  advertisements?: import('./advertisements.ts').Advertisements;
  referralLinks?: import('./referral-links.ts').ReferralLink[];
  commentModeration?: boolean;
  themeSettings?: Record<string, Settings['themeConfig']>;
  seo?: z.infer<typeof siteSeoSchema>;
  name: string;
  domain: string;
  language: string;
  timezone: string;
  description: string;
  logo: string;
  theme: string;
  navigation: Navigation[];
  footer: string;
  themeConfig: {
    accent: string;
    background: string;
    font: string;
    width: number;
    radius: number;
    spacing: number;
  };
  taxonomies: {
    id: string;
    label: string;
    description?: string;
    slug?: string;
    parentId?: string;
    kind?: 'category' | 'tag';
  }[];
  extensions: Record<string, any>;
  sourceUrl: string;
  regions?: { header?: string; before?: string; after?: string; footer?: string };
}
export const defaultSettings: Settings = {
  name: 'Weava',
  domain: 'http://localhost:4322',
  language: 'zh-CN',
  timezone: 'Asia/Shanghai',
  description: '让内容有自己的空间。',
  logo: '',
  theme: 'weava',
  navigation: [
    { label: '文章', url: '/blog/' },
    { label: '作品', url: '/work/' },
    { label: '文档', url: '/docs/' },
    { label: '资源', url: '/resources/' },
  ],
  footer: '用 Weava 构建',
  themeConfig: {
    accent: '#315c4c',
    background: '#f6f5f0',
    font: 'system-ui, sans-serif',
    width: 1180,
    radius: 16,
    spacing: 24,
  },
  taxonomies: [],
  extensions: {},
  sourceUrl: '',
};

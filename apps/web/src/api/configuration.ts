import { layouts, saveLayout } from '@weava/core/render';
import { contentTypes, saveConfiguration } from '@weava/core/content';
import { resolveSiteInfo } from '@weava/core/content';

import type { AdminHandlers, ApiServices } from './types.ts';
export function configurationHandlers(services: Pick<ApiServices, 'site' | 'jobs'>) {
  const { site } = services;

  return {
    settings: async () => {
      return site.settings();
    },
    siteInfo:async()=>resolveSiteInfo(site),
    saveSettings: async ({ body: data }) => {
      return saveConfiguration(site,services.jobs,'settings',data.apply,()=>site.saveSettings(data.value,data.revision));
    },
    types: async () => {
      return contentTypes(site);
    },
    saveType: async ({ body: data }) => {
      return site.saveType(data.value, data.revision ?? null);
    },
    terms: async () => {
      return site.terms();
    },
    saveTerm: async ({ body: data }) => {
      return saveConfiguration(site,services.jobs,'term',data.apply,()=>site.saveTerm(data.value,data.revision??null));
    },
    layouts: async () => {
      return layouts(site);
    },
    saveLayout: async ({ body: data }) => {
      return saveLayout(site, data.value, data.revision ?? null);
    },
  } satisfies Pick<
    AdminHandlers,
    | 'settings'
    | 'siteInfo'
    | 'saveSettings'
    | 'types'
    | 'saveType'
    | 'terms'
    | 'saveTerm'
    | 'layouts'
    | 'saveLayout'
  >;
}

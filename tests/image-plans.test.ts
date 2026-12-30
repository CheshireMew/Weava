import { afterEach, expect, it } from 'vitest';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { Site, savePublicationPlan, reviewPublicationPlan, runPublicationPlan, runPublicationPlans, cancelPublicationPlan, uploadMedia, saveMediaMetadata, saveImagePreset, imageVariant } from '@weava/core';
import { entrySchema } from '@weava/contracts';
const root = (process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests') + '/image-plans-' + Date.now(), sites: Site[] = []; let sequence = 0;
const create = () => { const site = new Site(root + '/' + sequence++); sites.push(site); return site; };
const entry = (id: string, extra = {}) => entrySchema.parse({ id, kind: 'page', title: id, path: '/' + id + '/', ...extra });
afterEach(() => sites.splice(0).forEach((site) => site.close()));
it('keeps withdrawn articles offline across full releases and preserves edits made after review', async () => {
  const site = create();
  const old = site.saveEntry(entry('old', { status: 'published' }), null);
  const draft = site.saveEntry(entry('draft'), null);
  site.publish({ ids: [old.id, draft.id] });
  const plan = savePublicationPlan(site, {
    id: 'take-down', name: '撤下',
    actions: [old, draft].map(({ id, revision }) => ({ id, revision, action: 'withdraw' as const })),
  }, null);
  const reviewed = reviewPublicationPlan(site, plan.id, plan.revision);
  const edit = site.saveEntry({ ...old.value, title: '保留新稿' }, old.revision);
  await runPublicationPlan(site, plan.id, plan.revision, async () => {}, reviewed.review.options);
  const saved = site.store.get('entry', old.id)!;
  expect(saved.value).toMatchObject({ status: 'draft', title: '保留新稿' });
  expect(saved.revision).toBeGreaterThan(edit.revision);
  expect(site.store.get('entry', draft.id)!.revision).toBe(draft.revision);
  expect(site.publish({ scope: 'all' }).entries).toEqual([]);
  expect(site.publish({ ids: [old.id] }).entries).toMatchObject([{ title: '保留新稿' }]);
});
it('rolls back changes to the working copy when a withdrawal fails to commit', () => {
  const site = create(), old = site.saveEntry(entry('old', { status: 'published' }), null);
  const live = site.publish();
  expect(() => site.publish({ ids: [], withdrawIds: [old.id], failAt: 'commit' })).toThrow(/提交失败/);
  expect(site.store.get('entry', old.id)!.revision).toBe(old.revision);
  expect(site.release()!.id).toBe(live.id);
  expect(site.withdraw(old.id, old.revision, true).value.status).toBe('archived');
});
it('publishes frozen revisions and withdraws in one plan without adopting later drafts', async () => {
  const site = create(), old = site.saveEntry(entry('old'), null), a = site.saveEntry(entry('a'), null), b = site.saveEntry(entry('b'), null);
  site.publish({ ids: [old.id] });
  const plan = savePublicationPlan(site, { id: 'launch', name: '上线', actions: [{ id: a.id, revision: a.revision, action: 'publish' }, { id: b.id, revision: b.revision, action: 'publish' }, { id: old.id, revision: old.revision, action: 'withdraw' }] }, null);
  site.saveEntry({ ...a.value, title: '后来改稿' }, a.revision);
  const check = reviewPublicationPlan(site, plan.id, plan.revision);
  await runPublicationPlan(site, plan.id, plan.revision, async () => {}, check.review.options);
  expect(site.release()!.entries.map((entry) => entry.id)).toEqual(['a', 'b']); expect(site.release()!.entries[0].title).toBe('a');
  expect(site.store.get('entry', 'a')!.value.title).toBe('后来改稿'); expect(site.store.get('publication-plan', plan.id)!.value.status).toBe('complete');
  await expect(runPublicationPlan(site, plan.id, plan.revision, async () => {})).rejects.toThrow(/变化/);
});
it('keeps the active release intact on renderer failure and runs overdue persisted plans once', async () => {
  const site = create(), a = site.saveEntry(entry('a'), null); site.publish({ ids: ['a'] }); const first = site.release()!.id;
  const b = site.saveEntry(entry('b'), null), plan = savePublicationPlan(site, { id: 'due', name: '定时批次', dueAt: new Date(Date.now() + 10000).toISOString(), actions: [{ id: b.id, revision: b.revision, action: 'publish' }] }, null);
  const failed = await runPublicationPlans(site, async () => { throw new Error('渲染失败'); }, Date.now() + 20000);
  expect(failed.failed).toEqual([plan.id]); expect(site.release()!.id).toBe(first);
  const current = site.store.get('publication-plan', plan.id)!;
  const retry = savePublicationPlan(site, { ...current.value, dueAt: new Date(Date.now() + 10000).toISOString() }, current.revision);
  site.close(); sites.splice(sites.indexOf(site), 1); const reopened = new Site(site.root); sites.push(reopened);
  expect((await runPublicationPlans(reopened, async () => {}, Date.now() + 20000)).completed).toEqual([retry.id]);
  expect((await runPublicationPlans(reopened, async () => {}, Date.now() + 20000)).completed).toEqual([]);
  expect(reopened.store.get('entry', a.id)!.revision).toBe(a.revision);
});
it('refuses stale plan review, duplicate actions and cancellation without changing publication', async () => {
  const site = create(), a = site.saveEntry(entry('a'), null); site.publish({ ids: ['a'] });
  expect(() => savePublicationPlan(site, { id: 'bad', name: '重复', actions: [{ id: 'a', revision: a.revision, action: 'publish' }, { id: 'a', revision: a.revision, action: 'withdraw' }] }, null)).toThrow(/一次/);
  const plan = savePublicationPlan(site, { id: 'a', name: '计划', actions: [{ id: 'a', revision: a.revision, action: 'withdraw' }] }, null), review = reviewPublicationPlan(site, plan.id, plan.revision);
  site.saveEntry(entry('b'), null);
  const changedRelease=site.publish({ids:['b']});
  await expect(runPublicationPlan(site, plan.id, plan.revision, async () => {}, review.review.options)).rejects.toThrow(/预检/);
  cancelPublicationPlan(site, plan.id, plan.revision);
  await expect(runPublicationPlan(site, plan.id, plan.revision, async () => {})).rejects.toThrow(/变化/); expect(site.release()!.id).toBe(changedRelease.id); expect(site.release()!.entries).toHaveLength(2);
});
it('reuses parameter-addressed images, respects focal crops and preserves originals and access policy', async () => {
  const site = create(), blue = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#0000ff' } }).png().toBuffer();
  const bytes = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).composite([{ input: blue, left: 200, top: 0 }]).png().toBuffer();
  const media = await uploadMedia(site, bytes, 'original.png');
  const updated = saveMediaMetadata(site, media.id, { name: media.value.name, focalPoint: { x: 90, y: 50 } }, media.revision);
  saveImagePreset(site, { id: 'square', label: '方图', spec: { width: 100, height: 100, format: 'webp' } }, null);
  const one = await imageVariant(site, { id: media.id, revision: updated.revision, presetId: 'square' }), two = await imageVariant(site, { id: media.id, revision: updated.revision, presetId: 'square' });
  expect(one.revision).toBe(two.revision); expect(one.value).toMatchObject({ width: 100, height: 100 });
  const pixel = await sharp(site.root + one.value.url).extract({ left: 50, top: 50, width: 1, height: 1 }).raw().toBuffer(); expect(pixel[0]).toBeLessThan(20); expect(pixel[2]).toBeGreaterThan(230);
  const different = await imageVariant(site, { id: media.id, revision: updated.revision, spec: { width: 120, height: 100, format: 'jpeg', quality: 90 } }); expect(different.id).not.toBe(one.id);
  expect(readFileSync(site.root + media.value.url)).toEqual(bytes);
  site.saveEntry(entry('private', { visibility: 'private', cover: one.value.url }), null);
  expect(site.isPrivateMedia(one.value.url)).toBe(true); expect(site.isPrivateMedia(media.value.url)).toBe(true);
  await expect(imageVariant(site, { id: media.id, revision: media.revision, presetId: 'square' })).rejects.toThrow(/变化/);
});

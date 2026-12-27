import {
  preparePublication,
  publish,
  savePublicationReview,
  type PublicationSite,
} from './publication.ts';
import { visitBlocks } from './layouts.ts';
import { blockTypes, WeavaError, type Release, type Block, type PublishOptions } from '@weava/contracts';
import type { Site } from './site.ts';
import { publishedHasBlocks } from './release-reader.ts';
import { ReleaseRepository } from './release-repository.ts';
import { PublicRelease } from './public-release.ts';
import { ReleaseRollback } from './release-rollback.ts';

export class SiteReleases {
  private repository: ReleaseRepository;
  private publicView: PublicRelease;
  private recovery: ReleaseRollback;
  constructor(
    private site: PublicationSite &
      Pick<
        Site,
        'job' | 'extensionThemes' | 'previewPublication' | 'publish' | 'saveEntry' | 'withdrawalOptions'
      >,
  ) {
    this.repository = new ReleaseRepository(site.store);
    this.publicView = new PublicRelease(site);
    this.recovery = new ReleaseRollback(site);
  }
  query(...args: Parameters<ReleaseRepository['query']>) {
    return this.repository.query(...args);
  }
  nextDueAt(...args: Parameters<ReleaseRepository['nextDueAt']>) {
    return this.repository.nextDueAt(...args);
  }
  recent(...args: Parameters<ReleaseRepository['recent']>) {
    return this.repository.recent(...args);
  }
  currentId(...args: Parameters<ReleaseRepository['currentId']>) {
    return this.repository.currentId(...args);
  }
  release(...args: Parameters<ReleaseRepository['release']>) {
    return this.repository.release(...args);
  }
  releases(...args: Parameters<ReleaseRepository['releases']>) {
    return this.repository.releases(...args);
  }
  visibleRelease(...args: Parameters<PublicRelease['visibleRelease']>) {
    return this.publicView.visibleRelease(...args);
  }
  isPrivateMedia(...args: Parameters<PublicRelease['isPrivateMedia']>) {
    return this.publicView.isPrivateMedia(...args);
  }
  redirect(...args: Parameters<PublicRelease['redirect']>) {
    return this.publicView.redirect(...args);
  }
  search(...args: Parameters<PublicRelease['search']>) {
    return this.publicView.search(...args);
  }
  inspectCurrent(...args: Parameters<ReleaseRollback['inspectCurrent']>) {
    return this.recovery.inspectCurrent(...args);
  }
  previewRollback(...args: Parameters<ReleaseRollback['previewRollback']>) {
    return this.recovery.previewRollback(...args);
  }
  rollback(...args: Parameters<ReleaseRollback['rollback']>) {
    return this.recovery.rollback(...args);
  }
  previewPublication(options: PublishOptions = {}) {
    return savePublicationReview(this.site, options, preparePublication(this.site, options));
  }
  publish(options: PublishOptions = {}) {
    return publish(this.site, options);
  }
  withdrawalOptions(id: string, revision: number) {
    const row = this.site.store.get('entry', id);
    if (!row || row.revision !== revision) throw new WeavaError('内容已变化，请重新载入。', 409);
    const published = this.site.release()?.entries.find((entry) => entry.id === id);
    return published
      ? this.site.previewPublication({
          scope: 'entries',
          ids: [],
          withdrawIds: [id],
          withdrawRevisions: { [id]: published.revisionId! },
        }).options
      : null;
  }
  withdraw(id: string, revision: number, archive = false, reviewed?: PublishOptions | null) {
    return this.site.store.raw
      .transaction(() => {
        const row = this.site.store.get('entry', id);
        if (!row || row.revision !== revision) throw new WeavaError('内容已变化，请重新载入。', 409);
        const options = reviewed === undefined ? this.site.withdrawalOptions(id, revision) : reviewed;
        if (options) this.site.publish(options);
        const saved = this.site.saveEntry(
          { ...row.value, status: archive ? 'archived' : 'draft' },
          revision,
        );
        return saved;
      })
      .immediate();
  }
  validateReleaseExtensions(release: Release) {
    const missing = new Set<string>();
    const check = (block: Block) => {
      if (!blockTypes.includes(block.type) && !this.site.blockRenderers[block.type])
        missing.add(block.type);
    };
    for (const entry of release.entries) if (publishedHasBlocks(entry)) visitBlocks(entry.blocks, check);
    for (const layout of release.layouts ?? []) visitBlocks(layout.blocks, check);
    if (
      !['weava', 'newsletter', 'library', ...this.site.extensionThemes].includes(release.settings.theme)
    )
      missing.add('主题 ' + release.settings.theme);
    if (missing.size) throw new WeavaError('请先恢复或启用公开版本所需的扩展。', 409, [...missing]);
  }
}

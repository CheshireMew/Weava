import { extension } from '@weava/core/extensions';
import { checkImportedRecords, inspectMigrationTarget, pendingImport, recoverImportFiles, withImportFiles, publishImport } from '@weava/core/migration';
import { withInstanceMaintenance } from '@weava/core/maintenance';
import { Site } from '@weava/core/site';
import { WeavaError, type Entry } from '@weava/contracts';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { atomicJson } from '../../runtime-common/src/files.ts';
import { now } from '../../runtime-common/src/identity.ts';
import { importCryptoAnalytics } from './crypto-migration-analytics.ts';
import { registerCryptoMedia, stageCryptoAssets } from './crypto-migration-assets.ts';
import {
  collectCryptoDrafts,
  importCryptoPublicContent,
  restoreCryptoDrafts,
} from './crypto-migration-content.ts';
import { installCryptoExtension } from './crypto-migration-extension.ts';
import { importCryptoHistory } from './crypto-migration-history.ts';
import {
  cryptoEntryWriter,
  importCryptoSettings,
  type MigratedEntry,
  type MigrationIssue,
} from './crypto-migration-records.ts';
import { prepareCryptoMigration } from './crypto-migration-source.ts';

export async function migrateCrypto(
  source: string,
  target: string,
  capture: string,
  dryRun = false,
) {
  const input = prepareCryptoMigration(source, target, capture, dryRun);
  const { plan } = input;
  const compatibility: { id: string; path: string; mode: string }[] = [];
  const entries: { value: Entry; hash: string }[] = [];
  const collect = (value: Entry, hash: string) => {
    entries.push({ value, hash });
  };
  importCryptoPublicContent(input, collect, compatibility);
  const publicIds = new Set(entries.map((row) => row.value.id));
  collectCryptoDrafts(input, publicIds, collect);
  const ids = entries.map((row) => row.value.id);
  const preflight = () =>
    inspectMigrationTarget(target, (get) => checkImportedRecords(get, ids, 'settings'));
  if (dryRun) {
    if (existsSync(pendingImport(target)))
      throw new WeavaError('上次迁移中断，请先重新执行原迁移恢复目标站。', 409);
    preflight();
    return { ...plan, dryRun: true };
  }
  return withInstanceMaintenance(target, async () => {
    if (existsSync(pendingImport(target))) {
      const previous = new Site(target);
      try {
        recoverImportFiles(previous);
      } finally {
        previous.close();
      }
    }
    preflight();
    const site = new Site(target);
    try {
      return await withImportFiles(
        site,
        async (stage) => {
          mkdirSync(join(stage, 'imports'), { recursive: true });
          if (!existsSync(join(target, 'site.json')))
            atomicJson(join(stage, 'site.json'), { version: 1, port: 4323 });
          stageCryptoAssets(input, stage);
          await installCryptoExtension(target, stage);
          await importCryptoAnalytics(source, stage, target);
        },
        async () => {
          await extension(site, {}, { mode: 'worker' });
        },
        () => {
          checkImportedRecords((scope, id) => site.store.get(scope, id), ids, 'settings');
          const imported: MigratedEntry[] = [],
            conflicts: MigrationIssue[] = [];
          const settings = importCryptoSettings(site, input);
          const put = cryptoEntryWriter(site, imported);
          for (const { value, hash } of entries) put(value, hash);
          const changed = new Set(imported.filter((row) => !row.unchanged).map((row) => row.id));
          const toPublish = [...changed].filter((id) => publicIds.has(id));
          const previous = site.release();
          const withdrawIds = (previous?.entries ?? [])
            .filter((row) => changed.has(row.id) && !publicIds.has(row.id))
            .map((row) => row.id);
          if (settings || toPublish.length || withdrawIds.length || !previous)
            publishImport(site, {
              ids: toPublish,
              withdrawIds,
              settings,
              label: '从加密网站迁移公开版本',
            });
          restoreCryptoDrafts(site, input, new Set(toPublish));
          const historyCount = importCryptoHistory(site, input, conflicts);
          if (conflicts.length)
            throw new WeavaError('无法完整导入历史，迁移已取消。', 409, conflicts);
          registerCryptoMedia(site, input);
          return {
            report: {
              ...plan,
              imported,
              compatibility,
              conflicts,
              historyCount,
              completedAt: now(),
              sourceUnchanged: true,
            },
            result: {
              ...plan,
              imported: imported.length,
              compatibility: compatibility.length,
              historyCount,
              conflicts,
            },
          };
        },
        'imports/migration-report.json',
      );
    } finally {
      site.close();
    }
  });
}

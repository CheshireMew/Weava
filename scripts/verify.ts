import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
export const architectureTests = [
  'query-rules',
  'runtime-common',
  'cli-commands',
  'manager-commands',
  'api-contracts',
  'managed-jobs',
  'windows-entrypoints',
  'architecture-boundaries',
  'architecture-repairs',
  'architecture-audit-fixes',
  'admin-cache-invalidation',
  'admin-query-cache',
  'admin-error-recovery',
  'admin-navigation-performance',
  'notes-ui',
  'draft-repository',
  'local-drafts',
  'entry-autosave',
  'edit-session',
  'settings-application',
  'seo-upgrade',
  'job-runner',
  'core',
  'shared-runtime',
  'revisions',
  'managed-recovery',
  'comments-edit-session',
  'publication-scheduler',
  'media-manager',
  'temporary-lifecycle',
  'upgrade-activation',
  'upload-identity',
  'functional-completion',
  'functional-storage',
  'public-locale',
  'module-boundaries',
  'backup-consistency',
  'public-runtime',
  'task-service',
  'media-groups',
  'extension-lifecycle',
  'drag-upload-ui',
  'media-picker-workflow',
  'publication-dialog',
  'entry-options-ui',
  'start-message',
  'theme-isolation',
  'site-theme-workflow',
  'library',
  'library-repair',
  'imported-seo',
  'video-sitemap',
  'remote-media-response',
  'extension-update',
  'program-assets',
  'reader-experience',
  'owner-navigation',
  'article-interactions',
].map(
  (name) =>
    'tests/' +
    name +
    '.test.' +
    ([
      'admin-query-cache',
      'admin-error-recovery',
      'admin-navigation-performance',
      'notes-ui',
      'entry-autosave',
      'comments-edit-session',
      'media-manager',
      'drag-upload-ui',
      'media-picker-workflow',
      'publication-dialog',
      'entry-options-ui',
    ].includes(name)
      ? 'tsx'
      : 'ts'),
);
async function run(args: string[], extra: NodeJS.ProcessEnv = {}) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, ...extra, ASTRO_TELEMETRY_DISABLED: '1' },
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error('验证失败，退出码：' + code)),
    );
  });
}
const unit = process.argv.includes('--unit'),
  managedOnly = process.argv.includes('--managed-only'),
  managed = managedOnly || process.argv.includes('--managed');
if (unit && managed) throw new Error('不能在单元检查中请求真实托管程序。');
const vitest = resolve('node_modules/vitest/vitest.mjs'),
  lifecycle = 'tests/managed-upgrade-lifecycle.test.ts';
if (!managedOnly) {
  if (!unit) await run(['--import', 'tsx', resolve('scripts/check.ts')]);
  await run([
    vitest,
    'run',
    ...(unit
      ? architectureTests
      : [
          '--exclude',
          'tests/http-lifecycle.test.ts',
          '--exclude',
          'tests/recovery-boundaries.test.ts',
          ...(managed ? ['--exclude', lifecycle] : []),
        ]),
  ]);
  if (!unit) await run(['--import', 'tsx', resolve('scripts/check-http.ts')]);
}
if (managed) {
  const base = resolve(process.env.WEAVA_TEST_OUTPUT ?? 'D:/Tools/cache/weava/tests');
  mkdirSync(base, { recursive: true });
  const output = mkdtempSync(join(base, 'upgrade-')),
    reuse = managedOnly && process.env.WEAVA_TEST_PROGRAM,
    program = reuse ? resolve(reuse) : join(output, 'program');
  if (!reuse) await run(['--import', 'tsx', resolve('scripts/build.ts')], {
    WEAVA_BUILD_OUTPUT: program,
    WEAVA_BUILD_CACHE: join(output, 'cache'),
  });
  console.log('托管验证程序', program);
  const results = join(output, 'results.json');
  await run(
    [
      vitest,
      'run',
      lifecycle,
      '--reporter=default',
      '--reporter=json',
      '--outputFile.json=' + results,
    ],
    {
      WEAVA_TEST_PROGRAM: program,
      WEAVA_TEST_OUTPUT: join(output, 'cases'),
      WEAVA_REQUIRE_MANAGED_TESTS: '1',
    },
  );
  const summary = JSON.parse(readFileSync(results, 'utf8'));
  const assertions = summary.testResults.flatMap((file: any) => file.assertionResults);
  if (
    assertions.length !== 2 ||
    assertions.some((item: any) => item.status !== 'passed') ||
    !['WVA-01', 'WVA-04'].every((id) =>
      assertions.some((item: any) => item.title.startsWith(id + ' ')),
    )
  )
    throw new Error('真实托管升级或停站检查被跳过，未完成验证。');
}

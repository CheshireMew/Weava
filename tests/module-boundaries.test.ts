import { expect, it } from 'vitest';
import { checkModuleSource, moduleDependencies } from '../scripts/module-dependencies.ts';
const paths = new Set([
  'apps/admin/src/Example.tsx',
  'packages/contracts/src/index.ts',
  'packages/core/src/index.ts',
  'packages/core/src/site.ts',
  'packages/core/src/api/site.ts',
  'packages/crypto-migration/src/migrate.ts',
]);
it.each([
  "export * from '../../crypto-migration/src/migrate.ts';",
  "import type {Migration} from '../../crypto-migration/src/migrate.ts';",
  "const adapter=()=>import('../../crypto-migration/src/migrate.ts');",
])('keeps optional migration adapters out of the core dependency graph: %s',source=>{
  expect(()=>checkModuleSource('packages/core/src/compat.ts',source,paths)).toThrow(/依赖方向/);
});
it.each([
  "import type {Site} from '@weava/core';",
  "export type {Site} from '../../../packages/core/src/site.ts';",
  "type S=import('@weava/core').Site;",
  "async function load(){return import('@weava/core')}",
])('enforces browser boundaries for all dependency forms: %s', (source) => {
  expect(() => checkModuleSource('apps/admin/src/Example.tsx', source, paths)).toThrow(/依赖方向/);
});
it('parses Astro frontmatter, script imports and expression imports using the installed compiler', () => {
  const source =
    '---\nimport type {Site} from "./site.ts";\n---\n<script>import {Site} from "./site.ts";</script>{import("./site.ts")}';
  expect(moduleDependencies('example.astro', source)).toEqual(
    expect.arrayContaining([
      { specifier: './site.ts', kind: 'type' },
      { specifier: './site.ts', kind: 'static' },
      { specifier: './site.ts', kind: 'dynamic' },
    ]),
  );
  expect(() =>
    checkModuleSource(
      'apps/admin/src/Example.astro',
      '---\nimport type {Site} from "@weava/core";\n---\n<div/>',
      paths,
    ),
  ).toThrow(/依赖方向/);
});
it('keeps type and deferred edges subject to boundaries without treating them as eager initialization cycles', () => {
  expect(
    checkModuleSource(
      'packages/core/src/site.ts',
      'import type {Site} from "./index.ts"; const load=()=>import("./index.ts");',
      paths,
    ),
  ).toEqual([]);
  expect(
    checkModuleSource('apps/admin/src/Example.tsx', 'import {x} from "@weava/contracts";', paths),
  ).toEqual(['packages/contracts/src/index.ts']);
});
it.each([
  'site.store.raw.prepare("SELECT 1")',
  'site["store"].get("entry", id)',
  'const {store: database} = site;',
])('keeps application services behind domain repositories: %s', (source) => {
  expect(() => checkModuleSource('packages/core/src/admin-content.ts', source, paths)).toThrow(
    /领域仓库/,
  );
});
it('allows domain services and repository-owned SQL at their respective boundaries', () => {
  expect(() =>
    checkModuleSource('packages/core/src/admin-content.ts', 'site.entryStore.query(input)', paths),
  ).not.toThrow();
  expect(() =>
    checkModuleSource(
      'packages/core/src/entry-repository.ts',
      'this.store.raw.prepare("SELECT 1")',
      paths,
    ),
  ).not.toThrow();
});

it.each([
  "import {Site} from '../../../packages/core/src/site.ts';",
  "import type {Site} from '../../../packages/core/src/site.ts';",
  "const load=()=>import('../../../packages/core/src/site.ts');",
  "import {Site} from '@weava/core';",
])('keeps web callers on the declared domain API: %s', source => {
  expect(() => checkModuleSource('apps/web/src/example.ts', source, paths)).toThrow(/公开接口/);
});
it('resolves public core subpaths without exposing the underlying file layout', () => {
  expect(checkModuleSource('apps/web/src/example.ts', "import {Site} from '@weava/core/site';", paths))
    .toEqual(['packages/core/src/api/site.ts']);
});

it.each(['packages/cli/src/run.ts', 'packages/crypto-migration/src/run.ts'])(
  'keeps %s on public core entry points',
  file => {
    expect(() => checkModuleSource(file, "import '../../core/src/site.ts';", paths)).toThrow(/公开接口/);
    expect(checkModuleSource(file, "import {Site} from '@weava/core/site';", paths))
      .toEqual(['packages/core/src/api/site.ts']);
  },
);
it('keeps the host independent of core, including lazy loads', () => {
  expect(() => checkModuleSource('packages/manager/src/host.ts', "import('@weava/core/site');", paths))
    .toThrow(/托管器/);
});
it('includes deferred runtime dependencies without adding type references to cycle checks', () => {
  const source = "import type {Site} from './index.ts'; const load=()=>import('./api/site.ts');";
  expect(checkModuleSource('packages/core/src/site.ts', source, paths, true))
    .toEqual(['packages/core/src/api/site.ts']);
});

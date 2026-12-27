import { runtimePort } from '../../runtime-common/src/runtime-port.ts';
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { staticRouteSchema } from '../../contracts/src/installation.ts';
import { descriptor, loadInstallation, updateInstallation } from './state.ts';
import { prepareProxy } from './proxy.ts';
import type { ManagedSite } from './site-service.ts';

export function configureDeployment(
  home: string,
  s: ManagedSite,
  opts: {
    proxyOrigin?: string;
    staticRoute?: string[];
    clearStaticRoutes?: boolean;
  },
) {
  const config = descriptor(s.root);
  if (opts.proxyOrigin) {
    const url = new URL(opts.proxyOrigin);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error('代理入口必须是无路径和凭据的 HTTP(S) 网址。');
    updateInstallation(home, (i) => {
      i.sites[s.id].proxyOrigin = url.origin;
    });
  }
  if (opts.staticRoute && opts.clearStaticRoutes) throw new Error('请选择登记或清空静态目录映射。');
  if (opts.staticRoute || opts.clearStaticRoutes) {
    const routes = (opts.staticRoute ?? []).map((value: string) => {
      const separator = value.indexOf('=');
      if (separator < 1) throw new Error('静态目录格式为 /网址前缀/=目录绝对路径。');
      const route = staticRouteSchema.parse({
        prefix: value.slice(0, separator),
        directory: resolve(value.slice(separator + 1)),
      });
      if (!statSync(route.directory).isDirectory())
        throw new Error('静态目录不存在：' + route.directory);
      return route;
    });
    if (new Set(routes.map((route: { prefix: string }) => route.prefix)).size !== routes.length)
      throw new Error('静态路径前缀不能重复。');
    updateInstallation(home, (i) => {
      i.sites[s.id].staticRoutes = routes;
    });
  }
  const port = runtimePort(s.root, config.port);
  const routes = loadInstallation(home).sites[s.id]?.staticRoutes ?? [];
  return {
    id: s.id,
    origin: 'http://127.0.0.1:' + port,
    proxyOrigin: loadInstallation(home).sites[s.id]?.proxyOrigin ?? null,
    staticRoutes: routes,
    start: [join(home, 'weava.cmd'), '--site', s.id, 'site', 'start'],
    ...prepareProxy(home, s.id, port, routes),
  };
}

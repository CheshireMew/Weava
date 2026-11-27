/** Business data extension; account data belongs to the site instance. */
import { cryptoState } from './state.ts';
import { sourceRefresher } from './refresh.ts';
import { cryptoRoutes } from './routes.ts';
import { cryptoBlocks } from './blocks.ts';
import { panels } from './panels.ts';
import { CRYPTO_VERSION } from './version.ts';
import type {RemoteMediaTransport} from '@weava/contracts';
export default async function ({ site,remoteMediaResponse }: { site: { root: string };remoteMediaResponse:RemoteMediaTransport }) {
  const state = cryptoState(site.root),
    refresh = sourceRefresher(state);
  return {
    id: 'crypto-blacknico',
    apiVersion: 1,
    version: CRYPTO_VERSION,
    label: 'Crypto 数据服务',
    migrationFiles: [],
    panels,
    schedules: [{ id: 'refresh-sources', intervalMs: 300000, runOnStart: true, run: refresh }],
    ...cryptoBlocks(state),
    route: cryptoRoutes(state,false,remoteMediaResponse),
  };
}

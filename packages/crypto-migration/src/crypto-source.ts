import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyCryptoSource } from '../../crypto-extension/program-package.ts';

/** Keep the editable source tree complete when an extension is installed. */
export function installCryptoSource(
  source: string,
  destination: string,
  entry: 'index' | 'legacy',
) {
  mkdirSync(destination, { recursive: true });
  copyCryptoSource(source, join(destination, 'crypto-src'));
  writeFileSync(
    join(destination, 'index.ts'),
    `export { default } from './crypto-src/${entry}.ts';\n`,
  );
}

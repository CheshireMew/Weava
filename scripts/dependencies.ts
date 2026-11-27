import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const check = process.argv.includes('--check');
const rows = [];
for (const [name, version] of Object.entries({
  ...manifest.dependencies,
  ...manifest.devDependencies,
})) {
  if (String(version).startsWith('workspace:')) continue;
  const pkg = JSON.parse(readFileSync('node_modules/' + name + '/package.json', 'utf8'));
  rows.push({
    name,
    version: pkg.version,
    license: pkg.license,
    homepage: pkg.homepage ?? pkg.repository?.url,
    usage: manifest.dependencies[name] ? 'runtime' : 'development',
  });
}
const path = 'docs/dependencies.json', current = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
const changed = current?.frameworkLicense !== manifest.license || JSON.stringify(current?.packages) !== JSON.stringify(rows);
if (changed && check) throw new Error('依赖声明未同步，请运行 node --import tsx scripts/dependencies.ts。');
if (changed) writeFileSync(path, JSON.stringify({ generatedAt: new Date().toISOString(), frameworkLicense: manifest.license, packages: rows }, null, 2));
console.log(JSON.stringify({ packages: rows.length, checked: check, changed }));

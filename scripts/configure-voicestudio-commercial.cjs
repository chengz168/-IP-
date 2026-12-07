const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const { execFileSync } = require('node:child_process');

const POLICY_NAME = 'superip-commercial-policy.mjs';
const RETURN_JSON = /return await\(await ([\w$]+)\(([\w$]+),([\w$]+)\)\)\.json\(\)/g;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function patchClient(source) {
  if (source.includes(POLICY_NAME)) throw Error('客户端已包含商用筛选，拒绝重复修改');
  const matches = [...source.matchAll(RETURN_JSON)];
  if (matches.length !== 1) throw Error('VoiceStudio API 客户端结构不匹配，停止修改');
  const [original, request, route, options] = matches[0];
  return `import {createCommercialResponseFilter as __vsCreateFilter} from "./${POLICY_NAME}";\n` +
    `const __vsFilter=__vsCreateFilter(async()=>await(await ${request}("/models")).json());\n` +
    source.replace(original,
      `return __vsFilter(${route},await(await ${request}(${route},${options})).json(),${options})`);
}

function assertInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('目标路径越界');
}

function replaceChecked(target, staged, expected) {
  const next = fs.readFileSync(staged);
  const current = fs.existsSync(target) ? fs.readFileSync(target) : null;
  if (current && hash(current) === hash(next)) return 'already-applied';
  if ((current ? hash(current) : null) !== expected) throw Error(`文件已变化，停止覆盖：${target}`);
  const temp = `${target}.superip-commercial.tmp`;
  fs.writeFileSync(temp, next, { flag: 'wx' });
  fs.renameSync(temp, target);
  return 'applied';
}

async function prepare(resources, output) {
  resources = path.resolve(resources);
  output = path.resolve(output);
  const archive = path.join(resources, 'app.asar');
  const pkg = JSON.parse(asar.extractFile(archive, 'package.json'));
  if (pkg.name !== 'voicestudio-electron' || pkg.version !== '0.5.9-beta.11') {
    throw Error('此补丁仅适用于 VoiceStudio 0.5.9-beta.11');
  }
  if (fs.existsSync(output)) throw Error('补丁输出目录已存在，请先核对已有收据');
  const entries = asar.listPackage(archive).map(file => file.replace(/^[\\/]+/, ''));
  const candidates = entries.filter(file => /out[\\/]renderer[\\/]assets[\\/]client-[\w-]+\.js$/.test(file))
    .filter(file => [...asar.extractFile(archive, file).toString().matchAll(RETURN_JSON)].length === 1);
  if (candidates.length !== 1) throw Error('无法唯一定位桌面 API 客户端');
  const client = candidates[0];
  const webAssets = path.join(resources, 'frontend', 'dist', 'assets');
  const webClients = fs.readdirSync(webAssets).filter(file => /^client-[\w-]+\.js$/.test(file))
    .filter(file => [...fs.readFileSync(path.join(webAssets, file), 'utf8').matchAll(RETURN_JSON)].length === 1);
  if (webClients.length !== 1) throw Error('无法唯一定位网页 API 客户端');
  fs.mkdirSync(output, { recursive: true });
  const extracted = path.join(output, 'desktop-source');
  asar.extractAll(archive, extracted);
  const policy = fs.readFileSync(path.join(__dirname, '../integrations/voicestudio-commercial/policy.mjs'));
  const desktopClient = path.join(extracted, client);
  fs.writeFileSync(desktopClient, patchClient(fs.readFileSync(desktopClient, 'utf8')));
  fs.writeFileSync(path.join(path.dirname(desktopClient), POLICY_NAME), policy);
  const stagedArchive = path.join(output, 'app.asar');
  await asar.createPackage(extracted, stagedArchive);
  // 重打包后逐项比对，确保未夹带其他前端、主进程或依赖改动。
  let unchanged = 0;
  for (const file of entries) {
    if (!asar.statFile(archive, file).size || file === client) continue;
    if (hash(asar.extractFile(archive, file)) !== hash(asar.extractFile(stagedArchive, file))) {
      throw Error(`非目标文件发生变化：${file}`);
    }
    unchanged++;
  }
  const backup = path.join(output, 'backup');
  fs.mkdirSync(backup);
  fs.copyFileSync(archive, path.join(backup, 'app.asar'));
  const webClient = path.join(webAssets, webClients[0]);
  const stagedWeb = path.join(output, webClients[0]);
  fs.copyFileSync(webClient, path.join(backup, webClients[0]));
  fs.writeFileSync(stagedWeb, patchClient(fs.readFileSync(webClient, 'utf8')));
  const stagedPolicy = path.join(output, POLICY_NAME);
  fs.writeFileSync(stagedPolicy, policy);
  const targets = [
    { kind: 'web', target: path.join(webAssets, POLICY_NAME), staged: stagedPolicy, before: null },
    { kind: 'web', target: webClient, staged: stagedWeb, before: hash(fs.readFileSync(webClient)) },
    { kind: 'desktop', target: archive, staged: stagedArchive, before: hash(fs.readFileSync(archive)) },
  ].map(row => ({ ...row, after: hash(fs.readFileSync(row.staged)) }));
  const manifest = { version: pkg.version, resources, preparedAt: new Date().toISOString(),
    desktopClient: client, unchangedArchiveFiles: unchanged, targets };
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

function apply(output, kind) {
  output = path.resolve(output);
  const manifest = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json')));
  if (kind === 'desktop') {
    const executable = path.join(path.dirname(manifest.resources), 'VoiceStudio.exe');
    // 运行期间不覆盖 ASAR，避免旧进程缓存的偏移与新包不一致。
    const running = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_Process -Filter "Name = \'VoiceStudio.exe\'" | Select-Object -ExpandProperty ExecutablePath | ConvertTo-Json -Compress'],
    { encoding: 'utf8', windowsHide: true }).trim() || '[]');
    const paths = Array.isArray(running) ? running : [running];
    if (paths.some(file => !file || path.resolve(file).toLowerCase() === executable.toLowerCase())) {
      throw Error('VoiceStudio 仍在运行；请在任务结束并正常退出后应用桌面补丁');
    }
  }
  for (const row of manifest.targets.filter(row => row.kind === kind)) {
    assertInside(manifest.resources, row.target);
    assertInside(output, row.staged);
    if (hash(fs.readFileSync(row.staged)) !== row.after) throw Error('补丁文件校验失败');
    console.log(row.target, replaceChecked(row.target, row.staged, row.before));
  }
}

module.exports = { patchClient, prepare, apply, replaceChecked };
if (require.main === module) {
  const [action, first, second] = process.argv.slice(2);
  Promise.resolve().then(async () => {
    if (action === 'prepare') console.log(JSON.stringify(await prepare(first, second), null, 2));
    else if (action === 'apply-web') apply(first, 'web');
    else if (action === 'apply-desktop') apply(first, 'desktop');
    else throw Error('用法：prepare <resources目录> <补丁目录> | apply-web <补丁目录> | apply-desktop <补丁目录>');
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

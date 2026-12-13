import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

const [revision = 'HEAD', output = 'release'] = process.argv.slice(2);
const commit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}'],
  { encoding: 'utf8' }).trim();

function run(command, args, cwd) {
  const result = process.platform === 'win32' && command === 'npm'
    ? spawnSync('cmd.exe', ['/d', '/c', 'npm', ...args], { cwd, stdio: 'inherit' })
    : spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' failed with status ' + result.status);
}

const destination = resolve(output);
await mkdir(destination, { recursive: true });
const temporaryRoot = await realpath(destination);
const temporary = await mkdtemp(join(temporaryRoot, 'nehli-release-'));
try {
  const snapshot = join(temporary, 'source');
  const bundle = join(temporary, 'bundle');
  const gitArchive = join(temporary, 'source.tar');
  await mkdir(snapshot);
  await mkdir(bundle);
  run('git', ['archive', '--format=tar', '--output=' + gitArchive, commit]);
  run('tar', ['-xf', gitArchive, '-C', snapshot]);

  const frontend = join(snapshot, 'frontend');
  run('npm', ['ci', '--no-audit', '--no-fund'], frontend);
  run('npm', ['run', 'ng', '--', 'build', '--base-href', '/nehli/'], frontend);
  await cp(join(frontend, 'dist', 'nehli'), join(bundle, 'web'), { recursive: true });

  const backend = join(bundle, 'backend');
  await mkdir(backend);
  for (const file of ['src', 'package.json', 'package-lock.json']) {
    await cp(join(snapshot, 'backend', file), join(backend, file), { recursive: true });
  }
  await writeFile(join(bundle, 'REVISION'), commit + '\n');
  await writeFile(join(bundle, 'BUILD_NODE'), process.version + '\n');
  const deploy = await readFile(join(snapshot, 'scripts', 'deploy-pi.sh'), 'utf8');
  await writeFile(join(bundle, 'deploy-pi.sh'), deploy.replaceAll('\r\n', '\n'));

  const archive = join(destination, 'nehli-' + commit + '.tar.gz');
  run('tar', ['-czf', archive, '-C', bundle, 'REVISION', 'BUILD_NODE', 'deploy-pi.sh', 'backend', 'web']);
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(archive)) digest.update(chunk);
  await writeFile(archive + '.sha256', digest.digest('hex') + '  ' + basename(archive) + '\n');
  console.log(archive);
} finally {
  if (dirname(temporary) === temporaryRoot && basename(temporary).startsWith('nehli-release-')) {
    await rm(temporary, { recursive: true, force: true });
  }
}

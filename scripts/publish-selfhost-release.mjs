import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const repository = process.env.GITHUB_REPOSITORY;
const commit = process.env.SELFHOST_BUILD_SHA ?? '';
assert.equal(repository, 'T0m-max/readest');
assert.match(commit, /^[a-f0-9]{40}$/);
assert.match(process.env.GITHUB_RUN_NUMBER ?? '', /^\d+$/);
assert.match(process.env.GITHUB_RUN_ATTEMPT ?? '', /^\d+$/);
const { version } = JSON.parse(fs.readFileSync('apps/readest-app/package.json', 'utf8'));
const artifactRun = process.env.SELFHOST_ARTIFACT_RUN_ID;
const macOS = process.argv.includes('--macos');
assert.ok(!(macOS && artifactRun), 'Draft recovery and macOS publication are separate operations');
if (artifactRun) assert.match(artifactRun, /^\d+$/);
const runTag = `selfhost-v${version}-${process.env.GITHUB_RUN_NUMBER}-`;
// A retry of the macOS job can have a later attempt number than the published release.
const tag = macOS ? process.env.SELFHOST_RELEASE_TAG
  : artifactRun ? process.env.SELFHOST_DRAFT_TAG : runTag + process.env.GITHUB_RUN_ATTEMPT;
assert.match(tag ?? '', /^selfhost-v[\w.-]+$/);
if (macOS) {
  assert.ok(tag.startsWith(runTag) && /^\d+$/.test(tag.slice(runTag.length)), 'Expected a release from this run');
}
if (artifactRun || macOS) {
  const release = JSON.parse(execFileSync('gh', [
    'release', 'view', tag, '--repo', repository, '--json', 'isDraft,targetCommitish',
  ], { encoding: 'utf8' }));
  assert.equal(release.isDraft, !macOS, macOS ? 'Expected a published release' : 'Recovery requires an unpublished draft');
  assert.equal(release.targetCommitish, commit, 'Release must target the original build commit');
}
const assetSizeLimit = 2 ** 31;
const requiredPackages = macOS ? { 'macos-universal': '.dmg' } : { 'windows-x64': '.exe', 'android-apk': '.apk' };
if (artifactRun && fs.existsSync('selfhost-artifacts/readest-selfhost-macos-universal')) {
  requiredPackages['macos-universal'] = '.dmg';
}
const staging = 'release-assets';
fs.mkdirSync(staging);
const assets = [];
const checksums = [];

for (const [platform, extension] of Object.entries(requiredPackages)) {
  const artifact = `readest-selfhost-${platform}`;
  const root = path.join('selfhost-artifacts', artifact);
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && path.extname(entry.name) === extension)
    .map(entry => path.join(entry.parentPath, entry.name))
    .sort();
  assert.ok(files.length, `${artifact} is missing ${extension}`);
  for (const file of files) {
    const oversized = fs.statSync(file).size >= assetSizeLimit;
    assert.ok(!oversized || file.endsWith('.apk'), `Release asset must be under 2 GiB: ${file}`);
    const name = `${artifact}-${path.basename(file).replace(/[^\w.-]/g, '-')}${oversized ? '.zip' : ''}`;
    const destination = path.join(staging, name);
    assert.ok(!fs.existsSync(destination), `Duplicate release asset: ${name}`);
    if (oversized) {
      // Preserve the APK bytes and signature while meeting GitHub's asset limit.
      execFileSync('zip', ['-q', '-j', destination, file], { stdio: 'inherit' });
    } else {
      fs.copyFileSync(file, destination);
    }
    assert.ok(fs.statSync(destination).size < assetSizeLimit, `Release asset must be under 2 GiB: ${name}`);
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(destination)) hash.update(chunk);
    checksums.push(`${hash.digest('hex')}  ${name}`);
    assets.push(destination);
  }
}

// A late DMG upload must never replace the Windows and Android checksums.
const checksumFile = path.join(staging, macOS ? 'SHA256SUMS-macos' : 'SHA256SUMS');
fs.writeFileSync(checksumFile, `${checksums.join('\n')}\n`);
assets.push(checksumFile);
const notesFile = path.join(staging, 'RELEASE_NOTES.md');
fs.writeFileSync(notesFile, [
  'Self-hosted client build from `feat/self-hosted-server`.',
  `Source commit: \`${commit}\`.`,
  ...(artifactRun ? [`Original build: https://github.com/${repository}/actions/runs/${artifactRun}`] : []),
  '',
  'Download the installer for your platform below. If the APK is provided as .apk.zip, extract it before installation; its signature is unchanged.',
  'Desktop packages are unsigned. Android uses a debug signature unless release-signing secrets are configured.',
  'Automatic updates are disabled. SHA256SUMS covers the initial installers.',
  'The universal macOS DMG is added when available, with SHA256SUMS-macos for a separate upload.',
  '',
].join('\n'));

if (artifactRun || macOS) {
  // macOS retries can only replace DMG assets and their own checksum file.
  execFileSync('gh', ['release', 'upload', tag, '--repo', repository, '--clobber', ...assets], { stdio: 'inherit' });
} else {
  execFileSync('gh', [
    'release', 'create', tag,
    '--repo', repository,
    '--target', commit,
    '--title', `Readest Selfhost ${version} (build ${process.env.GITHUB_RUN_NUMBER}.${process.env.GITHUB_RUN_ATTEMPT})`,
    '--notes-file', notesFile,
    '--draft', '--prerelease', '--latest=false',
    ...assets,
  ], { stdio: 'inherit' });
  execFileSync('gh', [
    'release', 'edit', tag, '--repo', repository, '--draft=false',
  ], { stdio: 'inherit' });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\n`);
}

const url = `https://github.com/${repository}/releases/tag/${tag}`;
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, artifactRun
    ? `Installers uploaded to draft \`${tag}\`. Review the assets and publish it from GitHub Releases.\n`
    : `[Download Readest Selfhost](${url})\n`);
}
console.log(url);

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./publish-selfhost-release.mjs', import.meta.url));
const validator = fileURLToPath(new URL('./validate-selfhost-build.mjs', import.meta.url));
const packages = {
  'windows-x64': ['Readest Setup.exe'],
  'macos-universal': ['Readest.dmg'],
  'android-apk': ['app-universal-debug.apk'],
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'readest-release-'));
  fs.mkdirSync(path.join(root, 'apps/readest-app'), { recursive: true });
  fs.writeFileSync(path.join(root, 'apps/readest-app/package.json'), '{"version":"0.12.16"}');
  for (const [platform, files] of Object.entries(packages)) {
    const dir = path.join(root, 'selfhost-artifacts', `readest-selfhost-${platform}`, 'nested');
    fs.mkdirSync(dir, { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(dir, file), `${platform}/${file}`);
  }
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin/gh'), `#!${process.execPath}
const fs = require('node:fs');
fs.appendFileSync('gh-calls.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.env.FAIL_OPERATION === process.argv[3]) process.exit(1);
if (process.argv[2] === 'api') console.log(process.env[process.argv[3].includes('/jobs?') ? 'MOCK_JOBS' : 'MOCK_RUN']);
if (process.argv[3] === 'view') console.log(JSON.stringify({ isDraft: process.env.PUBLIC_RELEASE !== '1', targetCommitish: process.env.DRAFT_COMMIT || 'a'.repeat(40) }));
`);
  fs.chmodSync(path.join(root, 'bin/gh'), 0o755);
  return {
    root,
    run(extraEnv = {}, scriptFile = script, args = []) {
      return spawnSync(process.execPath, [scriptFile, ...args], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
          GITHUB_REPOSITORY: 'T0m-max/readest',
          SELFHOST_BUILD_SHA: 'a'.repeat(40),
          GITHUB_RUN_NUMBER: '3',
          GITHUB_RUN_ATTEMPT: '2',
          GITHUB_STEP_SUMMARY: path.join(root, 'summary.md'),
          GITHUB_OUTPUT: path.join(root, 'output.txt'),
          ...extraEnv,
        },
      });
    },
    calls() {
      const file = path.join(root, 'gh-calls.jsonl');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : [];
    },
    clean() { fs.rmSync(root, { recursive: true }); },
  };
}

test('publishes Windows and Android even when macOS has not started', () => {
  const f = fixture();
  try {
    fs.rmSync(path.join(f.root, 'selfhost-artifacts/readest-selfhost-macos-universal'), { recursive: true });
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const [create, publish] = f.calls();
    assert.deepEqual(create.slice(0, 3), ['release', 'create', 'selfhost-v0.12.16-3-2']);
    assert.equal(create[create.indexOf('--target') + 1], 'a'.repeat(40));
    assert.ok(create.includes('--draft'));
    assert.ok(create.includes('--prerelease'));
    assert.ok(create.includes('--latest=false'));
    const installers = [
      'readest-selfhost-windows-x64-Readest-Setup.exe',
      'readest-selfhost-android-apk-app-universal-debug.apk',
    ];
    assert.deepEqual(create.slice(create.indexOf('--latest=false') + 1),
      [...installers, 'SHA256SUMS'].map(name => `release-assets/${name}`));
    const sums = fs.readFileSync(path.join(f.root, 'release-assets/SHA256SUMS'), 'utf8').trim().split('\n');
    assert.deepEqual(sums.map(line => line.split('  ')[1]), installers);
    for (const line of sums) {
      const [hash, name] = line.split('  ');
      assert.equal(hash, createHash('sha256').update(fs.readFileSync(path.join(f.root, 'release-assets', name))).digest('hex'));
    }
    assert.deepEqual(publish, ['release', 'edit', 'selfhost-v0.12.16-3-2', '--repo', 'T0m-max/readest', '--draft=false']);
    assert.equal(fs.readFileSync(path.join(f.root, 'output.txt'), 'utf8'), 'tag=selfhost-v0.12.16-3-2\n');
    assert.match(fs.readFileSync(path.join(f.root, 'summary.md'), 'utf8'), /releases\/tag\/selfhost-v0.12.16-3-2/);
  } finally { f.clean(); }
});

test('an early Mac build is attached separately using the original tag even on a later attempt', () => {
  const f = fixture();
  try {
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!f.calls()[0].some(arg => arg.endsWith('.dmg')));
    const tag = fs.readFileSync(path.join(f.root, 'output.txt'), 'utf8').trim().slice(4);
    const sums = fs.readFileSync(path.join(f.root, 'release-assets/SHA256SUMS'), 'utf8');
    assert.doesNotMatch(sums, /\.dmg/);
    const mac = fixture();
    try {
      for (const platform of ['windows-x64', 'android-apk']) {
        fs.rmSync(path.join(mac.root, 'selfhost-artifacts', 'readest-selfhost-' + platform), { recursive: true });
      }
      const upload = mac.run({ SELFHOST_RELEASE_TAG: tag, PUBLIC_RELEASE: '1', GITHUB_RUN_ATTEMPT: '3' }, script, ['--macos']);
      assert.equal(upload.status, 0, upload.stderr);
      const dmg = 'readest-selfhost-macos-universal-Readest.dmg';
      assert.deepEqual(mac.calls().map(call => call[1]), ['view', 'upload']);
      assert.deepEqual(mac.calls()[1], [
        'release', 'upload', tag, '--repo', 'T0m-max/readest', '--clobber',
        'release-assets/' + dmg, 'release-assets/SHA256SUMS-macos',
      ]);
      const digest = createHash('sha256').update('macos-universal/Readest.dmg').digest('hex');
      assert.equal(fs.readFileSync(path.join(mac.root, 'release-assets/SHA256SUMS-macos'), 'utf8'), digest + '  ' + dmg + '\n');
    } finally { mac.clean(); }
  } finally { f.clean(); }
});

test('macOS cannot create a release or upload to a draft, another run or another commit', () => {
  const env = { PUBLIC_RELEASE: '1', SELFHOST_RELEASE_TAG: 'selfhost-v0.12.16-3-1' };
  for (const change of [
    { SELFHOST_RELEASE_TAG: '' }, { SELFHOST_RELEASE_TAG: 'selfhost-v0.12.16-30-1' },
    { DRAFT_COMMIT: 'b'.repeat(40) }, { PUBLIC_RELEASE: '0' },
  ]) {
    const f = fixture();
    try {
      assert.notEqual(f.run({ ...env, ...change }, script, ['--macos']).status, 0);
      assert.ok(f.calls().every(call => call[1] === 'view'));
    } finally { f.clean(); }
  }
});

test('each stage rejects missing packages before uploading anything', () => {
  for (const platform of Object.keys(packages)) {
    const f = fixture();
    try {
      fs.rmSync(path.join(f.root, 'selfhost-artifacts', 'readest-selfhost-' + platform), { recursive: true });
      const result = platform === 'macos-universal'
        ? f.run({ SELFHOST_RELEASE_TAG: 'selfhost-v0.12.16-3-1', PUBLIC_RELEASE: '1' }, script, ['--macos'])
        : f.run();
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, new RegExp('readest-selfhost-' + platform));
      assert.ok(f.calls().every(call => call[1] === 'view'));
    } finally { f.clean(); }
  }
});

test('Windows and Android publication has no dependency on macOS, including when it is cancelled', () => {
  const workflow = fs.readFileSync('.github/workflows/build-selfhost.yml', 'utf8');
  assert.match(workflow, /  publish-release:\n    needs: \[verify, windows-x64, android\]/);
  assert.match(workflow, /  publish-macos:\n    needs: \[verify, publish-release, macos-universal\]/);
  assert.ok(workflow.includes('SELFHOST_RELEASE_TAG: ${{ needs.publish-release.outputs.tag }}'));
  assert.ok(workflow.includes('node scripts/publish-selfhost-release.mjs --macos'));
});

test('a failed macOS upload cannot create a release or change the original installers', () => {
  const f = fixture();
  try {
    const env = { SELFHOST_RELEASE_TAG: 'selfhost-v0.12.16-3-1', PUBLIC_RELEASE: '1', FAIL_OPERATION: 'upload' };
    assert.notEqual(f.run(env, script, ['--macos']).status, 0);
    assert.deepEqual(f.calls().map(call => call[1]), ['view', 'upload']);
    assert.ok(!f.calls()[1].some(arg => /\.(exe|apk|zip)$|\/SHA256SUMS$/.test(arg)));
  } finally { f.clean(); }
});

test('a failed initial upload or draft publication exposes no tag to the macOS job', () => {
  for (const operation of ['create', 'edit']) {
    const f = fixture();
    try {
      assert.notEqual(f.run({ FAIL_OPERATION: operation }).status, 0);
      assert.deepEqual(f.calls().map(call => call[1]), operation === 'create' ? ['create'] : ['create', 'edit']);
      assert.equal(fs.existsSync(path.join(f.root, 'output.txt')), false);
    } finally { f.clean(); }
  }
});

test('losslessly compresses an APK at the 2 GiB limit before publishing', () => {
  const f = fixture();
  try {
    const apk = path.join(f.root, 'selfhost-artifacts/readest-selfhost-android-apk/nested/app-universal-debug.apk');
    fs.truncateSync(apk, 2 ** 31);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const archive = 'release-assets/readest-selfhost-android-apk-app-universal-debug.apk.zip';
    assert.ok(f.calls()[0].includes(archive), 'oversized APK must be uploaded as a ZIP');
    assert.ok(!f.calls()[0].some(arg => arg.endsWith('.apk')));
    assert.ok(fs.statSync(path.join(f.root, archive)).size < 2 ** 31);
    execFileSync('unzip', ['-t', archive], { cwd: f.root });
    assert.match(execFileSync('unzip', ['-l', archive], { cwd: f.root, encoding: 'utf8' }), /2147483648\s+.*app-universal-debug\.apk/);
    const sums = fs.readFileSync(path.join(f.root, 'release-assets/SHA256SUMS'), 'utf8');
    assert.match(sums, /app-universal-debug\.apk\.zip/);
  } finally { f.clean(); }
});

test('recovery validates the build source and refuses failed or missing platform jobs', () => {
  const run = {
    path: '.github/workflows/build-selfhost.yml',
    head_branch: 'feat/self-hosted-server',
    head_sha: 'a'.repeat(40),
    event: 'workflow_dispatch',
    status: 'completed',
  };
  const jobs = ['verify', 'android', 'windows-x64', 'macos-universal']
    .map(name => ({ name, conclusion: 'success' }));
  for (const variant of ['valid', 'mac-cancelled', 'wrong-branch', 'wrong-workflow', 'failed-platform', 'missing-platform', 'wrong-platform']) {
    const f = fixture();
    try {
      const result = f.run({
        SELFHOST_ARTIFACT_RUN_ID: '39235930740',
        MOCK_RUN: JSON.stringify({ ...run,
          ...(variant === 'wrong-branch' ? { head_branch: 'main' } : {}),
          ...(variant === 'wrong-workflow' ? { path: '.github/workflows/release.yml' } : {}),
        }),
        MOCK_JOBS: JSON.stringify({ jobs: jobs
          .filter(job => variant !== 'missing-platform' || job.name !== 'android')
          .map(job => {
            if (variant === 'mac-cancelled' && job.name === 'macos-universal') return { ...job, conclusion: 'cancelled' };
            if (variant === 'failed-platform' && job.name === 'windows-x64') return { ...job, conclusion: 'failure' };
            if (variant === 'wrong-platform' && job.name === 'windows-x64') return { ...job, name: 'windows-arm64' };
            return job;
          }) }),
      }, validator);
      if (variant === 'valid' || variant === 'mac-cancelled') {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(fs.readFileSync(path.join(f.root, 'output.txt'), 'utf8'), `commit=${'a'.repeat(40)}\n`);
      } else {
        assert.notEqual(result.status, 0, variant);
        assert.equal(fs.existsSync(path.join(f.root, 'output.txt')), false);
      }
    } finally { f.clean(); }
  }
});

test('draft recovery includes macOS only when its artifact exists', () => {
  for (const withDMG of [true, false]) {
    const f = fixture();
    try {
      if (!withDMG) fs.rmSync(path.join(f.root, 'selfhost-artifacts/readest-selfhost-macos-universal'), { recursive: true });
      const result = f.run({ SELFHOST_ARTIFACT_RUN_ID: '39235930740', SELFHOST_DRAFT_TAG: 'selfhost-v0.12.16-3-1' });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(f.calls().map(call => call[1]), ['view', 'upload']);
      const upload = f.calls()[1];
      assert.equal(upload[2], 'selfhost-v0.12.16-3-1');
      assert.ok(upload.includes('--clobber'));
      assert.equal(upload.some(arg => arg.endsWith('.dmg')), withDMG);
      assert.equal(fs.readFileSync(path.join(f.root, 'release-assets/SHA256SUMS'), 'utf8').includes('.dmg'), withDMG);
      assert.match(fs.readFileSync(path.join(f.root, 'release-assets/RELEASE_NOTES.md'), 'utf8'), /actions\/runs\/39235930740/);
    } finally { f.clean(); }
  }
});

test('recovery refuses to overwrite a public release or a different source commit', () => {
  for (const extra of [{ PUBLIC_RELEASE: '1' }, { DRAFT_COMMIT: 'b'.repeat(40) }]) {
    const f = fixture();
    try {
      const result = f.run({ SELFHOST_ARTIFACT_RUN_ID: '39235930740', SELFHOST_DRAFT_TAG: 'selfhost-v0.12.16-3-1', ...extra });
      assert.notEqual(result.status, 0);
      assert.deepEqual(f.calls().map(call => call[1]), ['view']);
    } finally { f.clean(); }
  }
});

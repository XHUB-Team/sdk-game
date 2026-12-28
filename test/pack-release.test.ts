import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = new URL('../', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
const INPUTS = ['package.json', 'tsconfig.json', 'CHANGELOG.md', 'scripts', 'unity', 'ios/XHubSDK', 'android/xhub-sdk/sheet', 'src/web'];
const GENERATED = ['unity/Runtime/Plugins/iOS/XHubCore.swift', 'unity/Runtime/Plugins/iOS/XHubSDK.bundle/sheet.html', 'ios/XHubSDK/Sources/XHubSDK/Resources'];

describe('files of the release page', () => {
  let dir: string;
  let out: string;

  const unpack = (archive: string, args: string[]) => execFileSync(archive, args, { encoding: 'utf8' });
  const tgz = () => join(out, `online.xhub.sdk-${version}.tgz`);
  const zip = () => join(out, `xhub-sdk-ios-${version}.zip`);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pack-release-'));
    out = join(dir, 'out');
    const repo = join(dir, 'repo');
    for (const path of INPUTS) cpSync(join(ROOT, path), join(repo, path), { recursive: true });
    for (const path of GENERATED) rmSync(join(repo, path), { recursive: true, force: true });
    symlinkSync(join(ROOT, 'node_modules'), join(repo, 'node_modules'));
    mkdirSync(join(repo, 'android'), { recursive: true });
    writeFileSync(join(repo, 'android/gradlew'), '#!/bin/sh\nmkdir -p xhub-sdk/build/outputs/aar\necho aar >xhub-sdk/build/outputs/aar/xhub-sdk-release.aar\n');
    chmodSync(join(repo, 'android/gradlew'), 0o755);
    const packed = spawnSync('bash', ['scripts/pack-release.sh', version, out], { cwd: repo, encoding: 'utf8' });
    expect(packed.status, packed.stderr).toBe(0);
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('the Unity package carries the iOS core, the sheet and the build script', () => {
    const packed = unpack('tar', ['-tzf', tgz()]).split('\n');
    const ios = [
      'Runtime/Plugins/iOS.meta',
      'Runtime/Plugins/iOS/XHubCore.swift',
      'Runtime/Plugins/iOS/XHubCore.swift.meta',
      'Runtime/Plugins/iOS/XHubSDK.bundle.meta',
      'Runtime/Plugins/iOS/XHubSDK.bundle/Info.plist',
      'Runtime/Plugins/iOS/XHubSDK.bundle/sheet.html',
      'Runtime/Plugins/iOS/XHubUnity.swift',
      'Runtime/Plugins/iOS/XHubUnity.swift.meta',
      'Editor.meta',
      'Editor/XHub.Pay.Editor.asmdef',
      'Editor/XHub.Pay.Editor.asmdef.meta',
      'Editor/XHubPayBuild.cs',
      'Editor/XHubPayBuild.cs.meta',
    ].map((path) => `package/${path}`);
    expect(packed).toEqual(expect.arrayContaining(ios));
    expect(unpack('tar', ['-xzOf', tgz(), 'package/Runtime/Plugins/iOS/XHubCore.swift'])).toContain('public enum XHubPay');
    expect(unpack('tar', ['-xzOf', tgz(), 'package/Runtime/Plugins/iOS/XHubSDK.bundle/sheet.html'])).toContain('<script>');
  });

  it('the Swift package zip carries the sources and the built sheet', () => {
    const packed = unpack('unzip', ['-Z1', zip()]).split('\n');
    expect(packed).toEqual(
      expect.arrayContaining(['XHubSDK/Package.swift', 'XHubSDK/Sources/XHubSDK/XHubPay.swift', 'XHubSDK/Sources/XHubSDK/Resources/sheet.html']),
    );
    expect(unpack('unzip', ['-p', zip(), 'XHubSDK/Sources/XHubSDK/Resources/sheet.html'])).toContain('<script>');
  });
});

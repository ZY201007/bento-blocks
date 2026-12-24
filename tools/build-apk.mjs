// Build a signed, offline Android APK with the Android SDK toolchain (no Gradle/network needed).
// Usage: node tools/build-apk.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const android = path.join(root, 'android');
const work = path.join(root, 'android-build');
const outApk = path.join(root, 'bento-blocks.apk');
// Keep the signing key outside the project so it is never uploaded by a web deploy.
const keyDir = path.join(localAppData, 'BentoBlocks');
const keystore = path.join(keyDir, 'bento-release.keystore');
const storePass = 'bentoblocks';

const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(localAppData, 'Android', 'Sdk');
const btRoot = path.join(sdk, 'build-tools');
const btVersion = fs.readdirSync(btRoot).filter((v) => fs.existsSync(path.join(btRoot, v, 'lib', 'd8.jar'))).sort().at(-1);
if (!btVersion) throw new Error('No build-tools with d8.jar found under ' + btRoot);
const bt = path.join(btRoot, btVersion);
const platforms = path.join(sdk, 'platforms');
const platform = fs.readdirSync(platforms).filter((p) => /^android-\d+$/.test(p)).sort((a, b) => Number(a.slice(7)) - Number(b.slice(7))).filter((p) => Number(p.slice(7)) <= 34).at(-1);
if (!platform) throw new Error('No Android platform <= 34 found under ' + platforms);
const androidJar = path.join(platforms, platform, 'android.jar');
const javaHome = process.env.JAVA_HOME || '';
const java = path.join(javaHome, 'bin', 'java.exe');
const javac = path.join(javaHome, 'bin', 'javac.exe');
const keytool = path.join(javaHome, 'bin', 'keytool.exe');
const exe = (n) => path.join(bt, n.endsWith('.jar') ? n : `${n}.exe`);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    console.error(`FAILED: ${path.basename(cmd)} ${args.join(' ')}`);
    console.error(r.stdout || '', r.stderr || '');
    throw new Error(`exit ${r.status}`);
  }
  if (r.stdout?.trim()) console.log(r.stdout.trim().split('\n').slice(-4).join('\n'));
}

console.log(`SDK: ${sdk} (build-tools ${btVersion}, ${platform})`);

// 1. Build the self-contained HTML bundle that will live in assets/.
run(process.execPath, ['tools/build-mobile.mjs']);
fs.mkdirSync(path.join(android, 'assets'), { recursive: true });
fs.mkdirSync(path.join(android, 'res', 'mipmap'), { recursive: true });
fs.copyFileSync(path.join(root, 'bento-blocks-mobile.html'), path.join(android, 'assets', 'bento-blocks.html'));
fs.copyFileSync(path.join(root, 'src', 'assets', 'img', 'hero.jpg'), path.join(android, 'res', 'mipmap', 'ic_launcher.jpg'));

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

// 2. Compile resources and link the base APK with assets.
run(exe('aapt2'), ['compile', '--dir', path.join(android, 'res'), '-o', path.join(work, 'res.zip')]);
run(exe('aapt2'), [
  'link',
  '-o', path.join(work, 'base.apk'),
  '-I', androidJar,
  '--manifest', path.join(android, 'AndroidManifest.xml'),
  '--java', path.join(work, 'gen'),
  '-A', path.join(android, 'assets'),
  '--min-sdk-version', '24',
  '--target-sdk-version', '34',
  '--version-code', '1',
  '--version-name', '1.0',
  path.join(work, 'res.zip'),
]);

// 3. Compile Java and dex it.
const rFile = path.join(work, 'gen', 'com', 'workbuddy', 'bentoblocks', 'R.java');
const javaFile = path.join(android, 'src', 'com', 'workbuddy', 'bentoblocks', 'MainActivity.java');
run(javac, ['-source', '8', '-target', '8', '-encoding', 'UTF-8', '-cp', androidJar, '-d', path.join(work, 'classes'), rFile, javaFile]);
const classes = fs.readdirSync(path.join(work, 'classes', 'com', 'workbuddy', 'bentoblocks'))
  .map((f) => path.join(work, 'classes', 'com', 'workbuddy', 'bentoblocks', f));
fs.mkdirSync(path.join(work, 'dex'), { recursive: true });
run(java, ['-cp', path.join(bt, 'lib', 'd8.jar'), 'com.android.tools.r8.D8', '--min-api', '24', '--output', path.join(work, 'dex'), ...classes]);

// 4. Add classes.dex, align, sign.
run(path.join(javaHome, 'bin', 'jar.exe'), ['uf', path.join(work, 'base.apk'), '-C', path.join(work, 'dex'), 'classes.dex']);
run(exe('zipalign'), ['-p', '-f', '4', path.join(work, 'base.apk'), path.join(work, 'aligned.apk')]);

fs.mkdirSync(keyDir, { recursive: true });
if (!fs.existsSync(keystore)) {
  run(keytool, [
    '-genkeypair', '-v', '-keystore', keystore, '-alias', 'bento',
    '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-storepass', storePass, '-keypass', storePass,
    '-dname', 'CN=Bento Blocks, OU=WorkBuddy, O=WorkBuddy, C=CN',
    '-noprompt',
  ]);
}
run(java, [
  '-jar', path.join(bt, 'lib', 'apksigner.jar'), 'sign',
  '--ks', keystore, '--ks-key-alias', 'bento',
  '--ks-pass', `pass:${storePass}`, '--key-pass', `pass:${storePass}`,
  '--out', outApk, path.join(work, 'aligned.apk'),
]);
run(java, ['-jar', path.join(bt, 'lib', 'apksigner.jar'), 'verify', '--verbose', outApk]);
console.log(`APK ready: ${outApk} (${(fs.statSync(outApk).size / 1024 / 1024).toFixed(2)} MB)`);

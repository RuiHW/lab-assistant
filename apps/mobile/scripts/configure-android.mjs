import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(__dirname, '..');

const REQUIRED_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.VIBRATE',
  'android.permission.CAMERA'
];

export function patchAndroidManifestXml(xmlInput, { reversedClientId = '' } = {}) {
  let xml = String(xmlInput || '');

  // 1. Ensure permissions exist before <application
  const permsToAdd = REQUIRED_PERMISSIONS.filter((p) => !xml.includes(p)).map(
    (p) => `    <uses-permission android:name="${p}" />`
  );
  if (!xml.includes('android.hardware.camera')) {
    permsToAdd.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
  }
  if (permsToAdd.length > 0 && xml.includes('<application')) {
    xml = xml.replace('<application', `${permsToAdd.join('\n')}\n\n    <application`);
  }

  // 2. Replace or inject OAuth redirect <intent-filter> inside main <activity>
  const schemes = ['com.labassistant.app'];
  const cleanReversed = String(reversedClientId || '').trim();
  if (cleanReversed && !schemes.includes(cleanReversed)) {
    schemes.push(cleanReversed);
  }

  const intentBlock = [
    '            <!-- lab-assistant-oauth-schemes -->',
    '            <intent-filter>',
    '                <action android:name="android.intent.action.VIEW" />',
    '                <category android:name="android.intent.category.DEFAULT" />',
    '                <category android:name="android.intent.category.BROWSABLE" />',
    ...schemes.map((s) => `                <data android:scheme="${s}" />`),
    '            </intent-filter>',
    '            <!-- /lab-assistant-oauth-schemes -->'
  ].join('\n');

  const markerRegex = /\s*<!-- lab-assistant-oauth-schemes -->[\s\S]*?<!-- \/lab-assistant-oauth-schemes -->/;
  if (markerRegex.test(xml)) {
    xml = xml.replace(markerRegex, `\n${intentBlock}`);
  } else if (xml.includes('</activity>')) {
    xml = xml.replace('</activity>', `${intentBlock}\n        </activity>`);
  }

  return xml;
}

export function patchAppBuildGradle(gradleInput) {
  let gradle = String(gradleInput || '');
  if (gradle.includes('/* lab-assistant-release-signing */')) {
    return gradle;
  }

  const signingSnippet = `
    /* lab-assistant-release-signing */
    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
                keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: ""
                keyPassword System.getenv("ANDROID_KEY_PASSWORD") ?: ""
            }
        }
    }`;

  if (gradle.includes('buildTypes {')) {
    gradle = gradle.replace('buildTypes {', `${signingSnippet}\n    buildTypes {`);
  }
  if (gradle.includes('buildTypes {\n        release {') || /buildTypes\s*\{\s*release\s*\{/.test(gradle)) {
    gradle = gradle.replace(
      /(buildTypes\s*\{\s*release\s*\{)/,
      '$1\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) { signingConfig signingConfigs.release }'
    );
  }
  return gradle;
}

export async function configureAndroidProject(
  projectDir = mobileRoot,
  {
    reversedClientId = process.env.GOOGLE_ANDROID_REVERSED_CLIENT_ID || '',
    repoRoot = path.resolve(mobileRoot, '../..')
  } = {}
) {
  const androidDir = path.join(projectDir, 'android');
  const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
  const gradlePath = path.join(androidDir, 'app/build.gradle');
  const resDir = path.join(androidDir, 'app/src/main/res');

  const manifestRaw = await fs.readFile(manifestPath, 'utf8');
  const nextManifest = patchAndroidManifestXml(manifestRaw, { reversedClientId });
  await fs.writeFile(manifestPath, nextManifest, 'utf8');

  try {
    const gradleRaw = await fs.readFile(gradlePath, 'utf8');
    const nextGradle = patchAppBuildGradle(gradleRaw);
    await fs.writeFile(gradlePath, nextGradle, 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }

  // Copy generated 512px PNG icon into mipmap folders if they exist
  const iconSrc = path.join(repoRoot, 'assets/icon-512.png');
  const iconExists = await fs.stat(iconSrc).then(() => true).catch(() => false);
  if (iconExists) {
    const resEntries = await fs.readdir(resDir, { withFileTypes: true }).catch(() => []);
    for (const ent of resEntries) {
      if (ent.isDirectory() && ent.name.startsWith('mipmap-')) {
        const mipDir = path.join(resDir, ent.name);
        for (const fname of ['ic_launcher.png', 'ic_launcher_round.png']) {
          const dst = path.join(mipDir, fname);
          const dstExists = await fs.stat(dst).then(() => true).catch(() => false);
          if (dstExists) {
            await fs.copyFile(iconSrc, dst);
          }
        }
      }
    }
  }

  return {
    manifestPath,
    gradlePath,
    reversedClientId: reversedClientId || null
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  configureAndroidProject()
    .then((res) => {
      console.log(`Configured Capacitor Android project: ${res.manifestPath}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

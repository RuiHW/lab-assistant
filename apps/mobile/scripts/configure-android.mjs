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
  'android.permission.CAMERA',
  'android.permission.RECEIVE_BOOT_COMPLETED'
];

export function computeAndroidVersionCode(versionStr = '0.9.0') {
  const m = String(versionStr || '').trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return 1;
  const major = Number.parseInt(m[1] || '0', 10) || 0;
  const minor = Number.parseInt(m[2] || '0', 10) || 0;
  const patch = Number.parseInt(m[3] || '0', 10) || 0;
  return Math.max(1, major * 10000 + minor * 100 + patch);
}

export function patchAndroidManifestXml(xmlInput, { reversedClientId = '' } = {}) {
  let xml = String(xmlInput || '');

  // 1. Ensure required permissions exist before <application
  const permsToAdd = REQUIRED_PERMISSIONS.filter((p) => !xml.includes(p)).map(
    (p) => `    <uses-permission android:name="${p}" />`
  );
  if (!xml.includes('android.hardware.camera')) {
    permsToAdd.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
  }
  if (permsToAdd.length > 0 && xml.includes('<application')) {
    xml = xml.replace('<application', `${permsToAdd.join('\n')}\n\n    <application`);
  }

  // 2. Inject <queries> for Chrome/Edge/Firefox/CustomTabs package visibility (Android 11+)
  const queriesBlock = [
    '    <!-- lab-assistant-queries -->',
    '    <queries>',
    '        <package android:name="com.android.chrome" />',
    '        <package android:name="com.microsoft.emmx" />',
    '        <package android:name="org.mozilla.firefox" />',
    '        <intent>',
    '            <action android:name="android.intent.action.VIEW" />',
    '            <category android:name="android.intent.category.BROWSABLE" />',
    '            <data android:scheme="https" />',
    '        </intent>',
    '        <intent>',
    '            <action android:name="android.support.customtabs.action.CustomTabsService" />',
    '        </intent>',
    '    </queries>',
    '    <!-- /lab-assistant-queries -->'
  ].join('\n');

  const queriesMarker = /\s*<!-- lab-assistant-queries -->[\s\S]*?<!-- \/lab-assistant-queries -->/;
  if (queriesMarker.test(xml)) {
    xml = xml.replace(queriesMarker, `\n${queriesBlock}`);
  } else if (xml.includes('<application')) {
    xml = xml.replace('<application', `${queriesBlock}\n\n    <application`);
  }

  // 3. Ensure MainActivity uses android:launchMode="singleTask" & exported="true"
  xml = xml.replace(/<activity\b([^>]*)>/, (full, attrs) => {
    let nextAttrs = attrs;
    if (/android:launchMode\s*=/.test(nextAttrs)) {
      nextAttrs = nextAttrs.replace(/android:launchMode\s*=\s*"[^"]*"/, 'android:launchMode="singleTask"');
    } else {
      nextAttrs = `${nextAttrs} android:launchMode="singleTask"`;
    }
    if (!/android:exported\s*=/.test(nextAttrs)) {
      nextAttrs = `${nextAttrs} android:exported="true"`;
    }
    return `<activity${nextAttrs}>`;
  });

  // 4. Separate <intent-filter> per OAuth scheme inside MainActivity
  const schemes = ['com.labassistant.app'];
  const cleanReversed = String(reversedClientId || '').trim();
  if (cleanReversed && !schemes.includes(cleanReversed)) {
    schemes.push(cleanReversed);
  }

  const intentBlocks = schemes
    .map((s) =>
      [
        '            <intent-filter>',
        '                <action android:name="android.intent.action.VIEW" />',
        '                <category android:name="android.intent.category.DEFAULT" />',
        '                <category android:name="android.intent.category.BROWSABLE" />',
        `                <data android:scheme="${s}" />`,
        '            </intent-filter>'
      ].join('\n')
    )
    .join('\n');

  const oauthBlock = [
    '            <!-- lab-assistant-oauth-schemes -->',
    intentBlocks,
    '            <!-- /lab-assistant-oauth-schemes -->'
  ].join('\n');

  const markerRegex = /\s*<!-- lab-assistant-oauth-schemes -->[\s\S]*?<!-- \/lab-assistant-oauth-schemes -->/;
  if (markerRegex.test(xml)) {
    xml = xml.replace(markerRegex, `\n${oauthBlock}`);
  } else if (xml.includes('</activity>')) {
    xml = xml.replace('</activity>', `\n${oauthBlock}\n        </activity>`);
  }

  // 5. Inject compiled schemes meta-data + 2x4 TodayWidgetProvider receiver before </application>
  const appExtrasBlock = [
    '        <!-- lab-assistant-app-extras -->',
    '        <meta-data',
    '            android:name="lab_assistant.oauth_schemes"',
    `            android:value="${schemes.join(',')}" />`,
    '',
    '        <receiver',
    '            android:name=".TodayWidgetProvider"',
    '            android:exported="true"',
    '            android:label="@string/widget_today_label">',
    '            <intent-filter>',
    '                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />',
    '                <action android:name="com.labassistant.app.WIDGET_REFRESH" />',
    '                <action android:name="android.intent.action.DATE_CHANGED" />',
    '                <action android:name="android.intent.action.TIME_SET" />',
    '                <action android:name="android.intent.action.TIMEZONE_CHANGED" />',
    '                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />',
    '                <action android:name="android.intent.action.BOOT_COMPLETED" />',
    '            </intent-filter>',
    '            <meta-data',
    '                android:name="android.appwidget.provider"',
    '                android:resource="@xml/today_widget_info" />',
    '        </receiver>',
    '        <!-- /lab-assistant-app-extras -->'
  ].join('\n');

  const extrasMarker = /\s*<!-- lab-assistant-app-extras -->[\s\S]*?<!-- \/lab-assistant-app-extras -->/;
  if (extrasMarker.test(xml)) {
    xml = xml.replace(extrasMarker, `\n${appExtrasBlock}`);
  } else if (xml.includes('</application>')) {
    xml = xml.replace('</application>', `\n${appExtrasBlock}\n    </application>`);
  }

  return xml;
}

export function patchAppBuildGradle(gradleInput, { versionName = '', versionCode = null } = {}) {
  let gradle = String(gradleInput || '');

  if (Number.isInteger(versionCode) && versionCode > 0 && /\bversionCode\s+\d+/.test(gradle)) {
    gradle = gradle.replace(/\bversionCode\s+\d+/, `versionCode ${versionCode}`);
  }
  const cleanVer = String(versionName || '').trim();
  if (cleanVer && /\bversionName\s+"[^"]*"/.test(gradle)) {
    gradle = gradle.replace(/\bversionName\s+"[^"]*"/, `versionName "${cleanVer}"`);
  }

  if (!gradle.includes('/* lab-assistant-release-signing */')) {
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
    if (/buildTypes\s*\{\s*release\s*\{/.test(gradle)) {
      gradle = gradle.replace(
        /(buildTypes\s*\{\s*release\s*\{)/,
        '$1\n            if (System.getenv("ANDROID_KEYSTORE_PATH")) { signingConfig signingConfigs.release }'
      );
    }
  }

  return gradle;
}

async function copyDirRecursive(srcDir, dstDir) {
  const entries = await fs.readdir(srcDir, { withFileTypes: true }).catch(() => []);
  if (entries.length === 0) return 0;
  await fs.mkdir(dstDir, { recursive: true });
  let count = 0;
  for (const ent of entries) {
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      count += await copyDirRecursive(srcPath, dstPath);
    } else if (ent.isFile()) {
      await fs.copyFile(srcPath, dstPath);
      count += 1;
    }
  }
  return count;
}

export async function configureAndroidProject(
  projectDir = mobileRoot,
  {
    reversedClientId = process.env.GOOGLE_ANDROID_REVERSED_CLIENT_ID || '',
    repoRoot = path.resolve(mobileRoot, '../..'),
    versionName = process.env.ANDROID_VERSION_NAME || '',
    versionCode = process.env.ANDROID_VERSION_CODE ? Number.parseInt(process.env.ANDROID_VERSION_CODE, 10) : null
  } = {}
) {
  const androidDir = path.join(projectDir, 'android');
  const mainDir = path.join(androidDir, 'app/src/main');
  const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
  const gradlePath = path.join(androidDir, 'app/build.gradle');
  const resDir = path.join(mainDir, 'res');

  let resolvedVersionName = String(versionName || '').trim();
  if (!resolvedVersionName) {
    try {
      const mobilePkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf8'));
      resolvedVersionName = String(mobilePkg.version || '').trim();
    } catch {
      // Fallback to repo mobile package.json
      try {
        const repoPkg = JSON.parse(await fs.readFile(path.join(repoRoot, 'apps/mobile/package.json'), 'utf8'));
        resolvedVersionName = String(repoPkg.version || '').trim();
      } catch {
        resolvedVersionName = '0.9.0';
      }
    }
  }
  const resolvedVersionCode =
    Number.isInteger(versionCode) && versionCode > 0 ? versionCode : computeAndroidVersionCode(resolvedVersionName);

  // Copy native Java plugin, widget provider, and widget XML resources
  const localNativeDir = path.join(projectDir, 'native-android');
  const repoNativeDir = path.join(repoRoot, 'apps/mobile/native-android');
  const localExists = await fs.stat(localNativeDir).then((s) => s.isDirectory()).catch(() => false);
  const nativeSrcDir = localExists ? localNativeDir : repoNativeDir;
  const copiedNativeFiles = await copyDirRecursive(nativeSrcDir, mainDir);

  const manifestRaw = await fs.readFile(manifestPath, 'utf8');
  const nextManifest = patchAndroidManifestXml(manifestRaw, { reversedClientId });
  await fs.writeFile(manifestPath, nextManifest, 'utf8');

  try {
    const gradleRaw = await fs.readFile(gradlePath, 'utf8');
    const nextGradle = patchAppBuildGradle(gradleRaw, {
      versionName: resolvedVersionName,
      versionCode: resolvedVersionCode
    });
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
    versionName: resolvedVersionName,
    versionCode: resolvedVersionCode,
    copiedNativeFiles,
    reversedClientId: reversedClientId || null
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  configureAndroidProject()
    .then((res) => {
      console.log(
        `Configured Capacitor Android v${res.versionName} (code ${res.versionCode}, nativeFiles=${res.copiedNativeFiles}, reversedClient=${res.reversedClientId ? 'set' : 'none'}): ${res.manifestPath}`
      );
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}


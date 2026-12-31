import {execFileSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export const site = 'https://zhn-doi-soat-hub-gl.vercel.app/';
let playwright = null;
try { playwright = createRequire(import.meta.url)('playwright'); } catch {}
export const available = Boolean(playwright);

// Opens Chromium the way it is on a computer that allows no extension.
export const openPlain = (args, options = {}) => playwright.chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'zhn-profile-')), {
  channel: 'chromium', headless: true, ignoreHTTPSErrors: true, acceptDownloads: true, ...options, args
});

// Opens Chromium with the packaged extension, exactly as a user would install it.
export async function openBrowser(args, options = {}) {
  const extension = mkdtempSync(join(tmpdir(), 'zhn-extension-'));
  execFileSync('unzip', ['-q', fileURLToPath(new URL('../dist/ZHN_Hub_Connect.zip', import.meta.url)), '-d', extension]);
  return playwright.chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'zhn-profile-')), {
    channel: 'chromium', headless: true, ignoreHTTPSErrors: true, acceptDownloads: true, ...options,
    args: [...args, '--disable-extensions-except=' + extension, '--load-extension=' + extension]
  });
}

// The invoice tool waits five seconds between searches on the real portal; the stand-in needs no wait.
export const hurry = portal => portal.waitForFunction(() => window.__qttHD && (window.__qttHD.state.traNghi = 20), null, {timeout: 20000});

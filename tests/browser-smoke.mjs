import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = (process.env.CE2_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const context = await browser.newContext();
const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];
page.on('pageerror', error => pageErrors.push({ message: error.message, stack: error.stack }));
page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
page.on('requestfailed', request => failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));

try {
  const response = await page.goto(base + '/', { waitUntil: 'networkidle' });
  assert.ok(response?.ok(), 'The app homepage should return a successful response.');
  assert.equal(await page.title(), 'Creative Engine 2', 'The browser should load the Creative Engine app.');
  try {
    await page.locator('#root > *').first().waitFor({ timeout: 15000 });
  } catch {
    const diagnostics = await page.evaluate(() => ({ root: document.querySelector('#root')?.innerHTML || '', body: document.body.innerText.slice(0, 1200) }));
    throw new Error('React did not render. Diagnostics: ' + JSON.stringify({ diagnostics, pageErrors, consoleErrors, failedRequests }));
  }
  assert.ok(await page.locator('#root').evaluate(element => element.childElementCount > 0), 'React should render the editor into the app root.');

  const health = await context.request.get(base + '/api/health');
  assert.equal(health.status(), 200, 'The independent API should be reachable from the browser test.');
  const healthData = await health.json();
  assert.equal(healthData.database, 'connected', 'The browser should reach the connected database.');

  const manifestResponse = await context.request.get(base + '/manifest.webmanifest');
  assert.equal(manifestResponse.status(), 200, 'The PWA manifest should be served.');
  const manifest = await manifestResponse.json();
  assert.equal(manifest.name, 'Creative Engine 2');
  assert.equal(manifest.display, 'standalone');

  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    if (!registration.active) throw new Error('The service worker did not activate.');
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('The app page was not claimed by its service worker.')), 10000);
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          clearTimeout(timeout);
          resolve();
        }, { once: true });
      });
    }
  });
  const workerUrl = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL || '');
  assert.match(workerUrl, /service-worker\.js$/, 'The app should be controlled by its offline service worker.');

  const cachedAssets = await page.evaluate(async () => {
    const cache = await caches.open('creative-engine-shell-v1');
    return (await cache.keys()).map(request => new URL(request.url).pathname);
  });
  assert.ok(cachedAssets.some(path => path.includes('.js')), 'The offline cache should contain the app JavaScript bundle: ' + JSON.stringify(cachedAssets));
  assert.ok(cachedAssets.some(path => path.includes('.css')), 'The offline cache should contain the app stylesheet: ' + JSON.stringify(cachedAssets));

  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  try {
    await page.locator('#root > *').first().waitFor({ timeout: 15000 });
  } catch {
    const diagnostics = await page.evaluate(async () => ({
      root: document.querySelector('#root')?.innerHTML || '',
      body: document.body.innerText.slice(0, 1200),
      caches: await caches.keys(),
    }));
    throw new Error('Offline app shell did not render. Diagnostics: ' + JSON.stringify({ diagnostics, pageErrors, consoleErrors, failedRequests, cachedAssets }));
  }
  assert.equal(await page.title(), 'Creative Engine 2', 'The cached app shell should reopen without internet access.');
  assert.ok(await page.locator('#root').evaluate(element => element.childElementCount > 0), 'The offline app shell should render.');

  await context.setOffline(false);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('heading', { name: 'Your projects' }).waitFor();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Sign in to Creative Engine' }).waitFor();
  await dialog.getByRole('button', { name: 'New here? Create an account' }).click();

  const email = 'browser-' + Date.now() + '@example.test';
  const password = 'CreativeEngineE2E2026!';
  await page.getByLabel('Your name').fill('Browser QA');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByText('Browser QA', { exact: true }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const loginDialog = page.getByRole('dialog');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await loginDialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Browser QA', { exact: true }).waitFor({ timeout: 15000 });

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continue with Google' }).click();
  await page.getByRole('alert').filter({ hasText: 'Google sign-in has not been configured by the server administrator yet.' }).waitFor({ timeout: 15000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: /New video/ }).click();

  const generatedImage = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable for the export fixture.');
    context.fillStyle = '#164e63';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.font = 'bold 24px sans-serif';
    context.fillText('CE2 export test', 24, 92);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: 'ce2-export-smoke.png',
    mimeType: 'image/png',
    buffer: Buffer.from(generatedImage, 'base64'),
  });
  try {
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll('img.photo-export-source')).some(image => image.complete && image.naturalWidth > 0),
      undefined,
      { timeout: 15000 }
    );
  } catch {
    const diagnostics = await page.evaluate(() => ({
      body: document.body.innerText.slice(0, 1800),
      photos: Array.from(document.querySelectorAll('img.photo-export-source')).map(image => ({
        src: image.getAttribute('src'),
        complete: image.complete,
        naturalWidth: image.naturalWidth,
        naturalHeight: image.naturalHeight,
      })),
      fileInputs: Array.from(document.querySelectorAll('input[type="file"]')).map(input => ({
        accept: input.getAttribute('accept'),
        files: Array.from(input.files || []).map(file => ({name:file.name,size:file.size,type:file.type})),
      })),
    }));
    throw new Error('Imported test image did not become available to the export renderer. Diagnostics: ' + JSON.stringify({ diagnostics, pageErrors, consoleErrors, failedRequests }));
  }
  await page.locator('button.export-btn').first().click();
  const exportDialog = page.getByRole('dialog', { name: 'Export settings' });
  await exportDialog.waitFor();
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await exportDialog.getByRole('button', { name: 'Export Video', exact: true }).click();
  const exportedVideo = await downloadPromise;
  assert.match(exportedVideo.suggestedFilename(), /\.(webm|mp4)$/i, 'Exporting an image timeline should produce a downloadable video file.');


  assert.deepEqual(pageErrors, [], 'The app should not throw uncaught browser errors during online, offline, or account flows.');
  process.stdout.write('Browser smoke tests passed: app render, API/database, PWA offline shell, account registration/login, and Google OAuth fallback.\n');
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
}

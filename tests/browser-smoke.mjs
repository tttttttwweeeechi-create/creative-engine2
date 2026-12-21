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
  await page.waitForFunction(() => {
    const preview = document.querySelector('.preview-area .video-frame img.photo-overlay-preview');
    return Boolean(preview && preview.complete && preview.naturalWidth > 0);
  }, undefined, { timeout: 10000 });

  await page.locator('button.export-btn').first().click();
  const exportDialog = page.getByRole('dialog', { name: 'Export settings' });
  await exportDialog.waitFor();
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await exportDialog.getByRole('button', { name: 'Export Video', exact: true }).click();
  const exportedVideo = await downloadPromise;
  assert.match(exportedVideo.suggestedFilename(), /\.(webm|mp4)$/i, 'Exporting an image timeline should produce a downloadable video file.');

  const generatedVideo = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const context = canvas.getContext('2d');
    if (!context || !canvas.captureStream || !window.MediaRecorder) throw new Error('Browser video fixture APIs are unavailable.');
    const stream = canvas.captureStream(20);
    const mimeType = ['video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('No supported WebM recorder format is available.');
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start(100);
    const started = performance.now();
    while (performance.now() - started < 1600) {
      const phase = (performance.now() - started) / 1600;
      context.fillStyle = phase < 0.5 ? '#164e63' : '#7c3aed';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#ffffff';
      context.font = 'bold 24px sans-serif';
      context.fillText('CE2 video test', 24, 92);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    recorder.stop();
    await stopped;
    stream.getTracks().forEach(track => track.stop());
    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return { base64: btoa(binary), size: blob.size, type: blob.type };
  });
  assert.ok(generatedVideo.size > 1000, 'The synthetic video fixture should contain encoded frames.');
  await page.locator('input[type="file"][accept="video/*"]').setInputFiles({
    name: 'ce2-video-smoke.webm',
    mimeType: generatedVideo.type || 'video/webm',
    buffer: Buffer.from(generatedVideo.base64, 'base64'),
  });
  try {
    await page.waitForFunction(() => {
      const video = document.querySelector('.video-frame video');
      return Boolean(video && video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0);
    }, undefined, { timeout: 20000 });
  } catch {
    const diagnostics = await page.evaluate(() => ({
      body: document.body.innerText.slice(-1400),
      videos: Array.from(document.querySelectorAll('.video-frame video, video.timeline-composite-video')).map(video => ({
        src: video.getAttribute('src'),
        currentSrc: video.currentSrc,
        duration: video.duration,
        readyState: video.readyState,
        error: video.error?.message || null,
      })),
    }));
    throw new Error('Imported video did not become playable. Diagnostics: ' + JSON.stringify({ diagnostics, pageErrors, consoleErrors, failedRequests }));
  }
  await page.locator('button.export-btn').first().click();
  const videoExportDialog = page.getByRole('dialog', { name: 'Export settings' });
  await videoExportDialog.waitFor();
  const videoDownloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await videoExportDialog.getByRole('button', { name: 'Export Video', exact: true }).click();
  const videoExport = await videoDownloadPromise;
  assert.match(videoExport.suggestedFilename(), /\.(webm|mp4)$/i, 'A video timeline should produce a downloadable video file.');
  const videoExportStream = await videoExport.createReadStream();
  let exportedBytes = 0;
  for await (const chunk of videoExportStream) exportedBytes += chunk.length;
  assert.ok(exportedBytes > 1000, 'The exported video should contain encoded media, not an empty file.');

  await page.locator('button.export-btn').first().click();
  const cancelDialog = page.getByRole('dialog', { name: 'Export settings' });
  await cancelDialog.waitFor();
  const unexpectedDownload = page.waitForEvent('download', { timeout: 3000 }).then(() => true).catch(() => false);
  await cancelDialog.getByRole('button', { name: 'Export Video', exact: true }).click();
  const cancelButton = page.locator('.export-status-actions button').filter({ hasText: 'Cancel' });
  await cancelButton.waitFor({ timeout: 10000 });
  await cancelButton.click();
  await page.getByText('Export cancelled · no video file was downloaded', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await unexpectedDownload, false, 'Cancelling an export must not download a partial video file.');




  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const mobilePage = await mobileContext.newPage();
  const mobilePageErrors = [];
  mobilePage.on('pageerror', error => mobilePageErrors.push(error.message));
  const mobileResponse = await mobilePage.goto(base + '/', { waitUntil: 'networkidle' });
  assert.ok(mobileResponse?.ok(), 'The mobile layout should load successfully.');
  await mobilePage.locator('#root > *').first().waitFor({ timeout: 15000 });
  const mobileLayout = await mobilePage.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    editorRendered: Boolean(document.querySelector('#root > *')),
  }));
  assert.ok(mobileLayout.editorRendered, 'The editor should render in mobile emulation.');
  assert.ok(mobileLayout.documentWidth <= mobileLayout.viewportWidth + 2, 'The mobile page should not create horizontal document overflow.');
  assert.deepEqual(mobilePageErrors, [], 'The mobile layout should not throw uncaught browser errors.');
  await mobileContext.close();

  assert.deepEqual(pageErrors, [], 'The app should not throw uncaught browser errors during online, offline, or account flows.');
  process.stdout.write('Browser smoke tests passed: app render, API/database, PWA offline shell, account registration/login, Google OAuth fallback, image-only preview/export, imported-video playback/export, cancellation without partial downloads, and mobile viewport rendering.\n');
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
}

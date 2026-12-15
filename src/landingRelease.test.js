import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchLatestReleaseInfo,
  formatBytes,
  pickWindowsReleaseAssets,
  RELEASES_LATEST_URL,
} from './landingRelease.js';

test('pickWindowsReleaseAssets extracts setup, portable and zip download links cleanly', () => {
  const info = pickWindowsReleaseAssets({
    tag_name: 'v2.2.7',
    published_at: '2026-11-27T06:54:00Z',
    html_url: 'https://github.com/RootinTu/OrbitMusic/releases/tag/v2.2.7',
    assets: [
      { name: 'latest.yml', size: 350, browser_download_url: 'https://example.com/latest.yml' },
      { name: 'ORBIT-Music-Setup-2.2.7.exe', size: 92 * 1024 * 1024, browser_download_url: 'https://example.com/setup.exe' },
      { name: 'ORBIT-Music-2.2.7-x64-portable.exe', size: 91 * 1024 * 1024, browser_download_url: 'https://example.com/portable.exe' },
      { name: 'ORBIT-Music-2.2.7-x64.zip', size: 120 * 1024 * 1024, browser_download_url: 'https://example.com/app.zip' },
    ],
  });

  assert.equal(info.version, '2.2.7');
  assert.equal(info.publishedDate, '2026-11-27');
  assert.equal(info.setup.url, 'https://example.com/setup.exe');
  assert.equal(info.setup.sizeText, '92.0 MB');
  assert.equal(info.portable.url, 'https://example.com/portable.exe');
  assert.equal(info.zip.url, 'https://example.com/app.zip');
  assert.equal(formatBytes(512000), '500 KB');
});

test('fetchLatestReleaseInfo falls back gracefully on network or API errors', async () => {
  const fallback = await fetchLatestReleaseInfo({
    fetchImpl: async () => ({ ok: false, status: 403 }),
    fallbackVersion: '2.2.7',
  });
  assert.equal(fallback.version, '2.2.7');
  assert.equal(fallback.releaseUrl, RELEASES_LATEST_URL);
  assert.equal(fallback.setup, null);
});

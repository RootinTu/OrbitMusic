// GitHub Releases 最新版本信息与 Windows 下载链接解析
// 供网页下载引导页使用；支持从 GitHub API 动态读取，失败时优雅回退到最新 Release 页面。

export const REPO_SLUG = 'RootinTu/OrbitMusic';
export const REPO_URL = `https://github.com/${REPO_SLUG}`;
export const RELEASES_LATEST_URL = `${REPO_URL}/releases/latest`;
export const RELEASES_API_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;

export function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  const mb = value / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

export function pickWindowsReleaseAssets(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const findAsset = matcher => assets.find(asset => matcher(String(asset?.name || '')));
  const setup = findAsset(name => /setup.*\.exe$/i.test(name));
  const portable = findAsset(name => /portable.*\.exe$/i.test(name));
  const zip = findAsset(name => /\.zip$/i.test(name));

  const formatAsset = (asset, fallbackLabel) => (asset?.browser_download_url ? {
    name: asset.name,
    url: asset.browser_download_url,
    sizeText: formatBytes(asset.size),
    label: fallbackLabel,
  } : null);

  const rawTag = String(release?.tag_name || '').trim();
  const version = rawTag.replace(/^v/i, '');
  const publishedDate = typeof release?.published_at === 'string' && release.published_at.length >= 10
    ? release.published_at.slice(0, 10)
    : '';

  return {
    version,
    tag: rawTag,
    publishedDate,
    releaseUrl: release?.html_url || RELEASES_LATEST_URL,
    setup: formatAsset(setup, 'Windows 安装版 (.exe)'),
    portable: formatAsset(portable, '便携免安装版 (.exe)'),
    zip: formatAsset(zip, '绿色解压版 (.zip)'),
  };
}

export async function fetchLatestReleaseInfo({ fetchImpl = globalThis.fetch, fallbackVersion = '' } = {}) {
  const fallback = {
    version: fallbackVersion,
    tag: fallbackVersion ? `v${fallbackVersion}` : '',
    publishedDate: '',
    releaseUrl: RELEASES_LATEST_URL,
    setup: null,
    portable: null,
    zip: null,
  };
  if (typeof fetchImpl !== 'function') return fallback;
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
    try {
      const response = await fetchImpl(RELEASES_API_URL, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller?.signal,
      });
      if (!response.ok) return fallback;
      const payload = await response.json();
      const parsed = pickWindowsReleaseAssets(payload);
      return parsed.version ? parsed : fallback;
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return fallback;
  }
}

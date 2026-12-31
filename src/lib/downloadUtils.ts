export interface DownloadResult {
  filename: string;
  sizeBytes: number;
}

export function sanitizeDownloadFilename(rawName: string, fallback = 'heritage-ledger-report'): string {
  const cleaned = (rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 96);
  return cleaned || fallback;
}

/**
 * Triggers a browser file download using a deferred revokeObjectURL window (15s)
 * so Android Chrome, Samsung Internet, and mobile WebViews finish streaming the Blob
 * before the object URL is released. Never calls window.open or window.alert.
 */
export function triggerAndroidSafeDownload(blob: Blob, filename: string): DownloadResult {
  const safeName = filename.trim() || 'heritage-ledger-download';
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return { filename: safeName, sizeBytes: blob.size };
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.position = 'fixed';
  anchor.style.left = '-9999px';
  anchor.style.top = '0';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Safe no-op if already revoked
    }
  }, 15000);

  return { filename: safeName, sizeBytes: blob.size };
}

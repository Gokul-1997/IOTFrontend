export interface WindowsInstaller {
  version: string;
  file: string;
  bytes: number;
  sha256: string;
  channel: 'release' | 'test';
}

export function validInstaller(value: unknown, local: boolean): value is WindowsInstaller {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<WindowsInstaller>;
  return (item.channel === 'release' || (local && item.channel === 'test'))
    && typeof item.version === 'string' && /^\d+\.\d+\.\d+$/.test(item.version)
    && item.file === 'MEXA-Dashboard-' + item.version + '-x64-Setup.exe'
    && typeof item.bytes === 'number' && Number.isSafeInteger(item.bytes) && item.bytes > 0
    && typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/.test(item.sha256);
}

// The Windows shell connects to STM's hosted dashboard. Never recommend it
// on a different tenant's on-premise deployment. Only check on explicit demand.
export async function windowsDownload(signal: AbortSignal): Promise<WindowsInstaller | null> {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (!/Windows NT/i.test(navigator.userAgent) || (!local && location.origin !== 'https://stmmexa.stmcnc.com')) return null;
  const options: RequestInit = {
    signal, credentials: 'omit', mode: 'same-origin', redirect: 'error', cache: 'no-store',
  };
  try {
    const response = await fetch('/downloads/windows.json', options);
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return null;
    const item: unknown = await response.json();
    if (!validInstaller(item, local)) return null;
    // Deployment may have published the Angular fallback or stale metadata.
    // Check existence without fetching the installer or touching the API.
    const file = await fetch('/downloads/' + item.file, { ...options, method: 'HEAD' });
    if (file.status !== 200 || /text\/|json/i.test(file.headers.get('content-type') || '')
      || Number(file.headers.get('content-length')) !== item.bytes) return null;
    return item;
  } catch {
    return null;
  }
}

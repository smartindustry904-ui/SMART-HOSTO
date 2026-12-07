export const BACKEND_URL =
  typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? ''
    : 'https://smart-hosto-agent-1081487033814.europe-west1.run.app';

export function getApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${BACKEND_URL}${cleanPath}`;
}

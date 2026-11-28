/**
 * A "come back here after signing in" address is only accepted when it is a path on this site:
 * it starts with one slash, and has nothing that a browser could read as another host.
 */
export function nextPath(value: string | null | undefined): string | null {
  if (!value || value.length > 600) return null;
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\s]/.test(value) || value.includes('://')) return null;
  return value;
}

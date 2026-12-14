// Web links that have a different path in the app (expo-router rewrites them before routing).
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path, 'https://fitmeet.fit')
    const p = url.pathname.replace(/\/+$/, '')
    if (p === '/moments/slideshow') return '/moments-slideshow'
  } catch {}
  return path
}

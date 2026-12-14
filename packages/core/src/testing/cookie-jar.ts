// A browser's cookie store, as far as tests need one: Set-Cookie values applied in order (Max-Age=0
// removes), and the Cookie header the next request carries.

export function cookieJar(initial: string[] = []) {
  const cookies = new Map<string, string>();
  const jar = {
    apply(setCookies: string[]) {
      for (const line of setCookies) {
        const [pair = '', ...attributes] = line.split(';');
        const at = pair.indexOf('=');
        const name = pair.slice(0, at).trim();
        if (attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute))) cookies.delete(name);
        else cookies.set(name, pair.slice(at + 1).trim());
      }
      return jar;
    },
    has: (fragment: string) => [...cookies.keys()].some((name) => name.includes(fragment)),
    /** Request headers carrying the cookies, plus `extra`. */
    headers(extra: Record<string, string> = {}) {
      const headers = new Headers(extra);
      if (cookies.size) headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
      return headers;
    },
  };
  return jar.apply(initial);
}

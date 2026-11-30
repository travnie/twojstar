declare global {
  interface Window {
    __STREAMBENCH_BACKEND__?: string;
  }
}

/**
 * Origin that serves /api. The portable build runs outside the Worker's origin and names its
 * backend; anything built from location.origin there points at a host with no API.
 */
export function apiOrigin(): string {
  return window.__STREAMBENCH_BACKEND__ || location.origin;
}

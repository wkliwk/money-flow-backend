const MAX_PROXY_HOPS = 10;

/**
 * Resolve the Express `trust proxy` value (number of trusted reverse-proxy hops).
 * TRUST_PROXY must be an integer between 0 and 10. When unset it defaults to 1 in
 * production (Fly's edge proxy is the single hop) and 0 elsewhere.
 */
export const parseTrustProxy = (env: NodeJS.ProcessEnv): number => {
  const raw = env.TRUST_PROXY;
  if (raw === undefined || raw.trim() === '') {
    return env.NODE_ENV === 'production' ? 1 : 0;
  }
  const value = raw.trim();
  if (!/^\d+$/.test(value)) {
    throw new Error(`Invalid TRUST_PROXY "${raw}": expected an integer from 0 to ${MAX_PROXY_HOPS}`);
  }
  const hops = Number(value);
  if (hops > MAX_PROXY_HOPS) {
    throw new Error(`Invalid TRUST_PROXY "${raw}": expected an integer from 0 to ${MAX_PROXY_HOPS}`);
  }
  return hops;
};

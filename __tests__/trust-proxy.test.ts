import { parseTrustProxy } from '../src/config/trustProxy';

describe('parseTrustProxy', () => {
  it('defaults to 1 in production', () => {
    expect(parseTrustProxy({ NODE_ENV: 'production' })).toBe(1);
  });

  it('defaults to 0 in development and test', () => {
    expect(parseTrustProxy({ NODE_ENV: 'development' })).toBe(0);
    expect(parseTrustProxy({ NODE_ENV: 'test' })).toBe(0);
    expect(parseTrustProxy({})).toBe(0);
  });

  it('treats an empty value as unset', () => {
    expect(parseTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: ' ' })).toBe(1);
  });

  it('accepts small non-negative integers', () => {
    expect(parseTrustProxy({ NODE_ENV: 'production', TRUST_PROXY: '0' })).toBe(0);
    expect(parseTrustProxy({ TRUST_PROXY: '2' })).toBe(2);
    expect(parseTrustProxy({ TRUST_PROXY: '10' })).toBe(10);
  });

  it.each(['-1', '1.5', 'true', 'loopback', '0.0.0.0/0', '1,2', '11', '1e1', '99999'])(
    'rejects %s',
    (value) => {
      expect(() => parseTrustProxy({ TRUST_PROXY: value })).toThrow(/Invalid TRUST_PROXY/);
    }
  );
});

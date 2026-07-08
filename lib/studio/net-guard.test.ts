// 反向验证(red→green):证明 SSRF guard 真拦住红队 2026-06-29 找到的内网/元数据攻击。
// 旧代码裸 fetch 无防护 → 能打 169.254.169.254 偷 IAM 凭证;新代码 assertPublicUrl 拦截。
import { describe, it, expect } from 'vitest';
import { isPrivateIP, assertPublicUrl } from '@studio/core/net-guard';

describe('SSRF guard · isPrivateIP', () => {
  it.each([
    '127.0.0.1', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', // 云 metadata —— 红队的主攻目标
    '100.64.0.1',      // CGNAT
    '0.0.0.0', '224.0.0.1',
    '::1', 'fe80::1', 'fc00::1', 'fd12::3', '::ffff:127.0.0.1',
  ])('blocks internal/reserved %s', (ip: string) => {
    expect(isPrivateIP(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '192.167.0.1'])(
    'allows public %s', (ip: string) => {
      expect(isPrivateIP(ip)).toBe(false);
    });
});

describe('SSRF guard · assertPublicUrl', () => {
  it('rejects non-http scheme', async () => {
    await expect(assertPublicUrl('file:///etc/passwd')).rejects.toThrow(/only http/);
  });
  it('rejects cloud metadata endpoint (the IAM-cred theft path)', async () => {
    await expect(assertPublicUrl('http://169.254.169.254/latest/meta-data/iam/security-credentials/'))
      .rejects.toThrow(/internal/);
  });
  it('rejects loopback', async () => {
    await expect(assertPublicUrl('http://127.0.0.1:6379/')).rejects.toThrow(/internal/);
  });
  it('rejects RFC1918 literal', async () => {
    await expect(assertPublicUrl('http://10.0.22.176/')).rejects.toThrow(/internal/);
  });
  it('rejects garbage url', async () => {
    await expect(assertPublicUrl('not a url')).rejects.toThrow(/invalid URL/);
  });
  it('allows a public IP literal', async () => {
    await expect(assertPublicUrl('https://1.1.1.1/')).resolves.toBeInstanceOf(URL);
  });
});

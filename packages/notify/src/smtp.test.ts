import { describe, expect, it } from 'vitest';
import { smtpTransportOptions } from './smtp.js';

describe('SMTP transport options', () => {
  it('uses secure SMTP and decoded credentials for smtps URLs', () => {
    expect(
      smtpTransportOptions('smtps://user%40example.test:secret%3Apass@smtp.example.test')
    ).toEqual({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      auth: { user: 'user@example.test', pass: 'secret:pass' },
    });
  });

  it('rejects smtp URLs that do not use implicit TLS', () => {
    expect(() => smtpTransportOptions('smtp://smtp.example.test:2525')).toThrow('smtp_url_invalid');
  });

  it.each(['https://smtp.example.test', 'imap://smtp.example.test', 'not-a-url'])(
    'rejects unsupported or malformed URL %s',
    (url) => {
      expect(() => smtpTransportOptions(url)).toThrow('smtp_url_invalid');
    }
  );
});

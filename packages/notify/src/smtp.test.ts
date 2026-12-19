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
      requireTLS: false,
      auth: { user: 'user@example.test', pass: 'secret:pass' },
    });
  });

  it('requires TLS for smtp URLs and omits empty authentication', () => {
    expect(smtpTransportOptions('smtp://smtp.example.test:2525')).toEqual({
      host: 'smtp.example.test',
      port: 2525,
      secure: false,
      requireTLS: true,
    });
  });

  it.each(['https://smtp.example.test', 'imap://smtp.example.test', 'not-a-url'])(
    'rejects unsupported or malformed URL %s',
    (url) => {
      expect(() => smtpTransportOptions(url)).toThrow('smtp_url_invalid');
    }
  );
});

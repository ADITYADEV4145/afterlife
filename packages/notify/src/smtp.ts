export function smtpTransportOptions(smtpUrl: string) {
  let parsed: URL;
  let username: string;
  let password: string;
  try {
    parsed = new URL(smtpUrl);
    username = decodeURIComponent(parsed.username);
    password = decodeURIComponent(parsed.password);
  } catch {
    throw new Error('smtp_url_invalid');
  }
  if (parsed.protocol !== 'smtps:' || parsed.hostname.length === 0) {
    throw new Error('smtp_url_invalid');
  }
  const port = parsed.port.length === 0 ? 465 : Number(parsed.port);
  return {
    host: parsed.hostname,
    port,
    secure: true as const,
    ...(username.length === 0 && password.length === 0
      ? {}
      : { auth: { user: username, pass: password } }),
  };
}

const ALLOWED_ORIGINS = new Set([
  'https://terajuciptabina-eng.github.io',
  'https://terajuciptabina.vercel.app',
  'https://terajuciptabina.hellogomogie.com',
  'https://terajuworks.hellogomogie.com'
]);

export function applyCorsOrigin(req, res) {
  const requestOrigin = String(req?.headers?.origin || '');
  const allowedOrigin = ALLOWED_ORIGINS.has(requestOrigin)
    ? requestOrigin
    : 'https://terajuciptabina-eng.github.io';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Vary', 'Origin');
}

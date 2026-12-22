import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCorsOrigin } from '../archive/retired-api/cors.js';

function response() {
  const headers = {};
  return { headers, setHeader(name, value) { headers[name.toLowerCase()] = value; } };
}

test('allows the new Teraju Ciptabina production domain', () => {
  const res = response();
  applyCorsOrigin({ headers: { origin: 'https://terajuciptabina.hellogomogie.com' } }, res);
  assert.equal(res.headers['access-control-allow-origin'], 'https://terajuciptabina.hellogomogie.com');
  assert.equal(res.headers.vary, 'Origin');
});

test('allows the separate TerajuWorks production domain', () => {
  const res = response();
  applyCorsOrigin({ headers: { origin: 'https://terajuworks.hellogomogie.com' } }, res);
  assert.equal(res.headers['access-control-allow-origin'], 'https://terajuworks.hellogomogie.com');
  assert.equal(res.headers.vary, 'Origin');
});

test('keeps the existing GitHub Pages frontend compatible', () => {
  const res = response();
  applyCorsOrigin({ headers: { origin: 'https://terajuciptabina-eng.github.io' } }, res);
  assert.equal(res.headers['access-control-allow-origin'], 'https://terajuciptabina-eng.github.io');
});

test('does not reflect an untrusted origin', () => {
  const res = response();
  applyCorsOrigin({ headers: { origin: 'https://untrusted.example' } }, res);
  assert.equal(res.headers['access-control-allow-origin'], 'https://terajuciptabina-eng.github.io');
});

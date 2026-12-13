import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Community CSP allows each inline script in the page', async () => {
  const html = await readFile(new URL('../community/index.html', import.meta.url), 'utf8');
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const policies = config.headers
    .filter(({ source }) => source === '/community' || source === '/community/(.*)')
    .flatMap(({ headers }) =>
      headers
        .filter(({ key }) => key === 'Content-Security-Policy')
        .map(({ value }) => value.split(';').find((directive) => directive.trim().startsWith('script-src ')) ?? ''),
    );
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(([, attributes, body]) => !/\bsrc\s*=/i.test(attributes) && body.trim());

  assert.equal(policies.length, 2, 'both Community routes need a script-src policy');
  assert.ok(scripts.length > 0, 'Community page should contain inline scripts');

  for (const [, , body] of scripts) {
    const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
    for (const policy of policies) {
      assert.ok(policy.split(/\s+/).includes(hash), `Missing ${hash} from a Community CSP`);
    }
  }
});

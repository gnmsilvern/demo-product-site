// The draft service: saving, the one-time link, the ZIP check, expired and
// used links (plan steps 4.5 and box 9), and the privacy rules in risk 5.6.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const D = require('../fasttrack-drafts.js');

const DAY = 24 * 60 * 60 * 1000;
const EMAIL = 'alex.rivera@example.com';
const ANSWERS = {
  first: 'Alex', last: 'Rivera', email: EMAIL,
  city: 'Dayton', state: 'OH', zip: '45402'
};

async function setup() {
  const clock = { t: Date.UTC(2027, 0, 4, 15) };
  const outbox = [];
  const store = D.createMemoryStore();
  const key = await D.generateKey(webcrypto);
  const service = D.createDraftService({
    store,
    crypto: D.createWebCrypto(webcrypto, key),
    mailer: D.createQueueMailer((mail) => { outbox.push(mail); }),
    linkBase: 'https://fasttrack.example/fasttrack.html',
    now: () => clock.t
  });
  const lastToken = () => D.readResumeToken('#' + outbox[outbox.length - 1].text.split('#')[1].split('\n')[0]);
  return { clock, outbox, store, service, lastToken };
}

async function saveAt(env, step) {
  return env.service.save({ step, answers: ANSWERS, email: EMAIL });
}

test('saving emails one link and nothing else (risk 5.6)', async () => {
  const env = await setup();
  const result = await saveAt(env, 1);
  assert.equal(result.sentTo, EMAIL);
  assert.equal(env.outbox.length, 1);
  const mail = env.outbox[0];
  assert.equal(mail.kind, 'resume-link');
  assert.equal(mail.to, EMAIL);
  assert.equal(mail.subject, 'Your link to finish signing up');
  for (const value of ['Alex', 'Rivera', 'Dayton', 'OH', '45402', 'Step', 'Cobalt', 'Northwind']) {
    assert.equal(mail.subject.includes(value) || mail.text.includes(value), false, `email mentions ${value}`);
  }
  assert.match(mail.text, /https:\/\/fasttrack\.example\/fasttrack\.html#resume=[A-Za-z0-9_-]{40,}/);
});

test('the token is after the # so it never reaches the server', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const link = /https:\/\/\S+/.exec(env.outbox[0].text)[0];
  const url = new URL(link);
  assert.equal(url.search, '');
  assert.match(url.hash, /^#resume=/);
});

test('the store keeps no raw token, address or answers', async () => {
  const env = await setup();
  await saveAt(env, 2);
  const dump = JSON.stringify(await env.store.all());
  assert.equal(dump.includes(env.lastToken()), false);
  // Two-letter values like the state could turn up in ciphertext by chance,
  // so check the longer ones.
  for (const value of Object.values(ANSWERS).filter((v) => v.length >= 5)) {
    assert.equal(dump.includes(value), false, `store holds ${value}`);
  }
});

test('an invalid address is refused and nothing is kept', async () => {
  const env = await setup();
  await assert.rejects(env.service.save({ step: 1, answers: ANSWERS, email: 'alex@' }), /invalid-email/);
  assert.equal((await env.store.all()).length, 0);
  assert.equal(env.outbox.length, 0);
});

test('if the email cannot be queued, the draft is not kept', async () => {
  const env = await setup();
  const key = await D.generateKey(webcrypto);
  const service = D.createDraftService({
    store: env.store,
    crypto: D.createWebCrypto(webcrypto, key),
    mailer: D.createQueueMailer(() => Promise.reject(new Error('queue down'))),
    linkBase: 'https://fasttrack.example/fasttrack.html'
  });
  await assert.rejects(service.save({ step: 1, answers: ANSWERS, email: EMAIL }), /queue down/);
  assert.equal((await env.store.all()).length, 0);
});

for (const step of [0, 1, 2]) {
  test(`resuming a draft saved at step index ${step} gives back that step and the answers`, async () => {
    const env = await setup();
    await saveAt(env, step);
    const token = env.lastToken();
    assert.deepEqual(await env.service.open(token), { status: 'good' });
    const result = await env.service.redeem(token, '45402');
    assert.equal(result.status, 'good');
    assert.equal(result.step, step);
    assert.deepEqual(result.answers, ANSWERS);
  });
}

test('a link on another device works the same (nothing is tied to the browser)', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const linkText = env.outbox[0].text;
  const token = D.readResumeToken(new URL(/https:\/\/\S+/.exec(linkText)[0]).hash);
  assert.equal((await env.service.redeem(token, ' 45402 ')).status, 'good');
});

test('a wrong ZIP shows nothing and counts down', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const token = env.lastToken();
  const wrong = await env.service.redeem(token, '99999');
  assert.deepEqual(wrong, { status: 'wrong-zip', triesLeft: D.MAX_ZIP_TRIES - 1 });
  assert.equal((await env.service.redeem(token, '')).status, 'wrong-zip');
  assert.equal((await env.service.redeem(token, '45402')).status, 'good');
});

test('too many wrong ZIPs use the link up, and a new link can be sent', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const token = env.lastToken();
  let result;
  for (let i = 0; i < D.MAX_ZIP_TRIES; i++) result = await env.service.redeem(token, '00000');
  assert.equal(result.status, 'used');
  assert.equal(result.tooManyTries, true);
  assert.equal((await env.service.redeem(token, '45402')).status, 'used');
  assert.equal((await env.service.resend(token)).status, 'sent');
  assert.equal((await env.service.redeem(env.lastToken(), '45402')).status, 'good');
});

test('a used link says so, masks the address, and offers a new link (box 9)', async () => {
  const env = await setup();
  await saveAt(env, 2);
  const token = env.lastToken();
  assert.equal((await env.service.redeem(token, '45402')).status, 'good');
  const again = await env.service.open(token);
  assert.deepEqual(again, { status: 'used', sentTo: 'a\u2022\u2022\u2022@example.com' });
  assert.equal((await env.service.redeem(token, '45402')).status, 'used');

  const resent = await env.service.resend(token);
  assert.deepEqual(resent, { status: 'sent', sentTo: 'a\u2022\u2022\u2022@example.com' });
  assert.equal(env.outbox.length, 2);
  assert.equal(env.outbox[1].to, EMAIL);
  const fresh = env.lastToken();
  assert.notEqual(fresh, token);
  const result = await env.service.redeem(fresh, '45402');
  assert.equal(result.status, 'good');
  assert.equal(result.step, 2);
});

test('a newer link replaces older ones', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const first = env.lastToken();
  await env.service.redeem(first, '45402');
  await env.service.resend(first);
  const second = env.lastToken();
  await env.service.resend(first);
  assert.equal((await env.service.open(second)).status, 'used');
  assert.equal((await env.service.open(env.lastToken())).status, 'good');
});

test('a resent link keeps the original 7-day limit', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const first = env.lastToken();
  env.clock.t += 6 * DAY;
  await env.service.redeem(first, '45402');
  await env.service.resend(first);
  env.clock.t += DAY;
  assert.deepEqual(await env.service.open(env.lastToken()), { status: 'expired' });
});

test('a link still works just before 7 days', async () => {
  const env = await setup();
  await saveAt(env, 1);
  env.clock.t += 7 * DAY - 1;
  assert.equal((await env.service.redeem(env.lastToken(), '45402')).status, 'good');
});

test('an expired link deletes the draft and address, and offers no new link (box 9)', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const token = env.lastToken();
  env.clock.t += 7 * DAY;
  assert.deepEqual(await env.service.open(token), { status: 'expired' });
  assert.equal((await env.store.all()).length, 0);
  assert.deepEqual(await env.service.resend(token), { status: 'expired' });
  assert.deepEqual(await env.service.redeem(token, '45402'), { status: 'expired' });
  assert.equal(env.outbox.length, 1);
});

test('expired drafts are purged even if nobody opens the link', async () => {
  const env = await setup();
  await saveAt(env, 1);
  env.clock.t += 7 * DAY;
  await env.service.purgeExpired();
  assert.equal((await env.store.all()).length, 0);
});

test('an unknown link reads as expired', async () => {
  const env = await setup();
  assert.deepEqual(await env.service.open('A'.repeat(43)), { status: 'expired' });
});

test('finishing deletes the answers and address, and the link says finished', async () => {
  const env = await setup();
  await saveAt(env, 2);
  const token = env.lastToken();
  const { draftId } = await env.service.redeem(token, '45402');
  await env.service.finish(draftId);
  const records = await env.store.all();
  assert.equal(records.length, 1);
  assert.equal(records[0].sealed, null);
  assert.deepEqual(await env.service.open(token), { status: 'finished' });
  assert.deepEqual(await env.service.resend(token), { status: 'finished' });
  env.clock.t += 7 * DAY;
  await env.service.purgeExpired();
  assert.equal((await env.store.all()).length, 0);
});

test('saving again after resuming replaces the old draft and its links', async () => {
  const env = await setup();
  await saveAt(env, 1);
  const first = env.lastToken();
  const { draftId } = await env.service.redeem(first, '45402');
  const changed = Object.assign({}, ANSWERS, { city: 'Columbus' });
  await env.service.save({ step: 2, answers: changed, email: EMAIL, replacesDraftId: draftId });
  assert.equal((await env.store.all()).length, 1);
  assert.deepEqual(await env.service.open(first), { status: 'expired' });
  const result = await env.service.redeem(env.lastToken(), '45402');
  assert.equal(result.step, 2);
  assert.equal(result.answers.city, 'Columbus');
});

test('readResumeToken only accepts a resume token', () => {
  assert.equal(D.readResumeToken(''), '');
  assert.equal(D.readResumeToken('#step=2'), '');
  assert.equal(D.readResumeToken('#resume=short'), '');
  assert.equal(D.readResumeToken('#resume=' + 'a'.repeat(43)), 'a'.repeat(43));
  assert.equal(D.readResumeToken('#resume=' + 'a'.repeat(43) + '<x>'), '');
});

test('maskEmail', () => {
  assert.equal(D.maskEmail('alex@example.com'), 'a\u2022\u2022\u2022@example.com');
  assert.equal(D.maskEmail('nope'), '');
});

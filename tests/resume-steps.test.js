// Plan step 4.5: resuming at each step. Restoring a draft goes through the
// same enterStep code as Back, which blanked step 1 before the 4.1.6 fix
// (plan risk 5.1), so these tests also guard that fix.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFastTrack } = require('./load-page');

const FT = loadFastTrack();
const ANSWERS = {
  first: 'Alex', last: 'Rivera', email: 'alex.rivera@example.com',
  city: 'Dayton', state: 'OH', zip: '45402'
};

function plain(value) { return JSON.parse(JSON.stringify(value)); }

test('version is bumped for this change', () => {
  assert.equal(FT.VERSION, '4.1.7');
});

test('Save and finish later shows on step 2 and Review only', () => {
  assert.equal(FT.canSaveOnStep(0), false);
  assert.equal(FT.canSaveOnStep(1), true);
  assert.equal(FT.canSaveOnStep(2), true);
  const state = FT.createState();
  FT.enterStep(state, 0);
  assert.doesNotMatch(FT.renderStep(state, {}, { canSave: true }), /save-later/);
  FT.enterStep(state, 1);
  assert.match(FT.renderStep(state, {}, { canSave: true }), /Save and finish later/);
  assert.doesNotMatch(FT.renderStep(state, {}, { canSave: false }), /save-later/);
});

for (const [step, name, fields] of [
  [0, 'step 1', ['first', 'last', 'email']],
  [1, 'step 2', ['city', 'state', 'zip']],
  [2, 'Review', []]
]) {
  test(`resuming at ${name} lands on that step with answers filled in`, () => {
    const state = FT.createState();
    const values = FT.restoreDraft(state, { step, answers: ANSWERS });
    assert.equal(state.current, step);
    assert.deepEqual(plain(state.answers), ANSWERS);
    for (const id of fields) assert.equal(values[id], ANSWERS[id]);
    if (step === 2) {
      const shown = FT.reviewItems(state).map((item) => item.value);
      assert.deepEqual(plain(shown), Object.values(ANSWERS));
    }
  });
}

test('resuming at step 1 keeps name and email (risk 5.1)', () => {
  const state = FT.createState();
  const values = FT.restoreDraft(state, { step: 0, answers: ANSWERS });
  assert.deepEqual(plain(values), { first: 'Alex', last: 'Rivera', email: 'alex.rivera@example.com' });
  assert.equal(state.answers.first, 'Alex');
});

test('resuming at Review then going back to step 1 keeps every answer', () => {
  const state = FT.createState();
  FT.restoreDraft(state, { step: 2, answers: ANSWERS });
  FT.goBack(state, null);
  const values = FT.goBack(state, FT.enterStep(state, 1));
  assert.equal(state.current, 0);
  assert.equal(values.first, 'Alex');
  assert.equal(values.email, 'alex.rivera@example.com');
  assert.deepEqual(plain(state.answers), ANSWERS);
});

test('resuming at step 2 then Back and Continue keeps step 2 answers', () => {
  const state = FT.createState();
  const step2 = FT.restoreDraft(state, { step: 1, answers: ANSWERS });
  FT.goBack(state, step2);
  const again = FT.goNext(state, FT.enterStep(state, 0));
  assert.equal(again.zip, '45402');
  assert.equal(again.city, 'Dayton');
});

test('restoring ignores anything that is not a form field', () => {
  const state = FT.createState();
  FT.restoreDraft(state, { step: 1, answers: Object.assign({ injected: 'x' }, ANSWERS) });
  assert.equal('injected' in state.answers, false);
});

test('the welcome message shows only after resuming', () => {
  const state = FT.createState();
  const values = FT.restoreDraft(state, { step: 1, answers: ANSWERS });
  assert.match(FT.renderStep(state, values, { welcome: true }), /Welcome back/);
  assert.doesNotMatch(FT.renderStep(state, values, {}), /Welcome back/);
});

test('saved answers are escaped when shown', () => {
  const state = FT.createState();
  const values = FT.restoreDraft(state, { step: 0, answers: { first: '"><script>x</script>' } });
  const html = FT.renderStep(state, values, {});
  assert.doesNotMatch(html, /<script>/);
});

test('box 9 screens: used offers a new link, expired starts over', () => {
  const used = FT.renderBadLink('used', 'a\u2022\u2022\u2022@example.com');
  assert.match(used, /already been used/);
  assert.match(used, /id="resend"/);
  assert.match(used, /a\u2022\u2022\u2022@example\.com/);
  const expired = FT.renderBadLink('expired');
  assert.match(expired, /expired/);
  assert.doesNotMatch(expired, /id="resend"/);
  assert.match(expired, /Start a new sign-up/);
  const finished = FT.renderBadLink('finished');
  assert.doesNotMatch(finished, /id="resend"/);
});

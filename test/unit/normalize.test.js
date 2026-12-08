import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize, sameText, tokens } from '../../extension/shared/normalize.js';

test('normalize splits camel case and drops punctuation', () => {
  assert.equal(normalize('LinkedIn URL*'), 'linked in url');
  assert.equal(normalize('  E-mail   Address '), 'e mail address');
  assert.equal(normalize(undefined), '');
  assert.equal(normalize('Karnātaka'), 'karnataka');
  assert.equal(normalize('Résumé'), 'resume');
});

test('sameText ignores case and punctuation', () => {
  assert.ok(sameText("Bachelor's Degree", 'bachelor s degree'));
  assert.ok(!sameText('Yes', 'No'));
});

test('tokens drops stop words', () => {
  assert.deepEqual([...tokens('How many years of experience do you have?')], ['years', 'experience']);
});

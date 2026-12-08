import assert from 'node:assert/strict';
import { test } from 'node:test';
import { consentQuestion, createIntents, disclosure, intentAnswer } from '../../extension/shared/intents.js';
import { createAnswerer } from '../../extension/shared/resolvers.js';

const details = {
  workAuthorization: 'Yes',
  sponsorship: 'No',
  relocate: 'Yes',
  referralSource: 'LinkedIn',
  workMode: ['hybrid'],
  ethnicity: 'Indian',
  militaryService: 'no',
  disability: 'prefer-not-to-say',
};
const intents = createIntents({ details, employers: ['Acme'], pageText: 'Careers at Globex' });
const ask = (question) => intentAnswer(intents, question);

test('common questions come from the profile', () => {
  assert.equal(ask('Are you legally authorized to work in India?'), 'Yes');
  assert.equal(ask('Will you now or in the future require visa sponsorship?'), 'No');
  assert.equal(ask('Are you willing to relocate?'), 'Yes');
  assert.equal(ask('How did you hear about us?'), 'LinkedIn');
});

test('relocation assistance is left to the applicant', () => {
  assert.equal(ask('Do you require relocation assistance?'), undefined);
});

test('past employers answer "worked here before"', () => {
  assert.equal(ask('Have you previously worked for Acme?'), 'Yes');
  assert.equal(ask('Have you ever been employed by this company before?'), 'No');
  assert.equal(ask('Were you previously employed with Globex?'), 'No');
  assert.equal(ask('Were you previously employed with Acme?'), 'Yes');
  assert.equal(
    ask('DeclarationAre you legally eligible to work in the country where this position is located?'),
    'Yes',
  );
});

test('office questions follow the work arrangement', () => {
  assert.equal(ask('Are you comfortable working in a hybrid setup?'), 'Yes');
  assert.equal(ask('Are you willing to work remotely?'), 'No');
});

test('self-identification uses saved disclosures', () => {
  assert.equal(ask('What is your race/ethnicity?'), 'Indian');
  assert.equal(ask('Are you a protected veteran?'), 'No');
  assert.equal(ask('Do you have a disability?'), 'Prefer not to say');
  assert.equal(disclosure(undefined), undefined);
});

test('saved answers win, then intents, then close matches', () => {
  const savedAnswers = [
    { question: 'Are you willing to relocate?', answer: 'No' },
    { question: 'Years of experience with React', answer: '5' },
  ];
  const { findAnswer } = createAnswerer({ intents, savedAnswers });
  assert.equal(findAnswer('Are you willing to relocate?'), 'No');
  assert.equal(findAnswer('Do you require sponsorship?'), 'No');
  assert.equal(findAnswer('Years of experience with React?'), '5');
  assert.equal(findAnswer('Favourite colour'), undefined);
  savedAnswers.push({ question: 'Favourite colour', answer: 'Blue' });
  assert.equal(findAnswer('Favourite colour'), 'Blue');
});

test('referral wording with "first" and notice questions', () => {
  assert.equal(ask('How did you first hear about SurveyMonkey?'), 'LinkedIn');
  const serving = (noticePeriod) =>
    intentAnswer(
      createIntents({ details: { noticePeriod } }),
      'If you are currently employed, are you serving your notice period?',
    );
  assert.equal(serving('60 days'), 'No');
  assert.equal(serving('Serving notice'), 'Yes');
  assert.equal(serving(undefined), undefined);
});

test('consent questions are never answered, even from saved answers', () => {
  const statement = 'Please review this and acknowledge your acceptance of its content by selecting Yes below.';
  assert.ok(consentQuestion.test(statement.toLowerCase()));
  assert.ok(consentQuestion.test('i undertake that the information provided by me is true and accurate'));
  assert.ok(!consentQuestion.test('are you willing to relocate'));
  assert.ok(!consentQuestion.test('this opportunity is hybrid are you willing to do this'));
  const { findAnswer } = createAnswerer({
    intents,
    savedAnswers: [{ question: 'I acknowledge the privacy notice', answer: 'Yes' }],
  });
  assert.equal(findAnswer('I acknowledge the privacy notice'), undefined);
});

test('full-question labels map to profile fields', async () => {
  const { labelPatterns } = await import('../../extension/shared/label-patterns.js');
  const { normalize } = await import('../../extension/shared/normalize.js');
  const keyOf = (label) => labelPatterns.find(([, pattern]) => pattern.test(normalize(label)))?.[0];
  assert.equal(keyOf('What is your current organization?'), 'employer');
  assert.equal(keyOf('What are your Total Compensation Expectations (Total Cost to Company) in LPA?'), 'salary');
  assert.equal(keyOf('Total Work Experience (Excluding Internship)'), 'experience');
  assert.equal(keyOf('Total experience in Java'), undefined);
  assert.equal(keyOf('Notice Period (In Days)'), 'noticePeriod');
  assert.equal(keyOf('Working Model Preference'), 'workMode');
});

test('keeping an application on file is consent', () => {
  const ask = (text) => consentQuestion.test(text);
  assert.ok(ask('can we keep your application for 12 months and reach out if we find roles that fit your skills'));
  assert.ok(!ask('are you open to being considered for other roles'));
  assert.ok(!ask('have you ever been employed by uber'));
});

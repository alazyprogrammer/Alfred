import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIntents, disclosure, intentAnswer } from '../../extension/shared/intents.js';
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

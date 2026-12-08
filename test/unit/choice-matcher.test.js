import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createChoiceMatcher, declines, inRange, pickOne } from '../../extension/shared/choice-matcher.js';

const texts = (item) => [item];

test('exact, prefix and yes/no first word', () => {
  assert.equal(pickOne(['Yes', 'No'], 'Yes', texts), 'Yes');
  assert.equal(pickOne(['Bengaluru, Karnataka', 'Mumbai'], 'Bengaluru', texts), 'Bengaluru, Karnataka');
  assert.equal(pickOne(['Yes, I am authorized', 'No, I am not'], 'Yes', texts), 'Yes, I am authorized');
});

test('numbers match ranges', () => {
  assert.ok(inRange('6-8 years', '7'));
  assert.ok(inRange('9+ years', '10'));
  assert.ok(inRange('Less than 2', '1'));
  assert.ok(!inRange('6-8 years', '9'));
  assert.equal(pickOne(['0-2 years', '3-5 years', '6-8 years'], '7', texts), '6-8 years');
});

test('synonyms, declines and statement options', () => {
  assert.equal(pickOne(['Man', 'Woman', 'Non-binary'], 'Male', texts), 'Man');
  assert.ok(declines("I don't wish to answer"));
  assert.equal(
    pickOne(['I am a protected veteran', 'I am not a protected veteran', 'I prefer not to say'], 'No', texts),
    'I am not a protected veteran',
  );
});

test('ambiguous answers pick nothing', () => {
  assert.equal(pickOne(['LinkedIn Jobs', 'LinkedIn Post'], 'LinkedIn', texts), undefined);
});

test('ethnicity falls back to broader groups, only for the saved ethnicity', () => {
  const { pickChoice } = createChoiceMatcher({ ethnicity: 'Indian' });
  const regional = ['East Asian', 'South Asian', 'White', 'American Indian or Alaska Native'];
  assert.equal(pickChoice(regional, 'Indian', texts), 'South Asian');
  assert.equal(pickChoice(['Asian', 'White', 'American Indian or Alaska Native'], 'Indian', texts), 'Asian');
  assert.equal(createChoiceMatcher({}).pickChoice(regional, 'Indian', texts), undefined);
});

test('a saved group name never narrows', () => {
  const { pickChoice } = createChoiceMatcher({ ethnicity: 'Asian' });
  assert.equal(pickChoice(['East Asian', 'South Asian'], 'Asian', texts), undefined);
});

test('degrees match their level, only for saved degrees', () => {
  const options = ["Associate's Degree", "Bachelor's Degree", "Master's Degree", 'Doctorate'];
  const { pickChoice } = createChoiceMatcher({ degrees: ['B.E. in Computer Science', 'M.Tech'] });
  assert.equal(pickChoice(options, 'B.E. in Computer Science', texts), "Bachelor's Degree");
  assert.equal(pickChoice(options, 'M.Tech', texts), "Master's Degree");
  assert.equal(createChoiceMatcher({}).pickChoice(options, 'B.Tech', texts), undefined);
});

test('amounts match salary ranges, with separators and lakhs', async () => {
  const { amount, inRange, pickOne } = await import('../../extension/shared/choice-matcher.js');
  assert.equal(amount('70 LPA'), 7000000);
  assert.equal(amount('7,000,000'), 7000000);
  assert.equal(amount('1.2 Cr'), 12000000);
  assert.equal(amount('Negotiable'), undefined);
  assert.ok(inRange('7,000,000 - 8,000,000 INR', '75 lakhs'));
  assert.ok(inRange('Over 9,000,000 INR', '95 LPA'));
  assert.ok(inRange('Up to 1,000,000 INR', '900000'));
  const options = ['6,000,000 - 7,000,000 INR', '7,000,000 - 8,000,000 INR', 'Over 9,000,000 INR'];
  assert.equal(
    pickOne(options, '7000000', (text) => [text]),
    '7,000,000 - 8,000,000 INR',
  );
  assert.equal(
    pickOne(options, '65 LPA', (text) => [text]),
    '6,000,000 - 7,000,000 INR',
  );
  assert.equal(
    pickOne(['0-2 years', '3-5 years', '6-8 years'], '7', (text) => [text]),
    '6-8 years',
  );
});

test('notice periods match options in other units', async () => {
  const { pickOne } = await import('../../extension/shared/choice-matcher.js');
  const options = ['Available immediately', '1-2 weeks', '3-4 weeks', '5+ weeks'];
  const pick = (answer) => pickOne(options, answer, (text) => [text]);
  assert.equal(pick('60 days'), '5+ weeks');
  assert.equal(pick('30 days'), '3-4 weeks');
  assert.equal(pick('15 days'), '1-2 weeks');
  assert.equal(pick('Immediate joinee'), 'Available immediately');
  assert.equal(pick('Serving notice'), undefined);
});

test('dropdowns of day and year ranges', async () => {
  const { pickOne } = await import('../../extension/shared/choice-matcher.js');
  const notice = ['Immediate Joiner', '1-15 days', '16-30 days', '31-45 days', '46-60 days', 'More than 60 days'];
  const pickNotice = (answer) => pickOne(notice, answer, (text) => [text]);
  assert.equal(pickNotice('60 days'), '46-60 days');
  assert.equal(pickNotice('90 days'), 'More than 60 days');
  assert.equal(pickNotice('30 days'), '16-30 days');
  assert.equal(pickNotice('Immediate joinee'), 'Immediate Joiner');
  const years = ['2-4 years', '4-6 years', '6-10 years', '10 + years'];
  assert.equal(
    pickOne(years, '7', (text) => [text]),
    '6-10 years',
  );
  assert.equal(
    pickOne(years, '12', (text) => [text]),
    '10 + years',
  );
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { suggestWorkHistory } from '../../extension/shared/resume.js';

test('job location beside the dates', () => {
  const [role] = suggestWorkHistory([
    'Experience',
    'Walmart | Senior Software Engineer',
    "Bengaluru, India | Jan'26 – Present",
    '• Built inventory APIs.',
  ]);
  assert.equal(role.employer, 'Walmart');
  assert.equal(role.location, 'Bengaluru, India');
});

test('job location on its own line', () => {
  const [role] = suggestWorkHistory([
    'Experience',
    'Amazon',
    'Hyderabad, India',
    'Software Development Engineer Apr 2019 – Jan 2024',
    '• Launched stores.',
  ]);
  assert.equal(role.location, 'Hyderabad, India');
});

test('no location leaves it empty', () => {
  const [role] = suggestWorkHistory(['Experience', 'Acme | Software Engineer', 'Jan 2020 – Dec 2021', '• Work.']);
  assert.equal(role.location, '');
});

test('missing job locations come from the résumé, matched by employer', async () => {
  const { missingJobLocations, withJobLocations } = await import('../../extension/shared/resume.js');
  const applicant = {
    details: { employer: 'Walmart' },
    workHistory: [
      { employer: 'Amazon', title: 'SDE' },
      { employer: 'Acme', title: 'Engineer', location: 'Pune, India' },
    ],
  };
  const roles = [
    { employer: 'Walmart', location: 'Bengaluru, India' },
    { employer: 'Amazon', location: 'Hyderabad, India' },
    { employer: 'Acme', location: 'Delhi, India' },
  ];
  assert.ok(missingJobLocations(applicant));
  const updated = withJobLocations(applicant, roles);
  assert.equal(updated.details.jobLocation, 'Bengaluru, India');
  assert.equal(updated.workHistory[0].location, 'Hyderabad, India');
  assert.equal(updated.workHistory[1].location, 'Pune, India');
  assert.ok(!missingJobLocations(updated));
  assert.equal(withJobLocations(updated, roles), undefined);
});

test('skills keep bracketed lists together', async () => {
  const { suggestSkills } = await import('../../extension/shared/resume.js');
  const skills = suggestSkills([
    'Skills',
    'Cloud & Data: AWS (Lambda, SNS, DynamoDB), Azure, PostgreSQL',
    'Observability: Grafana, Amazon CloudWatch (metrics, logs, alerting)',
    'Languages: Java, JavaScript / TypeScript; Go',
    'Education',
  ]);
  assert.deepEqual(skills, [
    'AWS',
    'Lambda',
    'SNS',
    'DynamoDB',
    'Azure',
    'PostgreSQL',
    'Grafana',
    'Amazon CloudWatch',
    'Java',
    'JavaScript / TypeScript',
    'Go',
  ]);
});

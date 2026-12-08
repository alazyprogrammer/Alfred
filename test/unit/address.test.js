import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressFields, namePrefix } from '../../extension/shared/address.js';

const home = {
  address2: '404, Tower B',
  address1: '6th Cross, MG Layout',
  addressLine1: 'Koramangala',
  addressLine2: 'Phase I',
};

test('a form with only Address Line 1 and 2 gets flat and street on line 1, area on line 2', () => {
  assert.deepEqual(addressFields(home, ['addressLine1', 'addressLine2']), {
    address2: '',
    address1: '',
    addressLine1: '404, Tower B, 6th Cross, MG Layout',
    addressLine2: 'Koramangala, Phase I',
  });
  const noArea = addressFields({ address2: 'Flat 4', address1: 'MG Road' }, ['addressLine1', 'addressLine2']);
  assert.equal(noArea.addressLine1, 'Flat 4');
  assert.equal(noArea.addressLine2, 'MG Road');
  const linesOnly = addressFields({ addressLine1: 'Flat 4', addressLine2: 'MG Road' }, [
    'addressLine1',
    'addressLine2',
  ]);
  assert.equal(linesOnly.addressLine1, 'Flat 4');
  assert.equal(linesOnly.addressLine2, 'MG Road');
});

test('a form with apartment and street fields keeps them apart and adds the area to the street', () => {
  assert.deepEqual(addressFields(home, ['address1', 'address2']), {
    address2: '404, Tower B',
    address1: '6th Cross, MG Layout, Koramangala, Phase I',
    addressLine1: '',
    addressLine2: '',
  });
});

test('a form that asks every part fills each from its own field', () => {
  assert.deepEqual(addressFields(home, ['address1', 'address2', 'addressLine1', 'addressLine2']), home);
});

test('a single address field gets the whole address in order', () => {
  assert.equal(addressFields(home, ['address1']).address1, '404, Tower B, 6th Cross, MG Layout, Koramangala, Phase I');
  assert.equal(
    addressFields(home, ['addressLine1']).addressLine1,
    '404, Tower B, 6th Cross, MG Layout, Koramangala, Phase I',
  );
});

test('prefix comes from the profile, or Mr. for male', () => {
  assert.equal(namePrefix({ prefix: 'Dr.', gender: 'Male' }), 'Dr.');
  assert.equal(namePrefix({ gender: 'Male' }), 'Mr.');
  assert.equal(namePrefix({ gender: 'Female' }), undefined);
  assert.equal(namePrefix({}), undefined);
});

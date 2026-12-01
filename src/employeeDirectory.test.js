import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPerformanceEmployeeLookup, getEmployeeEmailKey, getEmployeePic } from './employeeDirectory.js';

test('employee account keys are case-insensitive and assignments use the saved nickname', async () => {
  const email = 'dina@example.com';
  assert.equal(await getEmployeeEmailKey('  Dina@Example.COM '), await getEmployeeEmailKey(email));
  assert.deepEqual(getEmployeePic({ id: 'dina', email, fullName: 'Dina Lestari', nickname: 'Din' }), {
    picEmployeeId: 'dina', picName: 'Din', picEmail: email, picPreviousEmails: [],
  });
});

test('performance groups historical email and nickname aliases under the same employee', () => {
  const employee = { id: 'dina', email: 'dina@example.com', nickname: 'Din', previousEmails: ['old@example.com'] };
  const old = { picName: 'Dina lama', picEmail: 'old@example.com' };
  const lookup = createPerformanceEmployeeLookup([employee], [old]);
  const person = { id: 'dina', name: 'Din' };
  assert.deepEqual(lookup(old), person);
  assert.deepEqual(lookup({ picName: 'Dina lama' }), person);
  assert.deepEqual(lookup(getEmployeePic(employee)), person);
});

test('a shared nickname alone cannot merge two different employees in performance', () => {
  const lookup = createPerformanceEmployeeLookup([
    { id: 'first', email: 'first@example.com', nickname: 'Dina' },
    { id: 'second', email: 'second@example.com', nickname: 'Dina' },
  ], []);
  assert.deepEqual(lookup({ picName: 'Dina' }), { id: '', name: 'Dina' });
  assert.deepEqual(lookup({ picEmail: 'first@example.com', picName: 'Dina' }), { id: 'first', name: 'Dina' });
});

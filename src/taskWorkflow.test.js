import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyTaskDeadlineTolerance, canChangeTaskStatus, getBlockingUrgentTasks,
  getTaskDeadline, getTaskDisplayPriority, isActiveUrgent, updateUrgentWindows,
} from './taskWorkflow.js';
import { getOverdueTaskPenalty } from './kinerja.js';

const hour = 3600000;
const time = (value) => new Date(`2026-12-01T${value}:00`).getTime();
const makeTask = (id, fields = {}) => ({
  id, title: id, picName: 'Ayu', picEmail: 'ayu@example.com', date: '2026-12-01',
  time: '11:00', createdAt: new Date(time('08:00')).toISOString(), status: 'To Do', ...fields,
});

function changeTask(task, fields, at) {
  const updated = { ...task, ...fields };
  return { ...updated, urgentWindows: updateUrgentWindows(task, updated, time(at)) };
}

test('status belongs to the assigned account or Admin and supports legacy PIC names', () => {
  const task = makeTask('regular');
  assert.equal(canChangeTaskStatus(task, { name: 'Ayu', email: 'other@example.com' }), false);
  assert.equal(canChangeTaskStatus(task, { email: 'AYU@example.com' }), true);
  assert.equal(canChangeTaskStatus(task, { role: 'Admin' }), true);
  assert.equal(canChangeTaskStatus({ ...task, picEmail: '' }, { name: ' ayu ' }), true);
});

test('changing a PIC email keeps task access and Urgent locks with the same employee', () => {
  const legacy = makeTask('legacy');
  const employee = { employeeId: 'employee-a', email: 'new@example.com', previousEmails: ['ayu@example.com'] };
  const linked = makeTask('linked', { picEmployeeId: 'employee-a', picEmail: 'new@example.com', picPreviousEmails: employee.previousEmails });
  const urgent = changeTask(linked, { isUrgent: true }, '09:00');
  assert.equal(canChangeTaskStatus(legacy, employee), true);
  assert.equal(canChangeTaskStatus(linked, employee), true);
  assert.equal(canChangeTaskStatus(linked, { ...employee, employeeId: 'other-employee' }), false);
  assert.deepEqual(getBlockingUrgentTasks(legacy, [urgent]), [urgent]);
});

test('several urgent tasks can run together while regular tasks stay locked until the last release', () => {
  const regular = makeTask('regular', { status: 'In Progress' });
  const first = changeTask(makeTask('first'), { isUrgent: true }, '09:00');
  const second = changeTask(makeTask('second'), { isUrgent: true }, '10:00');
  const other = makeTask('other', { picEmail: 'other@example.com', status: 'In Progress' });
  const active = [first, second].filter(isActiveUrgent);
  assert.deepEqual(getBlockingUrgentTasks(regular, active), [first, second]);
  assert.deepEqual(getBlockingUrgentTasks(first, active), []);
  assert.deepEqual(getBlockingUrgentTasks(other, active), []);
  assert.deepEqual([first, other, regular].map(task => getTaskDisplayPriority(task, active)), [0, 1, 2]);
  const done = changeTask(first, { status: 'Done', isUrgent: false }, '10:15');
  assert.deepEqual(getBlockingUrgentTasks(regular, [done, second].filter(isActiveUrgent)), [second]);
  assert.deepEqual(getBlockingUrgentTasks(regular, [done, changeTask(second, { isUrgent: false }, '10:30')].filter(isActiveUrgent)), []);
});

test('deadline tolerance clips early completion and original urgent limits, counting overlap once', () => {
  const regular = makeTask('regular');
  const first = changeTask(makeTask('first'), { isUrgent: true, time: '12:00' }, '09:00');
  const second = changeTask(makeTask('second'), { isUrgent: true, time: '13:00' }, '10:00');
  const released = changeTask(first, { isUrgent: false }, '10:30');
  const overrun = changeTask(second, { status: 'Done', isUrgent: false }, '14:00');
  const [adjusted] = applyTaskDeadlineTolerance([regular, released, overrun]);
  assert.equal(adjusted.deadlineToleranceMs, 4 * hour);
  assert.equal(getTaskDeadline(adjusted).getTime(), time('15:00'));
  assert.equal(getOverdueTaskPenalty(adjusted, time('14:59')).total, 0);
  assert.equal(getOverdueTaskPenalty(adjusted, time('15:01')).total, 2);
});

test('tolerance starts on assignment and excludes the period when the task itself is Urgent', () => {
  const existing = changeTask(makeTask('other'), { isUrgent: true, time: '13:00' }, '09:00');
  const late = makeTask('created-later', { createdAt: new Date(time('10:00')).toISOString() });
  const promoted = changeTask(late, { isUrgent: true, time: '13:00' }, '11:00');
  const resolved = changeTask(promoted, { isUrgent: false, status: 'Done', doneAt: new Date(time('12:00')).toISOString() }, '12:00');
  const [adjusted] = applyTaskDeadlineTolerance([resolved, existing]);
  assert.equal(adjusted.deadlineToleranceMs, hour);
});

test('reassigning a task keeps the tolerance earned with its earlier PIC', () => {
  const earlier = changeTask(makeTask('earlier'), { isUrgent: true, time: '12:00' }, '09:00');
  const reassigned = makeTask('reassigned', {
    picName: 'Bima', picEmail: 'bima@example.com', picAssignedAt: new Date(time('10:00')).toISOString(),
    previousPicAssignments: [{ picName: 'Ayu', picEmail: 'ayu@example.com', endedAt: new Date(time('10:00')).toISOString() }],
  });
  const later = changeTask(makeTask('later', { picName: 'Bima', picEmail: 'bima@example.com' }), { isUrgent: true, time: '11:00' }, '09:00');
  assert.equal(applyTaskDeadlineTolerance([reassigned, earlier, later])[0].deadlineToleranceMs, 2 * hour);
});

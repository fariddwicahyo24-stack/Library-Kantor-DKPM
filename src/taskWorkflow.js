export const TASK_STATUSES = ['To Do', 'In Progress', 'Done'];

export const normalizePicName = (name) => (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
export const normalizePicEmail = (email) => (email || '').trim().toLowerCase();

const timestamp = (value) => Date.parse(value) || 0;

export function getTaskDeadline(task, includeTolerance = true) {
  if (!task?.date) return null;
  const time = /^\d{2}:\d{2}$/.test(task.time || '') ? task.time : '23:59';
  const deadline = new Date(`${task.date}T${time}:00`);
  if (Number.isNaN(deadline.getTime())) return null;
  return includeTolerance ? new Date(deadline.getTime() + (task.deadlineToleranceMs || 0)) : deadline;
}

export function hasSameTaskPic(first, second) {
  if (first.picEmployeeId && second.picEmployeeId) return first.picEmployeeId === second.picEmployeeId;
  const firstEmail = normalizePicEmail(first.picEmail);
  const secondEmail = normalizePicEmail(second.picEmail);
  if (firstEmail && secondEmail) {
    const firstEmails = new Set([firstEmail, ...(first.picPreviousEmails || [])]);
    return [secondEmail, ...(second.picPreviousEmails || [])].some(email => firstEmails.has(email));
  }
  const name = normalizePicName(first.picName);
  return Boolean(name && name === normalizePicName(second.picName));
}

export function canChangeTaskStatus(task, user) {
  if (!task || task.isDeleted) return false;
  if (user?.role === 'Admin') return true;
  if (task.picEmployeeId && user?.employeeId) return task.picEmployeeId === user.employeeId;
  const email = normalizePicEmail(task.picEmail);
  if (email) return email === normalizePicEmail(user?.email) || user?.previousEmails?.includes(email) || false;
  const name = normalizePicName(task.picName);
  return Boolean(name && [user?.name, user?.googleName].some(candidate => name === normalizePicName(candidate)));
}

export function isActiveUrgent(task) {
  return Boolean(task?.isUrgent && !task.isDeleted && task.status !== 'Done');
}

export function getBlockingUrgentTasks(task, urgentTasks) {
  if (!task || task.status === 'Done' || isActiveUrgent(task)) return [];
  return urgentTasks.filter(urgent => urgent.id !== task.id && hasSameTaskPic(task, urgent));
}

export function getTaskDisplayPriority(task, urgentTasks) {
  if (isActiveUrgent(task)) return 0;
  if (task.status === 'In Progress' && !getBlockingUrgentTasks(task, urgentTasks).length) return 1;
  return 2;
}

export function updateUrgentWindows(previous, next, now) {
  const windows = previous?.urgentWindows || [];
  const activeWindow = windows.at(-1);
  const wasOpen = Boolean(activeWindow && activeWindow.endedAt == null);
  const willBeUrgent = isActiveUrgent(next);
  const limit = getTaskDeadline(next, false)?.getTime() || now;
  const picEmail = normalizePicEmail(next.picEmail);
  const picName = normalizePicName(next.picName);
  const picEmployeeId = next.picEmployeeId || '';
  const picPreviousEmails = next.picPreviousEmails || [];
  if (wasOpen && willBeUrgent && activeWindow.limit === limit &&
      hasSameTaskPic(activeWindow, next)) return windows;

  const updated = wasOpen ? [...windows.slice(0, -1), { ...activeWindow, endedAt: now }] : windows;
  if (!willBeUrgent) return updated;
  return [...updated, { startedAt: now, limit, picEmail, picName, picEmployeeId, picPreviousEmails, endedAt: null }];
}

function mergeIntervals(intervals) {
  const merged = [];
  for (const [start, end] of intervals.sort(([a], [b]) => a - b)) {
    if (end <= start) continue;
    const previous = merged.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function getTolerance(task, windows) {
  if (task.status === 'Done' && !task.doneAt) return 0;
  const done = task.status === 'Done' ? timestamp(task.doneAt) : Infinity;
  const assignments = [...(task.previousPicAssignments || []), {
    picEmail: task.picEmail,
    picName: task.picName,
    picEmployeeId: task.picEmployeeId,
    picPreviousEmails: task.picPreviousEmails,
    startedAt: task.picAssignedAt || task.createdAt,
  }];
  const otherUrgent = mergeIntervals(assignments.flatMap(assignment =>
    windows.filter(window => window.taskId !== task.id && hasSameTaskPic(assignment, window)).map(window => [
      Math.max(timestamp(assignment.startedAt), window.startedAt),
      Math.min(done, window.limit, window.endedAt ?? Infinity, timestamp(assignment.endedAt) || Infinity),
    ])));
  const ownUrgent = mergeIntervals(windows.filter(window => window.taskId === task.id)
    .map(window => [window.startedAt, window.endedAt ?? Infinity]));

  return otherUrgent.reduce((total, [from, until]) => {
    const workTime = ownUrgent.reduce((overlap, [ownStart, ownEnd]) =>
      overlap + Math.max(0, Math.min(until, ownEnd) - Math.max(from, ownStart)), 0);
    return total + until - from - workTime;
  }, 0);
}

export function applyTaskDeadlineTolerance(tasks) {
  const windows = tasks.flatMap(task => (task.urgentWindows || []).map(window => ({
    ...window,
    taskId: task.id,
    endedAt: window.endedAt ?? (isActiveUrgent(task) ? null : timestamp(task.doneAt) || window.limit),
  })));
  if (!windows.length) return tasks;
  return tasks.map(task => ({ ...task, deadlineToleranceMs: getTolerance(task, windows) }));
}

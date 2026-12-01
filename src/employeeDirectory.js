import { doc, runTransaction } from 'firebase/firestore';
import { normalizePicEmail, normalizePicName } from './taskWorkflow.js';

export const ADMIN_EMAIL = 'fariddwicahyo24@gmail.com';

export async function getEmployeeEmailKey(email) {
  const bytes = new TextEncoder().encode(normalizePicEmail(email));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function getEmployeeLabel(employee) {
  return employee.nickname || employee.fullName || employee.email;
}

export function getEmployeePic(employee) {
  return {
    picEmployeeId: employee.id,
    picName: getEmployeeLabel(employee),
    picEmail: employee.email,
    picPreviousEmails: employee.previousEmails || [],
  };
}

export function findEmployeeForPic(employees, pic) {
  if (pic.picEmployeeId) return employees.find(employee => employee.id === pic.picEmployeeId);
  const email = normalizePicEmail(pic.picEmail);
  if (!email) return undefined;
  return employees.find(employee => employee.email === email || employee.previousEmails?.includes(email));
}

export function createPerformanceEmployeeLookup(employees, tasks) {
  const identity = new Map();
  const owners = new Map();

  function remember(kind, value, id) {
    if (!value) return;
    const key = `${kind}:${value}`;
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(id);
  }

  for (const employee of employees) {
    identity.set(employee.id, employee.nickname || employee.fullName || '');
    remember('name', normalizePicName(employee.nickname), employee.id);
    remember('name', normalizePicName(employee.fullName), employee.id);
    for (const address of [employee.email, ...(employee.previousEmails || [])]) remember('email', address, employee.id);
  }
  for (const task of tasks) {
    const id = task.picEmployeeId || findEmployeeForPic(employees, task)?.id;
    if (!id) continue;
    if (!identity.get(id)) identity.set(id, task.picName || '');
    remember('name', normalizePicName(task.picName), id);
    for (const address of [task.picEmail, ...(task.picPreviousEmails || [])]) remember('email', normalizePicEmail(address), id);
  }

  return record => {
    const email = normalizePicEmail(record.picEmail);
    const key = email ? `email:${email}` : `name:${normalizePicName(record.picName)}`;
    const matches = owners.get(key);
    const id = record.picEmployeeId || (matches?.size === 1 ? [...matches][0] : '');
    return { id, name: identity.get(id) || record.picName?.trim() };
  };
}

export function readEmployee(snapshot) {
  const data = snapshot.data();
  return data && { ...data, emailKey: snapshot.id };
}

export async function saveEmployee(db, employeeCollection, admin, { draft, previous = null, active = true }) {
  if (admin?.role !== 'Admin' || admin.email !== ADMIN_EMAIL) {
    throw new Error('Hanya Admin yang dapat mengelola karyawan.');
  }
  const email = normalizePicEmail(draft.email);
  const fullName = draft.fullName.trim();
  const nickname = draft.nickname.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Masukkan email akun Google yang valid.');
  if (active && (!fullName || !nickname)) throw new Error('Isi nama lengkap dan nama panggilan.');
  if ((email === ADMIN_EMAIL && previous?.email !== ADMIN_EMAIL) ||
      (previous?.email === ADMIN_EMAIL && (email !== ADMIN_EMAIL || !active))) {
    throw new Error('Email dan akses akun Admin utama tetap dipertahankan.');
  }

  const id = previous?.id || globalThis.crypto.randomUUID();
  const nextRef = doc(employeeCollection, await getEmployeeEmailKey(email));
  const prevRef = previous ? doc(employeeCollection, previous.emailKey) : nextRef;
  const emailChanged = prevRef.id !== nextRef.id;

  return runTransaction(db, async transaction => {
    const original = readEmployee(await transaction.get(prevRef));
    const target = emailChanged ? readEmployee(await transaction.get(nextRef)) : original;

    if (previous && (original?.id !== previous.id || original.revision !== previous.revision || original.retiredEmail)) {
      throw new Error('Data karyawan sudah berubah. Tutup formulir dan buka kembali.');
    }
    if ((!previous && target) || (emailChanged && target && (target.id !== id || !target.retiredEmail))) {
      throw new Error('Email ini sudah terdaftar. Buka data karyawan yang terkait.');
    }

    const previousEmails = [...new Set([...(original?.previousEmails || []), ...(emailChanged ? [original.email] : [])])]
      .filter(address => address !== email);
    const employee = {
      id, email, fullName, nickname, active, previousEmails, retiredEmail: false,
      revision: Math.max(original?.revision || 0, target?.revision || 0) + 1,
    };
    if (emailChanged) {
      const { emailKey: _, ...oldRecord } = original;
      transaction.set(prevRef, { ...oldRecord, active: false, retiredEmail: true, revision: original.revision + 1 });
    }
    transaction.set(nextRef, employee);
    return employee;
  });
}

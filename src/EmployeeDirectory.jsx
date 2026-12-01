import { useState } from 'react';
import { Edit2, Plus, Users } from 'lucide-react';
import { ADMIN_EMAIL, getEmployeeLabel } from './employeeDirectory.js';

const emptyForm = { email: '', fullName: '', nickname: '' };
const inputClass = 'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 focus-visible:outline-orange-500 disabled:bg-slate-100';

export default function EmployeeDirectory({ directory, onSave }) {
  const { employees, ready, error: loadError } = directory;
  const [form, setForm] = useState(null);
  const [accessChange, setAccessChange] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function openForm(employee = null, active = employee?.active ?? true) {
    setForm({ previous: employee, active, draft: employee ? {
      email: employee.email, fullName: employee.fullName, nickname: employee.nickname,
    } : emptyForm });
    setAccessChange(null);
    setError('');
    setMessage('');
  }

  async function persist(change, successMessage) {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await onSave(change);
      setForm(null);
      setAccessChange(null);
      setMessage(successMessage);
    } catch (saveError) {
      setError(saveError.code === 'permission-denied' ? 'Firebase menolak perubahan. Periksa izin Admin.' : saveError.message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    void persist(form, 'Data karyawan tersimpan.');
  }

  function confirmAccess(employee) {
    setForm(null);
    setAccessChange(employee);
    setError('');
    setMessage('');
  }

  return (
    <section aria-labelledby="employee-directory-heading" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Users size={20} className="shrink-0 text-orange-600" aria-hidden="true" />
          <h3 id="employee-directory-heading" className="text-base font-bold text-slate-800">Kelola Karyawan</h3>
        </div>
        <button type="button" onClick={() => openForm()} disabled={!ready || busy}
          className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50">
          <Plus size={15} /> Tambah karyawan
        </button>
      </div>

      {loadError ? <p role="alert" className="text-sm text-red-700">{loadError}</p> : !ready ? (
        <p role="status" className="text-sm text-slate-600">Memuat daftar karyawan…</p>
      ) : employees.length === 0 && !form ? <p className="text-sm text-slate-600">Belum ada karyawan.</p> : null}
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-800">{message}</p>}

      {form && (
        <form onSubmit={submit} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
          <h4 className="text-sm font-bold text-slate-800">{form.previous ? 'Edit karyawan' : 'Karyawan baru'}</h4>
          <fieldset disabled={busy || !ready} className="grid min-w-0 gap-3 sm:grid-cols-3">
            {[['fullName', 'Nama lengkap', 'text', 120], ['email', 'Email akun Google', 'email', 254],
              ['nickname', 'Nama panggilan (PIC)', 'text', 60]].map(([key, label, type, maxLength]) => (
                <label key={key} className="min-w-0 text-xs font-semibold text-slate-700">
                  {label}
                  <input type={type} value={form.draft[key]} required maxLength={maxLength}
                    disabled={key === 'email' && form.previous?.email === ADMIN_EMAIL}
                    onChange={event => setForm({ ...form, draft: { ...form.draft, [key]: event.target.value } })}
                    className={inputClass} />
                </label>
            ))}
          </fieldset>
          {form.previous && form.previous.email !== form.draft.email.trim().toLowerCase() && (
            <p className="text-xs text-slate-600">Akses login akan pindah ke email baru saat disimpan.</p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setForm(null); setError(''); }} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200">Batal</button>
            <button type="submit" disabled={busy || !ready} className="rounded-lg bg-orange-600 px-3 py-2 text-sm font-bold text-white hover:bg-orange-700 disabled:opacity-50">{busy ? 'Menyimpan…' : 'Simpan karyawan'}</button>
          </div>
        </form>
      )}

      {accessChange && (
        <div role="group" aria-label="Konfirmasi akses karyawan" className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <p className="text-sm text-slate-700">{accessChange.active ? 'Cabut akses login dan keluarkan dari pilihan PIC untuk' : 'Aktifkan kembali akses login untuk'} <strong>{getEmployeeLabel(accessChange)}</strong>?</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setAccessChange(null); setError(''); }} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-200">Batal</button>
            <button type="button" disabled={busy || !ready} onClick={() => {
              if (!accessChange.active && (!accessChange.fullName || !accessChange.nickname)) { openForm(accessChange, true); return; }
              void persist({ draft: accessChange, previous: accessChange, active: !accessChange.active }, accessChange.active ? 'Akses login dicabut.' : 'Akses login diaktifkan.');
            }} className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold text-white hover:bg-slate-950 disabled:opacity-50">
              {accessChange.active ? 'Cabut akses' : 'Aktifkan akses'}
            </button>
          </div>
        </div>
      )}

      {employees.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {employees.map(employee => (
            <li key={employee.id} className="grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto]">
              <div className="min-w-0">
                <p className="break-words text-sm font-bold text-slate-800">{employee.fullName || 'Nama belum diisi'}</p>
                <p className="break-all text-xs text-slate-600">{employee.email}</p>
              </div>
              <p className="break-words text-xs text-slate-600">Panggilan <strong className="text-slate-800">{employee.nickname || '—'}</strong></p>
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                <span className={`rounded-full px-2 py-1 text-xs font-semibold ${employee.active ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-700'}`}>
                  {employee.email === ADMIN_EMAIL ? 'Admin' : employee.active ? 'Aktif' : 'Nonaktif'}
                </span>
                <button type="button" disabled={busy} onClick={() => openForm(employee)} aria-label={`Edit ${getEmployeeLabel(employee)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"><Edit2 size={14} /> Edit</button>
                {employee.email !== ADMIN_EMAIL && (
                  <button type="button" disabled={busy} onClick={() => confirmAccess(employee)}
                    aria-label={`${employee.active ? 'Nonaktifkan' : 'Aktifkan'} ${getEmployeeLabel(employee)}`}
                    className={`rounded-lg px-2 py-2 text-xs font-semibold ${employee.active ? 'text-red-700 hover:bg-red-50' : 'text-green-800 hover:bg-green-50'}`}>
                    {employee.active ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

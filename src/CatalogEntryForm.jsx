import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, BookOpen, Camera, Check, ChevronDown, ExternalLink, ImagePlus, LoaderCircle, Search, Trash2, Upload, X } from 'lucide-react';
import { applyBookMetadata, CATALOG_CATEGORIES, createBookDraft, getGoogleBookSearchUrl, lookupBookMetadata } from './catalogBookLookup.js';
import { prepareCatalogPhoto, readCatalogPhoto } from './catalogPhoto.js';

function CaptureCover({ onPhoto, onClose }) {
  const videoRef = useRef(null);
  const fileRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let stream;
    const open = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Gunakan tombol Ambil foto untuk membuka kamera perangkat.');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
        if (!active) { stream.getTracks().forEach(track => track.stop()); return; }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (active) setReady(true);
      } catch (err) {
        stream?.getTracks().forEach(track => track.stop());
        if (active) setError(err.name === 'NotAllowedError' ? 'Izinkan akses kamera, atau ambil foto melalui kamera perangkat.' : 'Kamera langsung tidak tersedia. Gunakan kamera perangkat di bawah.');
      }
    };
    open();
    const escape = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      active = false;
      stream?.getTracks().forEach(track => track.stop());
      document.removeEventListener('keydown', escape);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(blob => { if (blob) onPhoto(blob); }, 'image/jpeg', 0.95);
  };
  return <div className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="capture-title">
    <div className="w-full max-w-lg bg-white rounded-3xl overflow-hidden shadow-xl">
      <div className="flex items-center justify-between p-5"><div><h3 id="capture-title" className="font-bold text-slate-800">Foto sampul</h3><p className="text-xs text-slate-500 mt-1">Pastikan judul terlihat jelas dan cukup terang.</p></div><button type="button" autoFocus onClick={onClose} aria-label="Tutup kamera" className="p-2 rounded-lg hover:bg-slate-100"><X size={20}/></button></div>
      <div className="aspect-[4/3] bg-slate-950 relative"><video ref={videoRef} muted playsInline className="w-full h-full object-contain"/>{!ready && <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-white text-sm">{error || <LoaderCircle className="animate-spin"/>}</div>}</div>
      <div className="p-5 flex gap-3"><button type="button" onClick={capture} disabled={!ready} className="flex-1 rounded-xl bg-orange-600 text-white font-bold text-sm p-3 flex items-center justify-center gap-2 disabled:opacity-40"><Camera size={18}/> Foto sekarang</button><button type="button" onClick={() => fileRef.current?.click()} className="rounded-xl border border-slate-200 p-3 text-sm font-semibold">Kamera perangkat</button><input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { if (event.target.files?.[0]) onPhoto(event.target.files[0]); }}/></div>
    </div>
  </div>;
}

const fieldClass = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:bg-slate-50';

export default function CatalogEntryForm({ data, setData, user, editing, initialMode = 'manual', isSubmitting, uploadProgress, onSave, onCancel, onFileUpload }) {
  const [cameraOpen, setCameraOpen] = useState(initialMode === 'camera');
  const [phase, setPhase] = useState('idle');
  const [notice, setNotice] = useState('');
  const [provider, setProvider] = useState('');
  const [errors, setErrors] = useState({});
  const photoInputRef = useRef(null);
  const titleRef = useRef(null);
  const controllerRef = useRef(null);
  const debounceRef = useRef(null);
  const dataRef = useRef(data);
  const phaseRef = useRef('idle');
  const lastQueryRef = useRef('');
  const autoFieldsRef = useRef({});
  const mountedRef = useRef(true);
  dataRef.current = data;
  const busy = phase === 'photo' || phase === 'ocr' || phase === 'lookup';
  const changePhase = value => { phaseRef.current = value; setPhase(value); };
  const cancelProcessing = () => {
    clearTimeout(debounceRef.current);
    debounceRef.current = null;
    controllerRef.current?.abort();
    controllerRef.current = null;
  };
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; clearTimeout(debounceRef.current); controllerRef.current?.abort(); };
  }, []);

  const apply = (metadata, baseline) => {
    setData(previous => {
      const next = applyBookMetadata(previous, metadata, baseline);
      for (const key of Object.keys(metadata)) {
        if (next[key] && next[key] !== previous[key]) autoFieldsRef.current[key] = next[key];
      }
      lastQueryRef.current = `${next.title.trim()}|${next.isbn.trim()}`;
      return next;
    });
  };

  const searchMetadata = async (baseline, { draft, controller = new AbortController() } = {}) => {
    cancelProcessing();
    controllerRef.current = controller;
    const isbn = baseline.isbn || draft?.isbn || '';
    const title = baseline.title || draft?.title || '';
    lastQueryRef.current = `${title.trim()}|${isbn.trim()}`;
    changePhase('lookup');
    setNotice('Mencari jenis dan penerbit di internet…');
    setProvider('');
    try {
      const metadata = await lookupBookMetadata({ isbn, text: title, signal: controller.signal });
      if (controller.signal.aborted || !mountedRef.current) return;
      // A title or ISBN edited during a search invalidates that search.
      if (dataRef.current.title !== baseline.title || dataRef.current.isbn !== baseline.isbn) return;
      apply(metadata, baseline);
      setProvider(metadata.provider || '');
      changePhase(metadata.found ? 'done' : 'manual');
      setNotice(metadata.found ? 'Data yang cocok sudah diisi. Periksa hasil dan lengkapi kolom yang kosong.' : metadata.lookupUnavailable ? 'Pencarian internet belum tersedia. Data yang sudah terbaca tetap tersedia; lengkapi kolom yang kosong.' : 'Belum ada data yang cocok di internet. Lengkapi kolom yang kosong secara manual.');
    } catch {
      if (controller.signal.aborted || !mountedRef.current) return;
      changePhase('manual');
      setNotice('Pencarian belum berhasil. Lengkapi kolom yang kosong secara manual.');
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        if (phaseRef.current === 'lookup' && mountedRef.current) changePhase('idle');
      }
    }
  };

  const processPhoto = async file => {
    setCameraOpen(false);
    cancelProcessing();
    const controller = new AbortController();
    controllerRef.current = controller;
    const baseline = { ...dataRef.current };
    changePhase('photo');
    setErrors({});
    setProvider('');
    setNotice('Menyiapkan foto…');
    let coverUrl = '';
    try {
      const prepared = await prepareCatalogPhoto(file);
      if (controller.signal.aborted || !mountedRef.current) return;
      coverUrl = prepared.coverUrl;
      // Selecting a photo explicitly replaces the old cover, including on edit.
      setData(previous => ({ ...previous, coverUrl }));
      changePhase('ocr');
      setNotice('Membaca judul dari foto…');
      const ocr = await readCatalogPhoto(prepared.ocrImage, {
        signal: controller.signal,
        onProgress: event => {
          if (!controller.signal.aborted && mountedRef.current && event.status === 'recognizing text') setNotice(`Membaca teks ${Math.round(event.progress * 100)}%…`);
        },
      });
      if (controller.signal.aborted || !mountedRef.current) return;
      const draft = createBookDraft({ ...ocr, coverUrl });
      apply(draft, baseline);
      if (!draft.title && !draft.isbn) {
        changePhase('manual');
        setNotice('Judul belum terbaca. Foto tersimpan; coba foto ulang atau ketik judul secara manual.');
        return;
      }
      // OCR fills immediately; the lookup then only fills fields still empty.
      const afterOcr = applyBookMetadata({ ...baseline, coverUrl }, draft, { ...baseline, coverUrl });
      // Finish this photo operation before starting the cancellable lookup.
      controllerRef.current = null;
      await searchMetadata(afterOcr, { draft });
    } catch (error) {
      if (controller.signal.aborted || !mountedRef.current) return;
      changePhase('manual');
      setNotice(coverUrl ? 'Foto tersimpan, tetapi teks belum berhasil dibaca. Isi judul dan data lainnya secara manual.' : error.message);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  };

  // Automatically enrich a typed title or ISBN after the user pauses.
  const searchRef = useRef(searchMetadata);
  searchRef.current = searchMetadata;
  useEffect(() => {
    if (editing || isSubmitting || ['photo', 'ocr'].includes(phaseRef.current)) return;
    const title = data.title.trim();
    const isbn = data.isbn.trim();
    if (title.length < 4 && isbn.length < 10) return;
    const key = `${title}|${isbn}`;
    if (key === lastQueryRef.current) return;
    const timer = setTimeout(() => {
      debounceRef.current = null;
      if (!['photo', 'ocr'].includes(phaseRef.current)) searchRef.current({ ...dataRef.current });
    }, 1100);
    debounceRef.current = timer;
    return () => clearTimeout(timer);
  }, [data.title, data.isbn, editing, isSubmitting]);

  const changeField = (field, value) => {
    delete autoFieldsRef.current[field];
    setErrors(previous => ({ ...previous, [field]: '' }));
    if (field === 'title' || field === 'isbn') {
      cancelProcessing();
      lastQueryRef.current = '';
      changePhase('idle');
      setNotice('');
      setProvider('');
      // Remove only old automatic metadata when the book identity changes.
      const automatic = { ...autoFieldsRef.current };
      autoFieldsRef.current = {};
      setData(previous => {
        const next = { ...previous, [field]: value };
        for (const key of ['source', 'category', 'webLink', 'desc', 'coverUrl', field === 'title' ? 'isbn' : 'title']) {
          if (automatic[key] && previous[key] === automatic[key]) next[key] = '';
        }
        return next;
      });
    } else setData(previous => ({ ...previous, [field]: value }));
  };

  const save = event => {
    event.preventDefault();
    const missing = {};
    if (!data.title.trim()) missing.title = 'Isi judul item.';
    if (!CATALOG_CATEGORIES.includes(data.category)) missing.category = 'Pilih jenis item.';
    if (!data.source.trim()) missing.source = 'Isi penerbit, vendor, atau sumber item.';
    setErrors(missing);
    if (Object.keys(missing).length) {
      document.getElementById(`catalog-${Object.keys(missing)[0]}`)?.focus();
      return;
    }
    cancelProcessing();
    onSave();
  };
  const label = (field, text) => <label htmlFor={`catalog-${field}`} className="block text-xs font-semibold text-slate-600 mb-2">{text} <span className="text-orange-600">*</span></label>;
  const errorText = field => errors[field] && <p id={`catalog-${field}-error`} className="text-xs text-red-600 mt-1.5">{errors[field]}</p>;
  const googleUrl = getGoogleBookSearchUrl({ isbn: data.isbn, text: data.title });
  const closeCamera = React.useCallback(() => setCameraOpen(false), []);

  return <div className="max-w-4xl mx-auto space-y-5 animation-fade-in">
    {cameraOpen && <CaptureCover onPhoto={processPhoto} onClose={closeCamera}/>}
    <div className="flex items-center gap-3"><button type="button" onClick={onCancel} disabled={isSubmitting} aria-label="Kembali ke katalog" className="p-2.5 bg-white border border-slate-200 rounded-xl text-slate-500 hover:text-slate-800"><ArrowLeft size={19}/></button><div><h2 className="text-xl font-bold text-slate-800">{editing ? 'Edit katalog' : 'Tambah katalog'}</h2><p className="text-xs text-slate-500 mt-1">Foto sampul, periksa hasil, lalu simpan.</p></div></div>
    <form onSubmit={save} noValidate className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
      <fieldset disabled={isSubmitting} className="min-w-0">
        <div className="p-5 sm:p-7 space-y-6">
          <div className="flex flex-col sm:flex-row gap-5 sm:items-center rounded-2xl bg-orange-50/70 border border-orange-100 p-4 sm:p-5">
            <div className="flex gap-4 sm:contents"><div className="w-24 h-32 sm:w-28 sm:h-36 shrink-0 rounded-xl bg-white border border-orange-100 flex items-center justify-center overflow-hidden relative group">{data.coverUrl ? <><img src={data.coverUrl} alt="Sampul katalog" className="w-full h-full object-contain"/><button type="button" onClick={() => changeField('coverUrl', '')} disabled={busy} aria-label="Hapus gambar sampul" className="absolute bottom-1.5 right-1.5 bg-white/95 border border-slate-200 rounded-lg p-1.5 text-slate-500 hover:text-red-600"><Trash2 size={14}/></button></> : <BookOpen size={32} className="text-orange-200"/>}</div><div className="sm:hidden self-center"><h3 className="font-bold text-slate-800">Mulai dari sampul</h3><p className="text-xs text-slate-500 mt-2 leading-relaxed">Judul dibaca dari foto. Jenis dan sumber dilengkapi otomatis.</p></div></div>
            <div className="flex-1 min-w-0"><div className="hidden sm:block"><h3 className="font-bold text-slate-800">Mulai dari sampul</h3><p className="text-xs text-slate-500 mt-1.5 leading-relaxed">Judul dibaca dari foto. Jenis dan sumber dilengkapi otomatis.</p></div><div className="flex flex-wrap gap-2 sm:mt-4"><button type="button" onClick={() => setCameraOpen(true)} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50"><Camera size={17}/> Ambil foto</button><button type="button" onClick={() => photoInputRef.current?.click()} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl border border-orange-200 bg-white px-4 py-2.5 text-xs font-semibold text-orange-700 hover:bg-orange-50 disabled:opacity-50"><ImagePlus size={17}/> Unggah foto</button><input ref={photoInputRef} type="file" accept="image/*" className="hidden" aria-label="Unggah foto sampul" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) processPhoto(file); }}/></div><p className="text-[11px] text-slate-400 mt-3">Bisa juga langsung isi judul di bawah.</p></div>
          </div>

          {notice && <div role="status" aria-live="polite" className={`rounded-xl p-3.5 flex gap-2.5 text-xs leading-relaxed ${busy ? 'bg-orange-50 text-orange-800' : phase === 'done' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-600'}`}>{busy ? <LoaderCircle size={17} className="animate-spin shrink-0 mt-0.5"/> : phase === 'done' ? <Check size={17} className="shrink-0 mt-0.5"/> : <AlertCircle size={17} className="shrink-0 mt-0.5"/>}<div className="flex-1"><p>{notice}</p>{provider && <p className="text-[10px] opacity-75 mt-1">Referensi: {provider}</p>}{!busy && phase === 'manual' && googleUrl && <a href={googleUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 mt-2 font-semibold underline underline-offset-2">Cari referensi di Google <ExternalLink size={11}/></a>}</div>{busy && <button type="button" onClick={() => { cancelProcessing(); changePhase('manual'); setNotice('Proses dihentikan. Lengkapi data secara manual.'); }} className="text-[11px] self-start font-semibold underline">Hentikan</button>}</div>}

          <div>{label('title', 'Judul / nama item')}<div className="flex gap-2"><input ref={titleRef} autoFocus={initialMode === 'search'} id="catalog-title" value={data.title} onChange={event => changeField('title', event.target.value)} placeholder="Hasil foto atau ketik judul di sini" aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'catalog-title-error' : undefined} className={`${fieldClass} min-w-0 flex-1 ${errors.title ? 'border-red-400' : ''}`}/><button type="button" onClick={() => searchMetadata({ ...dataRef.current })} disabled={busy || (!data.title.trim() && !data.isbn.trim())} className="shrink-0 px-3 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-2 text-xs font-semibold" aria-label="Cari data otomatis"><Search size={17}/><span className="hidden sm:inline">Cari otomatis</span></button></div>{errorText('title')}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5"><div>{label('category', 'Jenis')}<select id="catalog-category" value={data.category} onChange={event => changeField('category', event.target.value)} aria-invalid={Boolean(errors.category)} aria-describedby={errors.category ? 'catalog-category-error' : undefined} className={`${fieldClass} ${errors.category ? 'border-red-400' : ''}`}><option value="">Pilih jenis item</option>{CATALOG_CATEGORIES.map(category => <option key={category}>{category}</option>)}</select>{errorText('category')}</div><div>{label('source', 'Sumber / penerbit')}<input id="catalog-source" value={data.source} onChange={event => changeField('source', event.target.value)} placeholder="Penerbit, vendor, atau sumber" aria-invalid={Boolean(errors.source)} aria-describedby={errors.source ? 'catalog-source-error' : undefined} className={`${fieldClass} ${errors.source ? 'border-red-400' : ''}`}/>{errorText('source')}</div></div>
          <p className="text-[11px] text-slate-400">Kolom bertanda <span className="text-orange-600">*</span> wajib diisi. Data yang tidak dikenali tetap kosong.</p>

          <details className="border-t border-slate-100 pt-4 group" open={editing || undefined}><summary className="list-none cursor-pointer flex items-center justify-between text-xs font-semibold text-slate-600 py-1">Detail tambahan <span className="flex items-center gap-2 text-slate-400 font-normal">Opsional <ChevronDown size={16} className="group-open:rotate-180 transition-transform"/></span></summary>
            <div className="pt-5 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5"><div><label htmlFor="catalog-isbn" className="block text-xs font-semibold text-slate-600 mb-2">ISBN</label><input id="catalog-isbn" value={data.isbn} onChange={event => changeField('isbn', event.target.value)} placeholder="Terisi jika terbaca atau ditemukan" className={`${fieldClass} font-mono`}/></div><div><label htmlFor="catalog-date" className="block text-xs font-semibold text-slate-600 mb-2">Tanggal</label><input id="catalog-date" type="date" value={data.date} onChange={event => changeField('date', event.target.value)} className={fieldClass}/></div></div>
              <div><p className="text-xs font-semibold text-slate-600 mb-2">Kelengkapan</p><div className="flex flex-wrap gap-2">{['Fisik', 'Digital', 'Pricelist', 'Sampel'].map(tag => <button type="button" key={tag} aria-pressed={data.tags.includes(tag)} onClick={() => changeField('tags', data.tags.includes(tag) ? data.tags.filter(value => value !== tag) : [...data.tags, tag])} className={`rounded-lg px-3 py-2 text-xs border ${data.tags.includes(tag) ? 'bg-slate-800 border-slate-800 text-white' : 'border-slate-200 text-slate-600'}`}>{tag}</button>)}</div></div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5"><div><label htmlFor="catalog-webLink" className="block text-xs font-semibold text-slate-600 mb-2">Website / referensi</label><input id="catalog-webLink" value={data.webLink} onChange={event => changeField('webLink', event.target.value)} placeholder="https://…" className={fieldClass}/></div><div><label htmlFor="catalog-fileLink" className="block text-xs font-semibold text-slate-600 mb-2">Tautan file digital</label><input id="catalog-fileLink" value={data.fileLink} onChange={event => changeField('fileLink', event.target.value)} placeholder="Tautan Google Drive atau dokumen" className={fieldClass}/></div></div>
              <label className="flex items-center gap-3 p-4 rounded-xl border border-dashed border-slate-300 cursor-pointer hover:bg-slate-50"><Upload size={20} className="text-orange-500 shrink-0"/><span className="min-w-0"><span className="block text-xs font-semibold text-slate-700 truncate">{data.fileName || 'Lampirkan PDF / dokumen'}</span><span className="block text-[11px] text-slate-400 mt-1">Disimpan ke Google Drive saat katalog disimpan.</span></span><input type="file" accept=".pdf,.doc,.docx" onChange={onFileUpload} className="hidden"/></label>
              <div><label htmlFor="catalog-desc" className="block text-xs font-semibold text-slate-600 mb-2">Keterangan</label><textarea id="catalog-desc" rows={3} value={data.desc} onChange={event => changeField('desc', event.target.value)} className={`${fieldClass} resize-y`}/></div>
              <p className="text-[11px] text-slate-400">Diinput oleh {user.name}</p>
            </div>
          </details>
        </div>
        <div className="border-t border-slate-100 px-5 sm:px-7 py-4 bg-slate-50/50 flex flex-wrap items-center justify-end gap-3">{isSubmitting && <div className="w-full sm:flex-1 sm:w-auto"><p role="status" className="text-xs text-orange-700 mb-1.5">Menyimpan… {uploadProgress}%</p><div className="h-1.5 bg-orange-100 rounded-full overflow-hidden"><div className="h-full bg-orange-500 transition-all" style={{ width: `${uploadProgress}%` }}/></div></div>}<button type="button" onClick={onCancel} className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100">Batal</button><button type="submit" disabled={busy} className="px-5 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold disabled:opacity-50">{isSubmitting ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Simpan katalog'}</button></div>
      </fieldset>
    </form>
  </div>;
}

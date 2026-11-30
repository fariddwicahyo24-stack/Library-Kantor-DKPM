// Keep the stored cover comfortably below Firestore's document size limit.
export const prepareCatalogPhoto = async file => {
  if (!file || (file.type && !file.type.startsWith('image/'))) throw new Error('Pilih file gambar JPG, PNG, atau WebP.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Foto terlalu besar. Pilih foto di bawah 20 MB.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Foto tidak dapat dibuka. Gunakan gambar JPG, PNG, atau WebP.'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    const draw = maxSize => {
      const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    draw(2200);
    const ocrImage = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
    draw(720);
    let coverUrl = canvas.toDataURL('image/jpeg', 0.76);
    if (coverUrl.length > 180000) { draw(480); coverUrl = canvas.toDataURL('image/jpeg', 0.55); }
    if (!ocrImage || coverUrl.length > 180000) throw new Error('Foto gagal diproses. Coba foto yang lebih kecil.');
    return { ocrImage, coverUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
};

export const readCatalogPhoto = async (image, { onProgress = () => {}, signal } = {}) => {
  const { createWorker, PSM } = await import('tesseract.js');
  if (signal?.aborted) throw new DOMException('Pemindaian dibatalkan', 'AbortError');
  let worker;
  let stopped = false;
  let termination;
  const terminate = () => {
    if (worker && !termination) termination = worker.terminate().catch(() => {});
    return termination;
  };
  let rejectAbort;
  const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
  const abort = () => {
    stopped = true;
    rejectAbort(new DOMException('Pemindaian dibatalkan', 'AbortError'));
    terminate();
  };
  const timeout = setTimeout(abort, 60000);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const job = (async () => {
      // Indonesian and English covers; layout output is explicitly enabled in Tesseract 6.
      try {
        worker = await createWorker(['ind', 'eng'], 1, { logger: event => onProgress(event) });
        if (stopped || signal?.aborted) throw new DOMException('Pemindaian dibatalkan', 'AbortError');
        await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
        const { data } = await worker.recognize(image, { rotateAuto: true }, { text: true, blocks: true });
        const lines = (data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []));
        return { text: data.text || '', lines };
      } finally {
        await terminate();
      }
    })();
    return await Promise.race([job, cancelled]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    await terminate();
  }
};

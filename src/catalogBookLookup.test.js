import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBookMetadata, createBookDraft, extractIsbn, extractSearchText, getGoogleBookSearchUrl, isValidIsbn, lookupBookMetadata, normalizeIsbn, detectCatalogCategory, titleMatchScore } from './catalogBookLookup.js';

test('normalizes and validates ISBN-10 and ISBN-13', () => {
  assert.equal(normalizeIsbn('978-0-306-40615-7'), '9780306406157');
  assert.equal(isValidIsbn('978-0-306-40615-7'), true);
  assert.equal(isValidIsbn('0-306-40615-2'), true);
  assert.equal(isValidIsbn('9780306406158'), false);
});

test('extracts a valid ISBN from noisy OCR text', () => {
  assert.equal(extractIsbn('Penerbit Contoh\nISBN: 978-0-306-40615-7\nCetakan 2024'), '9780306406157');
});

test('builds a useful title query when ISBN is absent', () => {
  assert.equal(extractSearchText('Penerbit Contoh\nDESAIN PRODUK\nPanduan Praktis\nISBN tidak terbaca'), 'DESAIN PRODUK Panduan Praktis');
});

test('maps Google Books metadata to catalog fields', async () => {
  const fetchFn = async () => ({
    ok: true,
    json: async () => ({ items: [{ volumeInfo: {
      title: 'Buku Uji', authors: ['A. Penulis'], publisher: 'Penerbit DKPM', publishedDate: '2025',
      industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }], infoLink: 'https://example.test/book',
    } }] }),
  });
  const result = await lookupBookMetadata({ isbn: '9780306406157', fetchFn });
  assert.equal(result.title, 'Buku Uji');
  assert.equal(result.source, 'Penerbit DKPM');
  assert.equal(result.isbn, '9780306406157');
  assert.match(result.desc, /A\. Penulis/);
});

test('lookup bypasses caches and tries Open Library after an empty Google response', async () => {
  const requests = [];
  const fetchFn = async (url, options) => {
    requests.push({ url: new URL(url), options });
    return { ok: true, json: async () => ({ totalItems: 0 }) };
  };
  const result = await lookupBookMetadata({ text: '9780306406157', fetchFn });
  assert.deepEqual(requests.map(request => request.url.hostname), ['www.googleapis.com', 'openlibrary.org']);
  assert.equal(requests[0].url.searchParams.get('q'), 'isbn:9780306406157');
  for (const { options } of requests) {
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.equal(result.found, false);
  assert.equal(result.isbn, '9780306406157');
  assert.equal(result.title, '');
  assert.equal(result.source, '');
});

test('empty results retain OCR evidence without guessing a type or publisher', async () => {
  const queries = [];
  const fetchFn = async url => {
    queries.push(new URL(url));
    return { ok: true, json: async () => ({}) };
  };
  const result = await lookupBookMetadata({ text: 'DESAIN PRODUK', fetchFn });
  assert.deepEqual(queries.filter(url => url.hostname === 'www.googleapis.com').map(url => url.searchParams.get('q')), ['intitle:DESAIN PRODUK', 'DESAIN PRODUK']);
  assert.equal(queries.at(-1).hostname, 'openlibrary.org');
  assert.equal(result.title, 'DESAIN PRODUK');
  assert.equal(result.isbn, '');
  assert.equal(result.category, '');
  assert.equal(result.source, '');
  assert.equal(result.found, false);
  assert.equal(result.lookupUnavailable, false);
});

test('title search broadens the Google query when the title-only query has no results', async () => {
  const queries = [];
  const fetchFn = async url => {
    queries.push(new URL(url).searchParams.get('q'));
    return { ok: true, json: async () => queries.length === 1 ? {} : ({ items: [{ volumeInfo: { title: 'Panduan Desain' } }] }) };
  };
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn });
  assert.deepEqual(queries, ['intitle:Panduan Desain', 'Panduan Desain']);
  assert.equal(result.found, true);
  assert.equal(result.provider, 'Google Books');
});

test('both providers unavailable retain a usable draft and report an outage', async () => {
  const requests = [];
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn: async url => {
    requests.push(new URL(url).hostname);
    return { ok: false, status: 429 };
  } });
  assert.deepEqual(requests, ['www.googleapis.com', 'openlibrary.org']);
  assert.equal(result.lookupUnavailable, true);
  assert.equal(result.title, 'Panduan Desain');
  assert.equal(result.category, '');
});

test('manual continuation preserves the selected type and existing form fields', () => {
  const previous = { title: '', category: 'Katalog Produk', source: '', tags: ['Digital'], fileLink: 'https://example.test/file', desc: 'Catatan sendiri' };
  const draft = createBookDraft({ text: 'Judul dari Sampul' });
  const merged = applyBookMetadata(previous, draft);
  assert.equal(merged.title, 'Judul dari Sampul');
  assert.equal(merged.category, 'Katalog Produk');
  assert.equal(merged.source, '');
  assert.deepEqual(merged.tags, ['Digital']);
  assert.equal(merged.desc, 'Catatan sendiri');
  assert.equal(merged.fileLink, previous.fileLink);
});

test('Google web search links safely encode a title or ISBN', () => {
  const url = getGoogleBookSearchUrl({ text: 'Desain & Arsitektur' });
  assert.equal(new URL(url).origin, 'https://www.google.com');
  assert.equal(new URL(url).searchParams.get('q'), 'Desain & Arsitektur buku');
  assert.equal(new URL(getGoogleBookSearchUrl({ text: '9780306406157' })).searchParams.get('q'), '9780306406157 buku');
  assert.equal(getGoogleBookSearchUrl(), '');
});

test('a title fallback cannot mix another edition with the scanned ISBN', async () => {
  let requests = 0;
  const result = await lookupBookMetadata({ isbn: '9780306406157', text: 'Panduan Desain', fetchFn: async () => {
    requests += 1;
    return { ok: true, json: async () => requests === 1 ? {} : ({ items: [{ volumeInfo: { title: 'Panduan Desain', authors: ['Penulis'] } }] }) };
  } });
  assert.equal(result.found, false);
  assert.equal(result.isbn, '9780306406157');
  assert.equal(result.source, '');
});

test('unknown OCR type stays blank while explicit publication labels are recognized', () => {
  assert.equal(createBookDraft({ text: 'DESAIN INTERIOR MODERN' }).category, '');
  assert.equal(detectCatalogCategory('Cara Membuat Brosur'), '');
  assert.equal(createBookDraft({ text: 'KATALOG PRODUK\nEdisi 2026' }).category, 'Katalog Produk');
  assert.equal(createBookDraft({ text: 'Ruang Hidup\nJenis: Majalah' }).category, 'Majalah');
  assert.equal(createBookDraft({ text: 'Ruang Hidup\nPenerbit: Gramedia Pustaka Utama' }).source, 'Gramedia Pustaka Utama');
  assert.equal(createBookDraft({ text: 'Ruang Hidup\nNama Tidak Dikenal' }).source, '');
});

test('title extraction prioritizes readable large cover text over the author', () => {
  const line = (text, y, height, confidence = 90) => ({ text, confidence, bbox: { x0: 0, x1: 400, y0: y, y1: y + height } });
  const lines = [line('Nama Penulis', 10, 15), line('DESAIN', 80, 60), line('INTERIOR', 150, 60), line('Penerbit Contoh', 400, 14)];
  assert.equal(extractSearchText('Nama Penulis\nDESAIN\nINTERIOR\nPenerbit Contoh', lines), 'DESAIN INTERIOR');
  assert.equal(extractSearchText('Teks meragukan', [line('Teks meragukan', 0, 40, 20)]), '');
});

test('invalid ISBNs and non-book EAN codes cannot classify an item as a book', () => {
  assert.equal(isValidIsbn('4006381333931'), false);
  assert.equal(isValidIsbn('X306406152'), false);
  assert.equal(createBookDraft({ isbn: '9780306406158' }).isbn, '');
  assert.equal(createBookDraft({ isbn: '9780306406158' }).category, '');
});

test('a matching result is selected instead of the first unrelated Google book', async () => {
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn: async () => ({ ok: true, json: async () => ({ items: [
    { volumeInfo: { title: 'Panduan Memasak', publisher: 'Salah', printType: 'BOOK' } },
    { volumeInfo: { title: 'Panduan Desain', publisher: 'Benar', printType: 'BOOK' } },
  ] }) }) });
  assert.equal(result.source, 'Benar');
  assert.equal(result.category, 'Buku');
});

test('plausible but ambiguous results stay unfilled', async () => {
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn: async () => ({ ok: true, json: async () => ({ items: [
    { volumeInfo: { title: 'Panduan Desain Rumah', publisher: 'A', printType: 'BOOK' } },
    { volumeInfo: { title: 'Panduan Desain Kantor', publisher: 'B', printType: 'BOOK' } },
  ] }) }) });
  assert.equal(result.found, false);
  assert.equal(result.source, '');
  assert.equal(result.category, '');
  assert.equal(titleMatchScore('Panduan Desain', 'Cara Memasak'), 0);
  assert.equal(titleMatchScore('The Design of Everyday Things', 'Summary: The Design of Everyday Things'), 0);
});

test('Open Library supplies an ISBN edition when Google is rate limited', async () => {
  const requests = [];
  const result = await lookupBookMetadata({ isbn: '9780306406157', fetchFn: async url => {
    requests.push(new URL(url));
    if (new URL(url).hostname === 'www.googleapis.com') return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ 'ISBN:9780306406157': { title: 'Buku Terdaftar', publishers: [{ name: 'Penerbit Alternatif' }], cover: { medium: 'http://covers.openlibrary.org/b/id/123-M.jpg' } } }) };
  } });
  assert.equal(requests.length, 2);
  assert.equal(result.source, 'Penerbit Alternatif');
  assert.equal(result.category, 'Buku');
  assert.equal(result.provider, 'Open Library');
  assert.equal(result.coverUrl, 'https://covers.openlibrary.org/b/id/123-M.jpg');
});

test('Open Library title results get their publisher from an actual edition', async () => {
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn: async url => {
    if (url.includes('googleapis')) return { ok: true, json: async () => ({}) };
    if (url.includes('/search.json')) return { ok: true, json: async () => ({ docs: [{ title: 'Panduan Desain', key: '/works/OL10W', edition_key: ['OL42M'], author_name: ['Penulis Uji'] }] }) };
    return { ok: true, json: async () => ({ title: 'Panduan Desain', key: '/books/OL42M', publishers: ['Penerbit Edisi'], isbn_13: ['9780306406157'] }) };
  } });
  assert.equal(result.provider, 'Open Library');
  assert.equal(result.source, 'Penerbit Edisi');
  assert.equal(result.webLink, 'https://openlibrary.org/books/OL42M');
});

test('Open Library matches an edition even if the work has a different canonical title', async () => {
  const result = await lookupBookMetadata({ text: 'The Design of Everyday Things', fetchFn: async url => {
    if (url.includes('googleapis')) return { ok: true, json: async () => ({}) };
    if (url.includes('/search.json')) return { ok: true, json: async () => ({ docs: [
      { title: 'The Psychology of Everyday Things', key: '/works/OL1879162W', editions: { docs: [{ title: 'The Design of Everyday Things', key: '/books/OL25726927M' }] } },
      { title: 'Summary: The Design of Everyday Things', key: '/works/OL20W' },
    ] }) };
    return { ok: true, json: async () => ({ title: 'The Design of Everyday Things', key: '/books/OL25726927M', publishers: ['Basic Books'] }) };
  } });
  assert.equal(result.title, 'The Design of Everyday Things');
  assert.equal(result.source, 'Basic Books');
  assert.equal(result.webLink, 'https://openlibrary.org/books/OL25726927M');
});

test('missing publisher metadata remains blank even for a matching title', async () => {
  const result = await lookupBookMetadata({ text: 'Panduan Desain', fetchFn: async url => ({ ok: true, json: async () => url.includes('googleapis') ? ({ items: [{ volumeInfo: { title: 'Panduan Desain', printType: 'BOOK' } }] }) : ({}) }) });
  assert.equal(result.found, true);
  assert.equal(result.source, '');
});

test('automatic updates preserve manual edits, notes, and the selected cover', () => {
  const baseline = { title: '', source: '', category: '', coverUrl: 'data:image/jpeg;base64,photo', isbn: '', desc: 'Catatan saya' };
  const current = { ...baseline, source: 'Vendor manual' };
  const result = applyBookMetadata(current, { title: 'Judul Buku', source: 'Internet', category: 'Buku', coverUrl: 'https://example.com/cover.jpg', desc: 'Deskripsi internet', found: true }, baseline);
  assert.equal(result.title, 'Judul Buku');
  assert.equal(result.source, 'Vendor manual');
  assert.equal(result.coverUrl, baseline.coverUrl);
  assert.equal(result.desc, baseline.desc);
});

test('an ISBN typed as the query is replaced with the actual matching book title', () => {
  const result = applyBookMetadata({ title: '9780306406157', isbn: '' }, { title: 'Judul Asli', isbn: '9780306406157', found: true });
  assert.equal(result.title, 'Judul Asli');
});

test('cancelled searches never start a fallback request', async () => {
  const controller = new AbortController();
  const requests = [];
  await assert.rejects(lookupBookMetadata({ text: 'Panduan Desain', signal: controller.signal, fetchFn: async url => {
    requests.push(url);
    controller.abort();
    throw new DOMException('Cancelled', 'AbortError');
  } }), /Cancelled/);
  assert.equal(requests.length, 1);
});

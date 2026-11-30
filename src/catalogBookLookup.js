const ISBN_LABEL_PATTERN = /(?:ISBN(?:-1[03])?\s*[:#]?\s*)?((?:97[89][\s.-]?)?\d[\d\s.-]{8,16}[\dXx])/gi;
export const CATALOG_CATEGORIES = ['Buku', 'Majalah', 'Brosur', 'Katalog Produk', 'Lainnya'];
export const normalizeIsbn = (value = '') => String(value).replace(/[^0-9X]/gi, '').toUpperCase();

export const isValidIsbn = (value) => {
  const isbn = normalizeIsbn(value);
  if (/^97[89]\d{10}$/.test(isbn)) {
    const sum = [...isbn.slice(0, 12)].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
    return (10 - sum % 10) % 10 === Number(isbn[12]);
  }
  if (/^\d{9}[\dX]$/.test(isbn)) {
    return [...isbn].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0) % 11 === 0;
  }
  return false;
};

const isbn13 = value => {
  const isbn = normalizeIsbn(value);
  if (isbn.length !== 10) return isbn;
  const prefix = `978${isbn.slice(0, 9)}`;
  const sum = [...prefix].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0);
  return `${prefix}${(10 - sum % 10) % 10}`;
};

export const extractIsbn = (text = '') => {
  for (const match of text.matchAll(ISBN_LABEL_PATTERN)) {
    if (isValidIsbn(match[1])) return normalizeIsbn(match[1]);
  }
  return '';
};

const cleanLine = line => line.replace(/[^\p{L}\p{N}\s:'&.,-]/gu, ' ').replace(/\s+/g, ' ').trim();
const isTitleLine = line => line.length >= 3 && line.length <= 140 && /\p{L}{2}/u.test(line)
  && !/^(isbn|issn|penerbit|publisher|published by|copyright|hak cipta|dicetak|printed|www\.|http|edisi\b|edition\b|cetakan|penulis|oleh\b|author|vendor|sumber|jenis\b|tipe\b|kategori\b|halaman|pages?\b)/i.test(line);

export const extractSearchText = (text = '', lines = []) => {
  // Cover titles usually use larger type; exclude the smaller author and imprint.
  const candidates = lines.map(line => ({ ...line, text: cleanLine(line.text || '') }))
    .filter(line => line.confidence >= 55 && isTitleLine(line.text) && line.bbox);
  if (lines.length && !candidates.length) return '';
  if (candidates.length) {
    const height = line => line.bbox.y1 - line.bbox.y0;
    const biggest = candidates.reduce((best, line) => height(line) > height(best) ? line : best);
    return candidates.filter(line => height(line) >= height(biggest) * 0.68
      && Math.abs(line.bbox.y0 - biggest.bbox.y0) < height(biggest) * 5)
      .sort((a, b) => a.bbox.y0 - b.bbox.y0).slice(0, 3).map(line => line.text).join(' ').slice(0, 180);
  }
  return text.split(/\r?\n/).map(cleanLine).filter(isTitleLine).slice(0, 3).join(' ').slice(0, 180);
};

export const detectCatalogCategory = (text = '') => {
  const labels = text.split(/\r?\n/).map(line => line.trim().replace(/^(jenis|tipe|kategori)\s*[:：-]\s*/i, ''));
  if (labels.some(line => /^(katalog(?:\s+produk)?|product\s+catalo(?:g|gue)|catalo(?:g|gue))\b/i.test(line))) return 'Katalog Produk';
  if (labels.some(line => /^(majalah|magazine|journal|jurnal)\b/i.test(line))) return 'Majalah';
  if (labels.some(line => /^(brosur|brochure|pamphlet|leaflet)\b/i.test(line))) return 'Brosur';
  if (labels.some(line => /^(buku|textbook|handbook)\b/i.test(line))) return 'Buku';
  return '';
};

export const createBookDraft = ({ isbn = '', text = '', lines = [], coverUrl = '' } = {}) => {
  const validIsbn = isValidIsbn(isbn) ? normalizeIsbn(isbn) : extractIsbn(text);
  const publisher = text.match(/^(?:penerbit|publisher|published by|vendor|sumber)\s*[:：-]?\s+([^\r\n]{2,100})/im)?.[1]?.trim() || '';
  return {
    title: extractSearchText(text, lines), isbn: validIsbn,
    category: detectCatalogCategory(text) || (validIsbn ? 'Buku' : ''),
    source: publisher, coverUrl, found: false,
  };
};

export const getGoogleBookSearchUrl = ({ isbn = '', text = '' } = {}) => {
  const draft = createBookDraft({ isbn, text });
  const term = draft.isbn || draft.title;
  return term ? `https://www.google.com/search?q=${encodeURIComponent(`${term} buku`)}` : '';
};

// Fill empty fields only. Preserve user edits made while a request was running.
export const applyBookMetadata = (previous, metadata, baseline = previous) => {
  const updates = {};
  for (const field of ['title', 'source', 'isbn', 'category', 'webLink', 'desc', 'coverUrl']) {
    const titleWasIsbn = field === 'title' && metadata.found && isValidIsbn(baseline.title) && isbn13(baseline.title) === isbn13(metadata.isbn);
    if (metadata[field] && (!baseline[field] || titleWasIsbn) && previous[field] === baseline[field]) updates[field] = metadata[field];
  }
  return { ...previous, ...updates };
};

const normalizeTitle = text => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const editDistance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};

export const titleMatchScore = (query, title) => {
  const normalizedQuery = normalizeTitle(query);
  const normalizedTitle = normalizeTitle(title);
  if (!normalizedQuery || !normalizedTitle) return 0;
  if (normalizedQuery === normalizedTitle) return 1;
  // Summaries and study guides are separate publications even when they repeat the full title.
  const derivative = /\b(summary|summaries|ringkasan|study guide|workbook|analysis of|review of)\b/;
  if (derivative.test(normalizedTitle) && !derivative.test(normalizedQuery)) return 0;
  const words = value => [...new Set(value.split(' ').filter(word => word.length > 1))];
  const queryWords = words(normalizedQuery);
  const titleWords = words(normalizedTitle);
  if (queryWords.length < 2) return 0;
  const remaining = [...titleWords];
  let matched = 0;
  for (const word of queryWords) {
    const index = remaining.findIndex(other => word === other || (word.length >= 5 && other.length >= 5 && editDistance(word, other) <= Math.floor(Math.max(word.length, other.length) * 0.18)));
    if (index >= 0) { matched += 1; remaining.splice(index, 1); }
  }
  return matched >= 2 ? 2 * matched / (queryWords.length + titleWords.length) : 0;
};

const selectMatch = (items, { isbn = '', title = '' }) => {
  if (isbn) return items.find(item => item.identifiers.some(value => isValidIsbn(value) && isbn13(value) === isbn13(isbn)));
  const ranked = items.map(item => ({ item, score: titleMatchScore(title, item.title) })).sort((a, b) => b.score - a.score);
  if (!ranked[0] || ranked[0].score < 0.72) return undefined;
  if (ranked[1] && ranked[0].score - ranked[1].score < 0.08 && normalizeTitle(ranked[0].item.title) !== normalizeTitle(ranked[1].item.title)) return undefined;
  return ranked[0].item;
};

const safeUrl = value => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.href.replace(/^http:/, 'https:') : '';
  } catch { return ''; }
};

const fromGoogleBook = item => {
  const info = item?.volumeInfo || {};
  const identifiers = (info.industryIdentifiers || []).map(identifier => normalizeIsbn(identifier.identifier));
  return {
    title: info.title || '', source: info.publisher || '',
    isbn: identifiers.find(value => value.length === 13 && isValidIsbn(value)) || identifiers.find(isValidIsbn) || '',
    identifiers, category: info.printType === 'MAGAZINE' ? 'Majalah' : info.printType === 'BOOK' || identifiers.some(isValidIsbn) ? 'Buku' : detectCatalogCategory(info.title),
    webLink: safeUrl(info.infoLink || info.previewLink),
    desc: [info.authors?.length ? `Penulis: ${info.authors.join(', ')}` : '', info.publishedDate ? `Terbit: ${info.publishedDate}` : ''].filter(Boolean).join(' · '),
    coverUrl: safeUrl(info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail), provider: 'Google Books', found: true,
  };
};

const getJson = async (url, fetchFn, signal) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) throw new DOMException('Pencarian dibatalkan', 'AbortError');
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 5500);
  try {
    const response = await fetchFn(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`Pencarian tidak tersedia (${response.status}).`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
};

const fromOpenLibrary = (info, { isbn = '', authors = [], coverId } = {}) => {
  const identifiers = [...(info.identifiers?.isbn_13 || []), ...(info.identifiers?.isbn_10 || []), ...(info.isbn_13 || []), ...(info.isbn_10 || [])];
  if (isbn) identifiers.push(isbn);
  const publisher = info.publishers?.[0];
  return {
    title: info.title || '', source: typeof publisher === 'string' ? publisher : publisher?.name || '',
    isbn: isbn || identifiers.find(isValidIsbn) || '', identifiers, category: 'Buku',
    webLink: safeUrl(info.url || (info.key ? `https://openlibrary.org${info.key}` : '')),
    desc: (info.authors?.[0]?.name ? `Penulis: ${info.authors.map(author => author.name).join(', ')}` : authors.length ? `Penulis: ${authors.join(', ')}` : ''),
    coverUrl: safeUrl(info.cover?.medium || (coverId ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg` : '')),
    provider: 'Open Library', found: true,
  };
};

export const lookupBookMetadata = async ({ isbn = '', text = '', fetchFn = fetch, signal } = {}) => {
  const draft = createBookDraft({ isbn, text });
  if (!draft.isbn && !draft.title) return draft;
  const googleBooksKey = import.meta.env?.VITE_GOOGLE_BOOKS_API_KEY?.trim();
  const keyParameter = googleBooksKey ? `&key=${encodeURIComponent(googleBooksKey)}` : '';
  let failures = 0;
  let successfulRequests = 0;
  let match;
  const request = async url => {
    try {
      const data = await getJson(url, fetchFn, signal);
      successfulRequests += 1;
      return data;
    } catch (error) {
      if (signal?.aborted) throw error;
      failures += 1;
      return null;
    }
  };
  const queries = [
    ...(draft.isbn ? [`isbn:${draft.isbn}`] : []),
    ...(draft.title ? [`intitle:${draft.title}`, draft.title] : []),
  ];
  for (const query of queries) {
    const data = await request(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5${keyParameter}`);
    if (!data) break;
    match = selectMatch((data.items || []).filter(item => item.volumeInfo?.title).map(fromGoogleBook), { isbn: draft.isbn, title: draft.title });
    if (match) break;
  }
  // Fall back to a second public catalog if Google is unavailable or lacks metadata.
  if (!match || !match.source || !match.category) {
    let alternative;
    const editionIsbn = match?.isbn || draft.isbn;
    if (editionIsbn) {
      const data = await request(`https://openlibrary.org/api/books?bibkeys=ISBN:${editionIsbn}&format=json&jscmd=data`);
      const info = data?.[`ISBN:${editionIsbn}`];
      if (info?.title) alternative = fromOpenLibrary(info, { isbn: editionIsbn });
    }
    if (!alternative && draft.title && !match) {
      const query = `title:"${draft.title.replace(/["\\]/g, ' ')}"`;
      const data = await request(`https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&fields=key,title,author_name,cover_i,edition_key,editions,editions.key,editions.title&limit=5`);
      // A work can have a different canonical title. Match the edition title being cataloged.
      const candidates = (data?.docs || []).flatMap(item => item.editions?.docs?.length
        ? item.editions.docs.map(edition => ({ ...item, title: edition.title || item.title, editionKey: edition.key, identifiers: [] }))
        : [{ ...item, identifiers: [] }]);
      const selected = selectMatch(candidates, { title: draft.title });
      if (selected) {
        const editionKey = selected.editionKey?.match(/^\/books\/(OL\d+M)$/)?.[1] || selected.edition_key?.find(key => /^OL\d+M$/.test(key));
        const edition = editionKey ? await request(`https://openlibrary.org/books/${editionKey}.json`) : null;
        const info = edition?.title && titleMatchScore(selected.title, edition.title) >= 0.72 ? edition : { title: selected.title, key: selected.key };
        const candidate = fromOpenLibrary(info, { authors: selected.author_name, coverId: selected.cover_i });
        if (!draft.isbn || candidate.identifiers.some(value => isValidIsbn(value) && isbn13(value) === isbn13(draft.isbn))) alternative = candidate;
      }
    }
    if (!match) match = alternative;
    else if (alternative && titleMatchScore(match.title, alternative.title) >= 0.72) {
      const supplemented = ['source', 'category', 'coverUrl'].filter(field => !match[field] && alternative[field]);
      match = { ...alternative, ...Object.fromEntries(Object.entries(match).filter(([, value]) => value !== '')) };
      if (supplemented.length) match.provider = 'Google Books & Open Library';
    }
  }
  if (match) {
    const { identifiers: _identifiers, ...metadata } = match;
    return metadata;
  }
  return { ...draft, lookupUnavailable: failures > 0 && successfulRequests === 0 };
};

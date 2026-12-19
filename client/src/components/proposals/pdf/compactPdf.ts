import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib';

/**
 * Make a finished proposal PDF smaller without changing how it looks.
 *
 * Sent proposals were 1.6–1.9MB, nearly all of it pictures, for two reasons:
 *
 *  - the generator stores the company logo again for every page that prints it
 *    (22 identical copies in one 25-page proposal). Identical pictures are
 *    kept once and shared. Nothing is re-encoded, so this is exact;
 *  - cover artwork exported from a design tool carries photos saved at close
 *    to lossless quality. Those are re-saved at a high quality setting, and
 *    only brought down in size when they hold more detail than 300 dots per
 *    inch across a full A4 page, which is as fine as print gets.
 *
 * Runs once, on the copy that is stored and emailed. Any trouble at all and
 * the original comes back untouched: a bigger file beats a broken one.
 */

/** The long side of A4 at 300dpi. */
const MAX_IMAGE_PX = 3508;
const JPEG_QUALITY = 0.86;
/** Below this a photo is not worth a second save. */
const MIN_JPEG_BYTES = 120_000;
/** Keep the new version only if it is clearly smaller. */
const WORTHWHILE = 0.8;

export type JpegEncoder = (
  bytes: Uint8Array,
  size: { width: number; height: number },
) => Promise<Uint8Array | null>;

const isImage = (o: PDFObject): o is PDFRawStream =>
  o instanceof PDFRawStream && o.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image');

const sameBytes = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** Point every reference at the copy being kept. */
function repoint(doc: PDFDocument, moved: Map<PDFRef, PDFRef>): void {
  const visit = (o: PDFObject | undefined): void => {
    if (o instanceof PDFDict) {
      for (const [key, value] of o.entries()) {
        const to = value instanceof PDFRef ? moved.get(value) : undefined;
        if (to) o.set(key, to);
        else if (!(value instanceof PDFRef)) visit(value);
      }
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const value = o.get(i);
        const to = value instanceof PDFRef ? moved.get(value) : undefined;
        if (to) o.set(i, to);
        else if (!(value instanceof PDFRef)) visit(value);
      }
    } else if (o instanceof PDFRawStream) {
      visit(o.dict);
    }
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object);
}

function shareIdenticalImages(doc: PDFDocument): void {
  // Twice: a picture's transparency mask is a picture of its own, and two
  // logos only match once they point at the same mask.
  for (let pass = 0; pass < 2; pass++) {
    const kept = new Map<string, Array<{ ref: PDFRef; bytes: Uint8Array }>>();
    const moved = new Map<PDFRef, PDFRef>();
    for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
      if (!isImage(object)) continue;
      const key = object.dict.toString();
      const bytes = object.getContents();
      const group = kept.get(key) ?? [];
      const twin = group.find((g) => sameBytes(g.bytes, bytes));
      if (twin) moved.set(ref, twin.ref);
      else kept.set(key, [...group, { ref, bytes }]);
    }
    if (moved.size === 0) return;
    repoint(doc, moved);
    moved.forEach((_to, from) => doc.context.delete(from));
  }
}

async function resaveHeavyPhotos(doc: PDFDocument, encode: JpegEncoder): Promise<void> {
  const name = (d: PDFDict, key: string) => d.lookup(PDFName.of(key));
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!isImage(object)) continue;
    const { dict } = object;
    const bytes = object.getContents();
    const filter = name(dict, 'Filter');
    const onlyJpeg = filter === PDFName.of('DCTDecode')
      || (filter instanceof PDFArray && filter.size() === 1 && filter.lookup(0) === PDFName.of('DCTDecode'));
    // Plain RGB only. CMYK and colour-managed pictures keep their own bytes:
    // a browser would convert them, and print colours would move.
    const plain = name(dict, 'ColorSpace') === PDFName.of('DeviceRGB') && !dict.has(PDFName.of('Decode'));
    if (!onlyJpeg || !plain || bytes.length < MIN_JPEG_BYTES) continue;
    const w = name(dict, 'Width');
    const h = name(dict, 'Height');
    if (!(w instanceof PDFNumber) || !(h instanceof PDFNumber)) continue;
    const scale = Math.min(1, MAX_IMAGE_PX / Math.max(w.asNumber(), h.asNumber()));
    const size = { width: Math.round(w.asNumber() * scale), height: Math.round(h.asNumber() * scale) };
    const next = await encode(bytes, size).catch(() => null);
    if (!next || next.length > bytes.length * WORTHWHILE) continue;
    const copy = dict.clone(doc.context);
    copy.set(PDFName.of('Width'), PDFNumber.of(size.width));
    copy.set(PDFName.of('Height'), PDFNumber.of(size.height));
    copy.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    copy.delete(PDFName.of('DecodeParms'));
    copy.set(PDFName.of('Length'), PDFNumber.of(next.length));
    doc.context.assign(ref, PDFRawStream.of(copy, next));
  }
}

const encodeInBrowser: JpegEncoder = async (bytes, size) => {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') return null;
  // The PDF says which way up a picture goes; a phone's own rotation tag must not.
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }), {
    imageOrientation: 'none' as ImageOrientation,
    colorSpaceConversion: 'none',
  });
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  return out ? new Uint8Array(await out.arrayBuffer()) : null;
};

export async function compactPdfBytes(bytes: Uint8Array, encode: JpegEncoder = encodeInBrowser): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPageCount();
  shareIdenticalImages(doc);
  await resaveHeavyPhotos(doc, encode);
  const out = await doc.save();
  if (out.length >= bytes.length) return bytes;
  // Read it back before trusting it with a client's copy.
  const check = await PDFDocument.load(out, { updateMetadata: false });
  return check.getPageCount() === pages ? out : bytes;
}

export async function compactPdf(blob: Blob): Promise<Blob> {
  try {
    const before = new Uint8Array(await blob.arrayBuffer());
    const after = await compactPdfBytes(before);
    return after === before ? blob : new Blob([after], { type: 'application/pdf' });
  } catch (err) {
    console.error('Could not compact the proposal PDF; keeping it as it is:', err);
    return blob;
  }
}

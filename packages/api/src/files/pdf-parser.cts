/** Standalone process for measuring a PDF. It reads one PDF and writes one number: its page count,
 *  with the `tokens` argument what an OpenAI model is billed for it, or with `lowDetailTokens` what
 *  it is billed at low detail, 0 when too many pages are pictures without text for that. */
const { readFileSync } = require('node:fs') as typeof import('node:fs');
const { getDocument, OPS } = require('pdfjs-dist/legacy/build/pdf.mjs') as Pick<
  typeof import('pdfjs-dist'),
  'getDocument' | 'OPS'
>;

export type PdfPageCount = number;

/**
 * OpenAI bills a PDF page as its text, plus an image of the page when the page holds any picture.
 * Measured through the Gateway on 2026-12-25: 1900 tokens for a text page with a logo, 3000 for a
 * scan. The top is used, since an estimate that is too low lets a run past the context cap.
 */
const TOKENS_PER_PAGE_IMAGE = 3000;
/** The same page image at `detail: low`, measured the same day. */
const TOKENS_PER_LOW_DETAIL_PAGE_IMAGE = 1000;
/** A page with less text than this and a picture is taken as a scan or a figure. */
const MIN_PAGE_TEXT_BYTES = 100;
const MAX_PICTURE_ONLY_SHARE = 0.2;
const BYTES_PER_TEXT_TOKEN = 4;
/** shortcut: only this many evenly spread pages are read, raise it if mixed PDFs are misjudged. */
const SAMPLED_PAGES = 20;
const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
]);

async function estimateTokens(
  pdf: import('pdfjs-dist').PDFDocumentProxy,
  lowDetail: boolean,
): Promise<PdfPageCount> {
  const sampled = Math.min(pdf.numPages, SAMPLED_PAGES);
  const imageTokens = lowDetail ? TOKENS_PER_LOW_DETAIL_PAGE_IMAGE : TOKENS_PER_PAGE_IMAGE;
  let pictureOnlyPages = 0;
  let tokens = 0;
  for (let i = 0; i < sampled; i++) {
    const page = await pdf.getPage(1 + Math.floor((i * pdf.numPages) / sampled));
    const { items } = await page.getTextContent();
    const text = items.map((item) => ('str' in item ? item.str : '')).join(' ');
    const { fnArray } = await page.getOperatorList();
    const textBytes = Buffer.byteLength(text.trim());
    const hasPicture = fnArray.some((op) => IMAGE_OPS.has(op));
    tokens += textBytes / BYTES_PER_TEXT_TOKEN;
    tokens += hasPicture ? imageTokens : 0;
    pictureOnlyPages += hasPicture && textBytes < MIN_PAGE_TEXT_BYTES ? 1 : 0;
    page.cleanup();
  }
  if (lowDetail && pictureOnlyPages / sampled > MAX_PICTURE_ONLY_SHARE) {
    return 0;
  }
  return Math.max(1, Math.ceil((tokens / sampled) * pdf.numPages));
}

async function measure(): Promise<PdfPageCount> {
  const input = readFileSync(0);
  const task = getDocument({
    data: new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    const kind = process.argv[2];
    return kind === 'tokens' || kind === 'lowDetailTokens'
      ? await estimateTokens(pdf, kind === 'lowDetailTokens')
      : pdf.numPages;
  } finally {
    await task.destroy();
  }
}

void measure().then(
  (result) => process.stdout.write(String(result)),
  () => {
    process.exitCode = 1;
  },
);

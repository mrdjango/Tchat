/** Standalone process for measuring a PDF. It reads one PDF and writes one number: its page count,
 *  or with the `tokens` argument what an OpenAI model is billed for it. */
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
const BYTES_PER_TEXT_TOKEN = 4;
/** shortcut: only this many evenly spread pages are read, raise it if mixed PDFs are misjudged. */
const SAMPLED_PAGES = 20;
const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
]);

async function estimateTokens(pdf: import('pdfjs-dist').PDFDocumentProxy): Promise<PdfPageCount> {
  const sampled = Math.min(pdf.numPages, SAMPLED_PAGES);
  let tokens = 0;
  for (let i = 0; i < sampled; i++) {
    const page = await pdf.getPage(1 + Math.floor((i * pdf.numPages) / sampled));
    const { items } = await page.getTextContent();
    const text = items.map((item) => ('str' in item ? item.str : '')).join(' ');
    const { fnArray } = await page.getOperatorList();
    tokens += Buffer.byteLength(text) / BYTES_PER_TEXT_TOKEN;
    tokens += fnArray.some((op) => IMAGE_OPS.has(op)) ? TOKENS_PER_PAGE_IMAGE : 0;
    page.cleanup();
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
    return process.argv[2] === 'tokens' ? await estimateTokens(pdf) : pdf.numPages;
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

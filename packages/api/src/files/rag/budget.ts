import { mbToBytes } from 'librechat-data-provider';
import type { TurnCaller } from '~/agents/scope';
import { EmbeddingBudgetError } from './errors';
import { parseText } from '../text';

/**
 * Counts a file's text against its uploader's monthly embedding limit, or throws.
 *
 * The text is extracted first because file size says little about it: scans hold none, and
 * a small Office file can hold a lot. A file whose text cannot be read is not embedded.
 *
 * shortcut: an embedding that fails afterwards stays counted, because the RAG service does
 * not say how much of it was already paid for. Give it back once it does.
 */
export async function reserveEmbeddingBudget({
  req,
  file,
  file_id,
  reserveEmbeddingBytes,
}: {
  req: TurnCaller & { user: { id: string } };
  file: Parameters<typeof parseText>[0]['file'];
  file_id: string;
  reserveEmbeddingBytes: (userId: string, bytes: number, limit: number) => Promise<boolean>;
}): Promise<void> {
  const limit = req.config?.fileConfig?.embeddingMonthlyLimit;
  if (limit == null) return;

  const { bytes } = await parseText({ req, file, file_id, allowNativeFallback: false });
  if (!(await reserveEmbeddingBytes(req.user.id, bytes, mbToBytes(limit)))) {
    throw new EmbeddingBudgetError();
  }
}

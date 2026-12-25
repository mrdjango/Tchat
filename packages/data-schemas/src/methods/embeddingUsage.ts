import type { Model } from 'mongoose';
import type { IEmbeddingUsage } from '~/types/embeddingUsage';

export interface EmbeddingUsageMethods {
  /**
   * Adds to the text a user embedded this calendar month (UTC). Returns false, and adds
   * nothing, when that would pass `limit`. Parallel uploads cannot pass it together.
   */
  reserveEmbeddingBytes(userId: string, bytes: number, limit: number): Promise<boolean>;
}

export function createEmbeddingUsageMethods(
  mongoose: typeof import('mongoose'),
): EmbeddingUsageMethods {
  async function reserveEmbeddingBytes(
    userId: string,
    bytes: number,
    limit: number,
  ): Promise<boolean> {
    if (bytes > limit) return false;
    const EmbeddingUsage = mongoose.models.EmbeddingUsage as Model<IEmbeddingUsage>;
    const now = new Date();
    const withinLimit = {
      _id: `${userId}:${now.toISOString().slice(0, 7)}`,
      bytes: { $lte: limit - bytes },
    };
    try {
      await EmbeddingUsage.updateOne(
        withinLimit,
        {
          $inc: { bytes },
          $setOnInsert: {
            expiresAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2)),
          },
        },
        { upsert: true },
      );
      return true;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== 11000) throw error;
    }
    // The month already has a record: it is too full, or a parallel first upload just made it.
    const { matchedCount } = await EmbeddingUsage.updateOne(withinLimit, { $inc: { bytes } });
    return matchedCount > 0;
  }

  return { reserveEmbeddingBytes };
}

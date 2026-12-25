import { Schema } from 'mongoose';
import type { IEmbeddingUsage } from '~/types/embeddingUsage';

/** One record per user and calendar month, so a new month starts from zero by itself. */
const embeddingUsageSchema: Schema<IEmbeddingUsage> = new Schema({
  /** `<user id>:<YYYY-MM>` */
  _id: { type: String, required: true },
  bytes: { type: Number, required: true },
  tenantId: { type: String, index: true },
  expiresAt: { type: Date, required: true },
});

embeddingUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default embeddingUsageSchema;

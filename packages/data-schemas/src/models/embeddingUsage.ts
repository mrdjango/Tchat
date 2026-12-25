import { Model } from 'mongoose';
import type { IEmbeddingUsage } from '~/types/embeddingUsage';
import { applyTenantIsolation } from '~/models/plugins/tenantIsolation';
import embeddingUsageSchema from '~/schema/embeddingUsage';

export function createEmbeddingUsageModel(
  mongoose: typeof import('mongoose'),
): Model<IEmbeddingUsage> {
  applyTenantIsolation(embeddingUsageSchema);
  return (
    mongoose.models.EmbeddingUsage ||
    mongoose.model<IEmbeddingUsage>('EmbeddingUsage', embeddingUsageSchema)
  );
}

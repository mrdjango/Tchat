export interface IEmbeddingUsage {
  _id: string;
  bytes: number;
  tenantId?: string;
  expiresAt: Date;
}

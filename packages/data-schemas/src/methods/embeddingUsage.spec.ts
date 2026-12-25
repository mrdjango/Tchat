import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createEmbeddingUsageModel } from '~/models/embeddingUsage';
import { createEmbeddingUsageMethods } from './embeddingUsage';

let mongo: MongoMemoryServer;
const EmbeddingUsage = createEmbeddingUsageModel(mongoose);
const { reserveEmbeddingBytes } = createEmbeddingUsageMethods(mongoose);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
beforeEach(() => EmbeddingUsage.deleteMany({}));
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const used = async () => (await EmbeddingUsage.findOne().lean())?.bytes;

describe('reserveEmbeddingBytes', () => {
  it('fills the month exactly to the limit and refuses the next byte', async () => {
    expect(await reserveEmbeddingBytes('user', 60, 100)).toBe(true);
    expect(await reserveEmbeddingBytes('user', 41, 100)).toBe(false);
    expect(await reserveEmbeddingBytes('user', 40, 100)).toBe(true);
    expect(await reserveEmbeddingBytes('user', 1, 100)).toBe(false);
    expect(await used()).toBe(100);
  });

  it('refuses one text over the limit in an untouched month', async () => {
    expect(await reserveEmbeddingBytes('user', 101, 100)).toBe(false);
    expect(await used()).toBeUndefined();
  });

  it('never passes the limit when first uploads run in parallel', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => reserveEmbeddingBytes('user', 10, 100)),
    );
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(await used()).toBe(100);
  });

  it('keeps users apart', async () => {
    expect(await reserveEmbeddingBytes('one', 100, 100)).toBe(true);
    expect(await reserveEmbeddingBytes('two', 100, 100)).toBe(true);
  });

  it('starts again in the next month and lets the old record expire', async () => {
    const clock = jest.spyOn(Date.prototype, 'toISOString');
    clock.mockReturnValueOnce('2026-12-31T23:59:00.000Z');
    expect(await reserveEmbeddingBytes('user', 100, 100)).toBe(true);
    clock.mockReturnValueOnce('2027-01-01T00:00:00.000Z');
    expect(await reserveEmbeddingBytes('user', 100, 100)).toBe(true);
    clock.mockRestore();
    const records = await EmbeddingUsage.find().sort({ _id: 1 }).lean();
    expect(records.map(({ _id }) => _id)).toEqual(['user:2026-12', 'user:2027-01']);
    expect(records[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});

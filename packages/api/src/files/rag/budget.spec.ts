import { isDefinitiveFileStorageFailure } from '../operations';
import { reserveEmbeddingBudget } from './budget';
import { EmbeddingBudgetError } from './errors';
import { parseText } from '../text';

jest.mock('../text', () => ({ parseText: jest.fn() }));

const parse = parseText as jest.MockedFunction<typeof parseText>;
const MB = 1024 * 1024;

const run = (
  { text = 'text', name = 'notes.txt', accepted = true },
  fileConfig: { embeddingMonthlyLimit?: number } = { embeddingMonthlyLimit: 10 },
) => {
  if (!parse.getMockImplementation()) {
    parse.mockResolvedValue({ text, bytes: Buffer.byteLength(text), source: 'text' });
  }
  const reserveEmbeddingBytes = jest.fn().mockResolvedValue(accepted);
  const result = reserveEmbeddingBudget({
    req: { user: { id: 'user' }, config: { fileConfig } },
    file: { path: `/tmp/${name}`, originalname: name },
    file_id: 'file',
    reserveEmbeddingBytes,
  } as unknown as Parameters<typeof reserveEmbeddingBudget>[0]);
  return { result, reserveEmbeddingBytes };
};

beforeEach(() => parse.mockReset());

describe('reserveEmbeddingBudget', () => {
  it('does nothing without a configured limit', async () => {
    const { result, reserveEmbeddingBytes } = run({}, {});
    await result;
    expect(parse).not.toHaveBeenCalled();
    expect(reserveEmbeddingBytes).not.toHaveBeenCalled();
  });

  it('counts the extracted text, not the size of the file', async () => {
    const { result, reserveEmbeddingBytes } = run({ text: 'سلام', name: 'book.docx' });
    await result;
    expect(reserveEmbeddingBytes).toHaveBeenCalledWith('user', 8, 10 * MB);
    expect(parse).toHaveBeenCalledWith(expect.objectContaining({ allowNativeFallback: false }));
  });

  it('refuses over the limit with an error that proves nothing was embedded', async () => {
    const error = await run({ accepted: false }).result.catch((caught) => caught);
    expect(error).toBeInstanceOf(EmbeddingBudgetError);
    expect(error).toMatchObject({
      userErrorStatusCode: 429,
      message: 'com_error_files_search_monthly_limit',
    });
    expect(isDefinitiveFileStorageFailure(error)).toBe(true);
  });

  it('refuses a file whose text cannot be measured', async () => {
    parse.mockRejectedValue(new Error('unavailable'));
    const { result, reserveEmbeddingBytes } = run({});
    await expect(result).rejects.toThrow('unavailable');
    expect(reserveEmbeddingBytes).not.toHaveBeenCalled();
  });
});

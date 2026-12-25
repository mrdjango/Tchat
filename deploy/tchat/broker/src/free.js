const WINDOW_MS = 5 * 60 * 60 * 1000;

/** One message makes several calls: tool steps, title, summary. The id comes from the
 *  chat request, so a client could replay one id; this bounds what that is worth. */
const CALLS_PER_MESSAGE = 10;

/**
 * Free messages per user and model in a 5-hour window that opens with the first one.
 * Counts message ids, so every model call of one chat message uses one unit.
 *
 * shortcut: counts live in this process, so a restart gives everyone a fresh window;
 * move them to a shared store before running a second broker.
 */
export const createFreeQuota = (limits) => {
  const windows = new Map();

  return ({ subject, model, messageId }) => {
    const limit = limits.get(model) ?? 0;
    if (!limit) {
      return false;
    }
    const key = `${subject}:${model}`;
    let window = windows.get(key);
    if (!window || window.expiresAt <= Date.now()) {
      window = { expiresAt: Date.now() + WINDOW_MS, messages: new Set(), calls: 0 };
      windows.set(key, window);
    }
    const isNew = !window.messages.has(messageId);
    if ((isNew && window.messages.size >= limit) || window.calls >= limit * CALLS_PER_MESSAGE) {
      return false;
    }
    window.messages.add(messageId);
    window.calls += 1;
    return true;
  };
};

/** The first message can hold a whole pasted document, so free titles are bounded in size
 *  and number. A title past either bound is treated like any other call. */
const TITLE_MAX_BYTES = 32 * 1024;
const TITLES_PER_WINDOW = 30;

/** Titles are free in every chat, whatever model writes them, and use no free message. */
export const createFreeTitles = () => {
  const take = createFreeQuota(new Map([['title', TITLES_PER_WINDOW]]));

  return ({ subject, messageId, bytes }) =>
    bytes <= TITLE_MAX_BYTES && take({ subject, model: 'title', messageId });
};

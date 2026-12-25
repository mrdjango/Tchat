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

// Small wrapper around sessionStorage.
// sessionStorage is per browser tab, so two tabs (or two Playwright browsers) act as two different users.

const KEYS = {
  user: "tixrush.userId",
  queue: "tixrush.queueToken",
  access: "tixrush.accessToken",
} as const;

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // storage blocked (private mode etc.): the app still works for this page view
  }
}

export const session = {
  userId(): string {
    let id = read(KEYS.user);
    if (!id) {
      id = `web-${crypto.randomUUID().slice(0, 8)}`;
      write(KEYS.user, id);
    }
    return id;
  },
  queueToken: () => read(KEYS.queue),
  setQueueToken: (token: string | null) => write(KEYS.queue, token),
  accessToken: () => read(KEYS.access),
  setAccessToken: (token: string | null) => write(KEYS.access, token),
};

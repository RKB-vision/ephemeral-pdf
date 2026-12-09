function createEvent() {
  const listeners = new Set();

  return {
    addListener(listener) {
      listeners.add(listener);
    },
    removeListener(listener) {
      listeners.delete(listener);
    },
    hasListener(listener) {
      return listeners.has(listener);
    },
    async emit(...args) {
      const results = [];
      for (const listener of [...listeners]) {
        results.push(await listener(...args));
      }
      return results;
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

export function createFakeChrome(options = {}) {
  const data = { ...(options.storageData ?? {}) };
  const calls = {
    removeFile: [],
    erase: [],
    badgeText: [],
    badgeColor: [],
    title: [],
    tabsQuery: [],
  };

  const downloads = {
    onCreated: createEvent(),
    onChanged: createEvent(),
    onErased: createEvent(),
    async removeFile(downloadId) {
      calls.removeFile.push(downloadId);
      if (options.removeFileError) {
        throw options.removeFileError;
      }
    },
    async erase(query) {
      calls.erase.push(query);
      if (typeof options.eraseError === 'function') {
        const error = options.eraseError(query.id);
        if (error) {
          throw error;
        }
      } else if (options.eraseError) {
        throw options.eraseError;
      }
    },
  };

  const chrome = {
    downloads,
    tabs: {
      onRemoved: createEvent(),
      onUpdated: createEvent(),
      async query(query) {
        calls.tabsQuery.push(query);
        return options.tabs ?? [];
      },
    },
    runtime: {
      onMessage: createEvent(),
    },
    storage: {
      session: {
        async get(key) {
          if (typeof key === 'string') {
            return Object.hasOwn(data, key) ? { [key]: data[key] } : {};
          }

          if (Array.isArray(key)) {
            return Object.fromEntries(key.filter((entry) => Object.hasOwn(data, entry)).map((entry) => [entry, data[entry]]));
          }

          return {};
        },
        async set(values) {
          Object.assign(data, values);
        },
      },
    },
    action: {
      async setBadgeText(details) {
        calls.badgeText.push(details);
      },
      async setBadgeBackgroundColor(details) {
        calls.badgeColor.push(details);
      },
      async setTitle(details) {
        calls.title.push(details);
      },
    },
  };

  return { chrome, data, calls };
}

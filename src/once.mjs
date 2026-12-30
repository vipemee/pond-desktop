// One thing at a time; for a page as for Node.

/**
 * One run of [fn] at a time. run() during a run asks for one more after it, and resolves when that is done;
 * run({ ifIdle: true }) does nothing then. [fn] must not wait for run() itself.
 */
export function makeSerialRunner(fn) {
  let current = null;
  let again = false;
  return function run({ ifIdle = false } = {}) {
    if (current) {
      if (!ifIdle) again = true;
      return current;
    }
    current = (async () => {
      try {
        do {
          again = false;
          await fn();
        } while (again);
      } finally {
        current = null;
      }
    })();
    return current;
  };
}

/** A second caller for the same key while the first runs gets the same promise. */
export function shareInFlight(map, key, fn) {
  const running = map.get(key);
  if (running) return running;
  const p = Promise.resolve().then(fn).finally(() => {
    if (map.get(key) === p) map.delete(key);
  });
  map.set(key, p);
  return p;
}

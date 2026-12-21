"use strict";

// Scale sublinearly so doubling the queue does not double MSPT traffic.
function workerCount(size, configured = process.env.BULK_V2_MAX_WORKERS) {
  const cap = Number(configured);
  const limit = Number.isInteger(cap) && cap > 0 ? Math.min(cap, 10) : 10;
  return Math.min(size, limit, Math.ceil(Math.sqrt(2 * size)));
}

async function parallel(ids, task) {
  let next = 0;
  const workers = Array.from({length: workerCount(ids.length)}, async () => {
    while (next < ids.length) await task(ids[next++]);
  });
  // Never release the queue while another worker is still making requests.
  const results = await Promise.allSettled(workers);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
}
module.exports = {parallel, workerCount};

// The queue runner processes one job at a time. Respect Retry-After even if
// a throttled request was the last request in the previous job.
const server = {resumeAt: 0};
function adaptivePool(size, {
  now = () => performance.now(), backoff = server, onChange = () => {},
} = {}) {
  const ceiling = workerCount(size);
  let limit = Math.min(3, ceiling);
  let active = 0, fast = 0, generation = 0, timer;
  const queue = [];

  function update(value, reason) {
    fast = 0;
    if (value <= limit) generation++;
    if (limit === value) return;
    limit = value;
    onChange(limit, reason);
  }

  function observe(epoch, elapsed, error) {
    const status = error?.status;
    const throttled = status === 429 || status === 503;
    const timeout = status === 408 || status === 504 ||
      ["AbortError","TimeoutError"].includes(error?.name) ||
      /timeout|timed out|ETIMEDOUT/i.test(error?.cause?.code || error?.code || error?.message || "");
    if (throttled) {
      backoff.resumeAt = Math.max(backoff.resumeAt, now() + Math.max(2000,error.retryAfterMs || 0));
    }
    // Responses sent before a decrease cannot immediately undo that decrease.
    if (epoch !== generation && !throttled) return;
    if (throttled || timeout || status >= 500 || elapsed >= 2500) {
      update(Math.max(1, Math.floor(limit / 2)),
        throttled ? "server backoff" : timeout ? "timeout" : status >= 500 ? "server error" : "slow response");
    } else if (error || elapsed > 1000) {
      fast = 0;
    } else if (limit < ceiling && ++fast >= Math.max(3, limit)) {
      update(limit + 1, "fast responses");
    }
  }

  async function execute(entry) {
    active++;
    try {
      // A queued write must still own its WIP claim when it gets a slot.
      if (entry.prepare) await entry.prepare();
      if (now() < backoff.resumeAt || active > limit) {
        queue.unshift(entry);
        return;
      }
      const start = now(), epoch = generation;
      let error;
      try { entry.resolve(await entry.request()); }
      catch (err) { error = err; entry.reject(err); }
      finally { observe(epoch, now() - start, error); }
    } catch (err) {
      entry.reject(err);
    } finally {
      active--;
      pump();
    }
  }

  function pump() {
    if (!queue.length || timer) return;
    const wait = backoff.resumeAt - now();
    if (wait > 0) {
      timer = setTimeout(() => { timer = undefined; pump(); }, Math.min(wait, 2147483647));
      return;
    }
    while (queue.length && active < limit) void execute(queue.shift());
  }

  return {
    request(request, prepare) {
      return new Promise((resolve, reject) => {
        queue.push({request, prepare, resolve, reject});
        pump();
      });
    },
    get limit() { return limit; },
    get active() { return active; },
  };
}
module.exports.adaptivePool = adaptivePool;

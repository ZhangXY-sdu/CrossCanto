/**
 * Caching and admin endpoint helper.
 */
export function createApiService({ fetcher, adminSecret, ttlMs = 30_000, onDeleteAll }) {
  const cache = {};

  async function getCached(userKey) {
    const entry = cache[userKey];
    if (entry && Date.now() - entry.at < ttlMs) {
      return entry.promise;
    }
    const promise = Promise.resolve().then(() => fetcher(userKey));
    cache[userKey] = { at: Date.now(), promise };
    return promise;
  }

  function handleAdminPurge(req, res) {
    const token = req.headers?.["x-admin-token"] ?? "";
    if (token !== adminSecret) {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end("Unauthorized");
    }
    for (const k of Object.keys(cache)) delete cache[k];
    if (typeof onDeleteAll === "function") onDeleteAll();
    if (!res.writableEnded) {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("Purged");
    }
  }

  return { getCached, handleAdminPurge };
}

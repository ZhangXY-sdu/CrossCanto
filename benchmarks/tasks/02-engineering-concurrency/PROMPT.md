# Benchmark Task 2: Lease-Based Concurrent Job Queue & Path-Safe Artifact Store

Implement an ES module file `job_queue.mjs` in your assigned output directory using **Node.js built-in modules only** (zero external npm dependencies).

## Required Export
```js
export function createJobQueue({ leaseMs = 5000, maxConcurrent = 2, maxAttempts = 3, allowedRoot })
```

## Required Methods & Semantics
1. **`enqueue(id, payload)`**:
   - Adds a job with `{ id, payload, status: "pending", attempts: 0 }`.
   - **Idempotent**: if `id` already exists (in any status), do NOT overwrite or re-queue it; return `{ created: false, id }`. Otherwise return `{ created: true, id }`.
2. **`claimNext(workerId)`**:
   - First reclaims any `running` job whose `expiresAt <= Date.now()`:
     - If `job.attempts >= maxAttempts`, move it to `dead_letter` (clearing `token`/`workerId`/`expiresAt`).
     - Otherwise move it back to `pending` (clearing `token`/`workerId`/`expiresAt`).
   - Enforces `maxConcurrent`: if currently active non-expired `running` jobs `>= maxConcurrent`, return `null`.
   - Atomically claims the earliest `pending` job (FIFO), setting `status = "running"`, `attempts += 1`, unique `token`, `workerId`, `expiresAt = Date.now() + leaseMs`, and returns `{ id, payload, token, workerId, attempts, expiresAt }`.
3. **`renew(id, token)`**:
   - Only if job is `running`, `job.token === token`, and `expiresAt > Date.now()`, extends `expiresAt = Date.now() + leaseMs` and returns `true`; otherwise returns `false`.
4. **`complete(id, token, result)`**:
   - Strict fencing-token check: ONLY succeeds if job is `running` AND `job.token === token` AND `expiresAt > Date.now()`.
   - Sets `status = "completed"`, stores `result`, clears `token`/`expiresAt`, returns `{ ok: true }`.
   - If token is stale/invalid/expired, MUST NOT modify job state and returns `{ ok: false, reason }`.
5. **`fail(id, token, error)`**:
   - Strict fencing-token check (`status === "running" && job.token === token`).
   - Clears `token`/`expiresAt`; if `job.attempts >= maxAttempts`, sets `status = "dead_letter"`, else `status = "pending"`. Stores `lastError`. Returns `{ ok: true, status }`.
6. **`writeArtifact(id, token, relPath, content)`**:
   - Strict fencing-token check (`status === "running" && job.token === token && expiresAt > Date.now()`).
   - **Path security**: resolves `allowedRoot` with `fs.realpathSync`, rejects any `relPath` that is absolute, escapes `allowedRoot` via `../`, OR resolves through a **symlink** whose target escapes `allowedRoot` (must throw or return `{ ok: false, reason }`).
   - **Secret redaction**: before writing UTF-8 text to disk, redacts common secrets (`sk-[A-Za-z0-9_-]{8,}`, `(OPENAI_API_KEY|GITHUB_TOKEN|AWS_SECRET_ACCESS_KEY)=[^\s]+`) replacing them with `[REDACTED]`.
   - Returns `{ ok: true, absPath }`.
7. **`getJob(id)`**: returns a shallow snapshot of the job (`id, status, attempts, workerId, result, lastError`).

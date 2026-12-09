import type { ReviewAnnotation } from "../components/AnnotatableDiff";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ProjectDrafts {
  steerInputs: Record<string, string>;
  resumeInputs: Record<string, string>;
  broadcastInput: string;
  pinnedThreadIds: string[];
  reviewAnnotations: ReviewAnnotation[];
  reviewExtraNote: string;
}

export type DraftField = keyof ProjectDrafts;

export interface ScopedDraftState {
  projectId: string | null;
  data: ProjectDrafts;
}

const KEY_PREFIX: Record<DraftField, string> = {
  steerInputs: "crosscanto.drafts.steer.",
  resumeInputs: "crosscanto.drafts.resume.",
  broadcastInput: "crosscanto.drafts.broadcast.",
  pinnedThreadIds: "crosscanto.pinnedThreads.",
  reviewAnnotations: "crosscanto.annotations.",
  reviewExtraNote: "crosscanto.drafts.reviewNote.",
};

export function createEmptyDrafts(): ProjectDrafts {
  return {
    steerInputs: {},
    resumeInputs: {},
    broadcastInput: "",
    pinnedThreadIds: [],
    reviewAnnotations: [],
    reviewExtraNote: "",
  };
}

export function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Sandboxed iframe without localStorage access
  }
  return null;
}

function storageKey(field: DraftField, projectId: string): string {
  return `${KEY_PREFIX[field]}${projectId}`;
}

function isStringRecord(v: unknown): v is Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  return Object.values(v).every((item) => typeof item === "string");
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((item) => typeof item === "string");
}

function isAnnotationArray(v: unknown): v is ReviewAnnotation[] {
  return (
    Array.isArray(v) &&
    v.every(
      (item) =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as ReviewAnnotation).id === "string" &&
        typeof (item as ReviewAnnotation).targetPath === "string" &&
        typeof (item as ReviewAnnotation).location === "string" &&
        typeof (item as ReviewAnnotation).comment === "string"
    )
  );
}

function readField<K extends DraftField>(
  storage: StorageLike | null,
  projectId: string,
  field: K
): ProjectDrafts[K] {
  const empty = createEmptyDrafts()[field];
  if (!storage) return empty;
  try {
    const raw = storage.getItem(storageKey(field, projectId));
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (field === "steerInputs" || field === "resumeInputs") {
      return (isStringRecord(parsed) ? parsed : empty) as ProjectDrafts[K];
    }
    if (field === "broadcastInput" || field === "reviewExtraNote") {
      return (typeof parsed === "string" ? parsed : empty) as ProjectDrafts[K];
    }
    if (field === "pinnedThreadIds") {
      return (isStringArray(parsed) ? parsed : empty) as ProjectDrafts[K];
    }
    if (field === "reviewAnnotations") {
      return (isAnnotationArray(parsed) ? parsed : empty) as ProjectDrafts[K];
    }
    return empty;
  } catch {
    return empty;
  }
}

export function saveProjectDraftField<K extends DraftField>(
  storage: StorageLike | null,
  projectId: string,
  field: K,
  value: ProjectDrafts[K]
): void {
  if (!storage || !projectId) return;
  try {
    let normalized: unknown = value;
    if (field === "steerInputs" || field === "resumeInputs") {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(value as Record<string, string>)) {
        if (v.length > 0) cleaned[k] = v;
      }
      normalized = cleaned;
    }
    const isEmpty =
      (typeof normalized === "string" && normalized.length === 0) ||
      (Array.isArray(normalized) && normalized.length === 0) ||
      (typeof normalized === "object" &&
        normalized !== null &&
        !Array.isArray(normalized) &&
        Object.keys(normalized as Record<string, unknown>).length === 0);
    const key = storageKey(field, projectId);
    if (isEmpty) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function loadProjectDrafts(
  storage: StorageLike | null,
  projectId: string | null
): ProjectDrafts {
  if (!projectId) return createEmptyDrafts();
  return {
    steerInputs: readField(storage, projectId, "steerInputs"),
    resumeInputs: readField(storage, projectId, "resumeInputs"),
    broadcastInput: readField(storage, projectId, "broadcastInput"),
    pinnedThreadIds: readField(storage, projectId, "pinnedThreadIds"),
    reviewAnnotations: readField(storage, projectId, "reviewAnnotations"),
    reviewExtraNote: readField(storage, projectId, "reviewExtraNote"),
  };
}

export function hydrateScopedDraftState(
  storage: StorageLike | null,
  projectId: string | null
): ScopedDraftState {
  return {
    projectId,
    data: loadProjectDrafts(storage, projectId),
  };
}

/**
 * Mutates and immediately persists a single draft field strictly under `targetProjectId`.
 *
 * Why this eliminates cross-project races completely:
 * - No delayed `useEffect` mirrors React state into `localStorage`, so switching A -> B
 *   can never flush A's stale render closure into B's storage keys.
 * - If an in-flight async action from project A resolves after the UI switched to project B
 *   (`current.projectId !== targetProjectId`), only project A's storage key is updated and
 *   project B's live React state is returned completely untouched.
 */
export function mutateScopedDraft<K extends DraftField>(
  storage: StorageLike | null,
  current: ScopedDraftState,
  targetProjectId: string | null,
  field: K,
  updater: ProjectDrafts[K] | ((prev: ProjectDrafts[K]) => ProjectDrafts[K])
): ScopedDraftState {
  if (!targetProjectId) return current;
  const resolve = (base: ProjectDrafts[K]): ProjectDrafts[K] =>
    typeof updater === "function"
      ? (updater as (prev: ProjectDrafts[K]) => ProjectDrafts[K])(base)
      : updater;

  if (current.projectId === targetProjectId) {
    const nextValue = resolve(current.data[field]);
    saveProjectDraftField(storage, targetProjectId, field, nextValue);
    return {
      projectId: targetProjectId,
      data: {
        ...current.data,
        [field]: nextValue,
      },
    };
  }

  // Off-screen project update (e.g. post-send cleanup after switching away from targetProjectId)
  const storedBase = readField(storage, targetProjectId, field);
  const nextValue = resolve(storedBase);
  saveProjectDraftField(storage, targetProjectId, field, nextValue);
  return current;
}

export function clearProjectDrafts(
  storage: StorageLike | null,
  projectId: string | null
): void {
  if (!storage || !projectId) return;
  for (const field of Object.keys(KEY_PREFIX) as DraftField[]) {
    try {
      storage.removeItem(storageKey(field, projectId));
    } catch {
      // Ignore storage errors
    }
  }
}

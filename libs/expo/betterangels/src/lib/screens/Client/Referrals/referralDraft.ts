/**
 * Referral draft — a SINGLE on-device, persisted draft that survives app restarts.
 *
 * One draft at a time (product decision for now). It is written to the device via
 * MMKV so a half-finished referral is never lost, and it is surfaced VISIBLY in
 * the referral list (a "Draft" card + a Resume button) instead of hidden behind
 * the + button. Nothing is written to the server until Submit.
 *
 * PII stays SEPARABLE by design: intake values are bucketed into `fields` (non-PII)
 * and `pii` (sensitive) from the start, so a later move to encrypt the sensitive
 * bucket at rest is a swap, not an unwind.
 *
 * ⚠️ For now the whole draft is persisted in PLAIN MMKV (no encryption) —
 * LOCAL / TEST DATA ONLY. The team will set the required protection levels per
 * field before any real client data is entered.
 * See betterangels-notes/requirements/referral-form-spec.md.
 */
import { createPersistentSynchronousStorage } from '@monorepo/expo/shared/utils';

const storage = createPersistentSynchronousStorage({
  scopeId: 'referral-draft',
});
const KEY = 'draft';

// Intake keys treated as sensitive (mirrors referralIntakeSidecar.PII_KEYS).
const PII_KEYS = ['substances', 'special'];

export type ReferralDraft = {
  clientId: string; // which client this draft belongs to
  step: 'intake' | 'picker';
  fields: Record<string, unknown>; // non-PII intake values
  pii: Record<string, unknown>; // sensitive intake values — kept in their own bucket
  selectedShelterId: string | null;
  updatedAt: number; // epoch ms — powers the draft card's "last edited"
};

// In-memory mirror of the persisted draft (loaded once at module init).
let draft: ReferralDraft | null = storage.get<ReferralDraft>(KEY);

// Minimal external-store plumbing so the referral list re-renders on any change
// (useSyncExternalStore). `version` is the snapshot; it bumps on every mutation.
let version = 0;
const listeners = new Set<() => void>();

function commit() {
  if (draft) {
    storage.set(KEY, draft);
  } else {
    storage.remove(KEY);
  }
  version += 1;
  listeners.forEach((l) => l());
}

const blank = (clientId: string): ReferralDraft => ({
  clientId,
  step: 'intake',
  fields: {},
  pii: {},
  selectedShelterId: null,
  updatedAt: Date.now(),
});

export const referralDraft = {
  // ── reactivity (useSyncExternalStore) ──
  subscribe: (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  },
  version: () => version,

  // ── read ──
  current: () => draft,
  existsFor: (clientId: string) => draft?.clientId === clientId,
  step: () => draft?.step ?? 'intake',
  shelterId: () => draft?.selectedShelterId ?? null,
  // Flattened values for the form controls + submit encoding.
  values: (): Record<string, unknown> => ({
    ...(draft?.fields ?? {}),
    ...(draft?.pii ?? {}),
  }),

  // ── write ──
  // Begin a fresh draft for a client (replaces any existing — single-draft rule).
  startNew: (clientId: string) => {
    draft = blank(clientId);
    commit();
  },
  clear: () => {
    draft = null;
    commit();
  },
  setStep: (step: 'intake' | 'picker') => {
    if (!draft) return;
    draft.step = step;
    draft.updatedAt = Date.now();
    commit();
  },
  setField: (key: string, value: unknown) => {
    if (!draft) return;
    (PII_KEYS.includes(key) ? draft.pii : draft.fields)[key] = value;
    draft.updatedAt = Date.now();
    commit();
  },
  setShelter: (id: string | null) => {
    if (!draft) return;
    draft.selectedShelterId = id;
    draft.updatedAt = Date.now();
    commit();
  },
};

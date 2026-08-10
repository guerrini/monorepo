/**
 * FE-36-form — the on-device referral draft.
 *
 * Three properties this guards:
 *   1. PII is bucketed separately from ordinary fields (so encrypting the PII
 *      bucket at rest later stays a swap, not an unwind)
 *   2. the draft survives a module reload — i.e. it really is persisted, not
 *      just held in memory
 *   3. one draft at a time (the current product decision)
 *
 * NOTE: this file supplies its own react-native-mmkv mock. The shared
 * test-setup.ts mock models the old v2/v3 API (`delete`) and stores nothing;
 * MMKV v4 uses `remove()`, which is what our storage helper calls.
 *
 * The store lives in `vi.hoisted()` rather than inside the mock factory so it
 * survives `vi.resetModules()`. If it were created inside the factory, reloading
 * the module would hand back a fresh empty Map and the persistence assertions
 * below would pass without proving anything.
 *
 * RVTM §7 Tier 1.
 */

// In-memory MMKV stand-in, keyed by scopeId, so persistence is observable.
const { stores } = vi.hoisted(() => ({
  stores: new Map<string, Map<string, string>>(),
}));

vi.mock('react-native-mmkv', () => ({
  MMKV: vi.fn(),
  createMMKV: vi.fn((config?: { id?: string }) => {
    const id = config?.id ?? 'default';
    if (!stores.has(id)) stores.set(id, new Map<string, string>());
    const store = stores.get(id) as Map<string, string>;
    return {
      getString: (k: string) => store.get(k),
      set: (k: string, v: string) => void store.set(k, v),
      remove: (k: string) => void store.delete(k),
      clearAll: () => store.clear(),
      getAllKeys: () => Array.from(store.keys()),
    };
  }),
}));

const CLIENT = 'client-1';
const OTHER_CLIENT = 'client-2';

// Fresh module instance (re-reads persisted state at import time).
type DraftModule = typeof import('./referralDraft');
async function loadModule(): Promise<DraftModule> {
  // Drop the module cache so the next import re-evaluates the module and
  // re-reads persisted state, which is exactly what these tests assert.
  vi.resetModules();
  return (await import('./referralDraft')) as DraftModule;
}

describe('referralDraft', () => {
  let referralDraft: DraftModule['referralDraft'];

  beforeEach(async () => {
    stores.clear(); // wipe the backing store between tests
    referralDraft = (await loadModule()).referralDraft;
  });

  it('starts with no draft', () => {
    expect(referralDraft.current()).toBeNull();
    expect(referralDraft.existsFor(CLIENT)).toBe(false);
  });

  it('creates a draft for a client', () => {
    referralDraft.startNew(CLIENT);

    expect(referralDraft.existsFor(CLIENT)).toBe(true);
    expect(referralDraft.current()?.clientId).toBe(CLIENT);
    expect(referralDraft.step()).toBe('intake');
  });

  it('does not report a draft as belonging to a different client', () => {
    referralDraft.startNew(CLIENT);

    expect(referralDraft.existsFor(OTHER_CLIENT)).toBe(false);
  });

  it('buckets PII separately from ordinary fields', () => {
    referralDraft.startNew(CLIENT);

    referralDraft.setField('storage', 'Yes'); // ordinary
    referralDraft.setField('substances', '30 days'); // sensitive
    referralDraft.setField('special', 'DV'); // sensitive

    const draft = referralDraft.current();
    expect(draft?.fields).toEqual({ storage: 'Yes' });
    expect(draft?.pii).toEqual({ substances: '30 days', special: 'DV' });
  });

  it('flattens both buckets for the form controls', () => {
    referralDraft.startNew(CLIENT);
    referralDraft.setField('storage', 'Yes');
    referralDraft.setField('substances', '30 days');

    expect(referralDraft.values()).toEqual({
      storage: 'Yes',
      substances: '30 days',
    });
  });

  it('records the step and the selected shelter', () => {
    referralDraft.startNew(CLIENT);

    referralDraft.setStep('picker');
    referralDraft.setShelter('shelter-7');

    expect(referralDraft.step()).toBe('picker');
    expect(referralDraft.shelterId()).toBe('shelter-7');
  });

  it('ignores writes when no draft has been started', () => {
    // Guards against a stray write resurrecting a discarded draft.
    referralDraft.setField('storage', 'Yes');
    referralDraft.setShelter('shelter-7');
    referralDraft.setStep('picker');

    expect(referralDraft.current()).toBeNull();
  });

  it('clears the draft', () => {
    referralDraft.startNew(CLIENT);
    referralDraft.setField('storage', 'Yes');

    referralDraft.clear();

    expect(referralDraft.current()).toBeNull();
    expect(referralDraft.values()).toEqual({});
  });

  it('keeps only one draft — starting a new one replaces the old', () => {
    referralDraft.startNew(CLIENT);
    referralDraft.setField('storage', 'Yes');

    referralDraft.startNew(OTHER_CLIENT);

    expect(referralDraft.existsFor(OTHER_CLIENT)).toBe(true);
    expect(referralDraft.existsFor(CLIENT)).toBe(false);
    expect(referralDraft.values()).toEqual({});
  });

  // The point of the whole feature.
  it('survives a module reload (really persisted, not just in memory)', async () => {
    referralDraft.startNew(CLIENT);
    referralDraft.setField('storage', 'Yes');
    referralDraft.setField('substances', '30 days');
    referralDraft.setShelter('shelter-7');
    referralDraft.setStep('picker');

    const reloaded = (await loadModule()).referralDraft; // simulates a restart

    expect(reloaded.existsFor(CLIENT)).toBe(true);
    expect(reloaded.values()).toEqual({
      storage: 'Yes',
      substances: '30 days',
    });
    expect(reloaded.shelterId()).toBe('shelter-7');
    expect(reloaded.step()).toBe('picker');
    expect(reloaded.current()?.pii).toEqual({ substances: '30 days' });
  });

  it('stays cleared after a reload', async () => {
    referralDraft.startNew(CLIENT);
    referralDraft.clear();

    expect((await loadModule()).referralDraft.current()).toBeNull();
  });

  it('notifies subscribers on change and stops after unsubscribe', () => {
    // The referral list re-renders off this (useSyncExternalStore).
    const listener = vi.fn();
    const unsubscribe = referralDraft.subscribe(listener);

    referralDraft.startNew(CLIENT);
    referralDraft.setField('storage', 'Yes');
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    referralDraft.setField('pets', 'No');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('advances the version snapshot on every mutation', () => {
    const before = referralDraft.version();

    referralDraft.startNew(CLIENT);

    expect(referralDraft.version()).toBeGreaterThan(before);
  });
});

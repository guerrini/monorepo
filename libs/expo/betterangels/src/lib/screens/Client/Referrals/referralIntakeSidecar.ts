/**
 * ⚠️ TEMPORARY HACK — remove when the backend gains a real referral intake /
 * snapshot field (see betterangels-notes/requirements/referral-form-spec.md §4).
 *
 * The `Referral` model only persists `shelter`, `status`, and a free-text
 * `notes`. To let the prototype actually retain the intake fields THIS WEEK, we
 * stash them as a JSON "sidecar" appended to `notes`, fenced by sentinels. The
 * human notes and the sidecar are kept strictly separate:
 *   • encodeReferralNotes()  merges { humanNotes, intake } → one notes string
 *   • decodeReferralNotes()  splits it back apart (parse-fail never loses notes)
 *   • stripSidecar()         MUST be used on every human-facing path
 *                            (display / email / export) so the sidecar never leaks
 *
 * PII fields are grouped under a "PII" parent and masked by summarizeIntake().
 * LOCAL / TEST DATA ONLY — never run against real client data.
 */

const START = '\n\n<<<referral-intake:v1>>>\n';
const END = '\n<<<end-referral-intake>>>';

// Fields treated as PII — grouped + masked in any human-readable render.
// (DHS consent is a plain yes/no acknowledgement, not PII — see GAP-21.)
export const PII_KEYS = ['substances', 'special'];

export type Intake = Record<string, unknown>;

function isEmpty(v: unknown): boolean {
  return (
    v == null || v === '' || v === false || (Array.isArray(v) && v.length === 0)
  );
}

export function encodeReferralNotes(
  humanNotes: string,
  intake: Intake,
): string {
  const clean = (humanNotes ?? '').trim();
  const fields: Intake = {};
  const pii: Intake = {};
  for (const [k, v] of Object.entries(intake ?? {})) {
    if (isEmpty(v)) continue;
    (PII_KEYS.includes(k) ? pii : fields)[k] = v;
  }
  if (Object.keys(fields).length === 0 && Object.keys(pii).length === 0) {
    return clean; // nothing to stash — leave notes untouched
  }
  const payload = JSON.stringify({ v: 1, fields, PII: pii });
  return `${clean}${START}${payload}${END}`;
}

export function decodeReferralNotes(raw: string | null | undefined): {
  humanNotes: string;
  intake: Intake;
} {
  const text = raw ?? '';
  const startIdx = text.indexOf(START);
  if (startIdx === -1) return { humanNotes: text.trim(), intake: {} };
  const humanNotes = text.slice(0, startIdx).trim();
  const endIdx = text.indexOf(END, startIdx);
  if (endIdx === -1) return { humanNotes, intake: {} };
  const json = text.slice(startIdx + START.length, endIdx);
  try {
    const parsed = JSON.parse(json) as { fields?: Intake; PII?: Intake };
    return {
      humanNotes,
      intake: { ...(parsed.fields ?? {}), ...(parsed.PII ?? {}) },
    };
  } catch {
    return { humanNotes, intake: {} }; // malformed sidecar → never lose the notes
  }
}

/**
 * Build the single `notes` string submitted with a referral.
 *
 * The intake form's own "notes" field is a REAL value (it maps to
 * `referral.notes`), so it must end up as human-readable text — never inside the
 * sidecar, or it would be stored twice and shown as machine output. Everything
 * else in the draft goes to the sidecar.
 *
 * Returns undefined when there is nothing to store, so the caller can omit the
 * field entirely rather than sending an empty string.
 */
export function buildReferralNotes(
  intakeValues: Intake,
  pickerNotes?: string,
): string | undefined {
  const rest: Intake = { ...(intakeValues ?? {}) };
  const intakeNotes = typeof rest.notes === 'string' ? rest.notes.trim() : '';
  delete rest.notes;

  const humanNotes = [intakeNotes, (pickerNotes ?? '').trim()]
    .filter(Boolean)
    .join('\n');

  return encodeReferralNotes(humanNotes, rest) || undefined;
}

/** Human-facing notes only — the sidecar is always stripped. */
export function stripSidecar(raw: string | null | undefined): string {
  return decodeReferralNotes(raw).humanNotes;
}

/** Compact readable summary; PII values are masked unless maskPII === false. */
export function summarizeIntake(
  intake: Intake,
  opts?: { maskPII?: boolean },
): string {
  const mask = opts?.maskPII ?? true;
  return Object.entries(intake ?? {})
    .filter(([, v]) => !isEmpty(v))
    .map(([k, v]) => {
      const value =
        mask && PII_KEYS.includes(k)
          ? '••••'
          : Array.isArray(v)
            ? v.join(', ')
            : String(v);
      return `${k}: ${value}`;
    })
    .join(' · ');
}

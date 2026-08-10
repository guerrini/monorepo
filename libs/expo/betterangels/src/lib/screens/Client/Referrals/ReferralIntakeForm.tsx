import { Colors, Spacings } from '@monorepo/expo/shared/static';
import { TextBold, TextRegular } from '@monorepo/expo/shared/ui-components';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Svg, { Ellipse, Path } from 'react-native-svg';
import { referralDraft } from './referralDraft';
import {
  ACCESSIBILITY_OPTIONS,
  DEMOGRAPHIC_OPTIONS,
  PARKING_OPTIONS,
  PET_OPTIONS,
  SPECIAL_SITUATION_OPTIONS,
  STORAGE_OPTIONS,
  TIntakeOption,
} from './clientNeeds';
import {
  DEFERRED_FIELD_COUNT,
  DEFERRED_SMARTSHEET_FIELDS,
} from './deferredSmartsheetFields';

/**
 * Referral "Required Information" intake form (FE-04).
 *
 * The profile-backed fields (name, gender, age, mobility, partners, veteran) are
 * shown read-only in a single "From profile" card with an Edit-in-profile link —
 * we never re-enter or edit profile data from a referral. The referral-specific
 * fields (Substances, Pets, Storage, Transportation, Self-care, Special
 * Situations) + DHS consent + notes are collected below.
 *
 * Each field shows a subtle retention marker:
 *   • green = retained in a real DB field (client profile, or referral.notes)
 *   • red   = no DB home yet — held only via the temporary notes-sidecar
 * Two data-class markers (dev-time, easy to drop) flag handling needs:
 *   • "PII" tag     = personally identifying (name, DOB, gender…)
 *   • red left edge = special-category / sensitive (substance use, DV)
 *
 * Spec: betterangels-notes/requirements/referral-form-spec.md
 */

const GREEN = '#4E9E6A';
const RED = '#C06A60';

type FieldValue = string | string[] | boolean;

type ProfileCardData = {
  firstName?: string | null;
  lastName?: string | null;
  nickname?: string | null;
  displayGender?: string | null;
  dateOfBirth?: string | null;
  veteranStatus?: string | null;
  adaAccommodation?: readonly (string | null)[] | null;
  householdMembers?: readonly unknown[] | null;
};

type Ctrl = 'yesno' | 'text' | 'textarea' | 'checkbox' | 'multiselect';

interface FieldDef {
  key: string;
  n?: number; // documents' order number (source traceability; not shown)
  label: string;
  required?: boolean;
  retained: boolean; // true = real DB field; false = temporary (sidecar)
  control: Ctrl;
  help?: string;
  checkboxLabel?: string; // affirmative text for a checkbox control
  options?: TIntakeOption[]; // multiselect only — the shelter's own value set
  matches?: boolean; // answers here colour the shelter cards (see clientNeeds)
  pii?: boolean; // personally identifying → small red "PII" tag
  sensitive?: boolean; // special-category (health / DV) → red left border
}

// Referral-specific required fields — documents' order (profile-backed #1,2,3,6,7
// live in the "From profile" card above).
//
// Fields marked `matches` are collected in the shelter's own value set, so the
// answers drive the green/red/outline tags on the shelter cards. The rest are
// referral content: they travel with the referral so the shelter knows what to
// prepare, but they cannot colour anything until the shelter query returns those
// vocabularies too (see clientNeeds.ts).
const REQUIRED_FIELDS: FieldDef[] = [
  {
    key: 'substances',
    n: 4,
    label: 'Substances',
    retained: false,
    control: 'text',
    sensitive: true,
    help: 'Abstinent for how many days?',
  },
  {
    key: 'pets',
    n: 5,
    label: 'Animals with the client',
    retained: false,
    control: 'multiselect',
    options: PET_OPTIONS,
    matches: true,
    help: 'Matched against what each shelter accepts',
  },
  {
    key: 'demographics',
    label: 'Household / demographic fit',
    retained: false,
    control: 'multiselect',
    options: DEMOGRAPHIC_OPTIONS,
    matches: true,
    help: 'Matched against who each shelter serves',
  },
  {
    key: 'accessibility',
    label: 'Accessibility needs',
    retained: false,
    control: 'multiselect',
    options: ACCESSIBILITY_OPTIONS,
    matches: true,
    help: 'Matched against what each shelter provides',
  },
  {
    key: 'storage',
    n: 8,
    label: 'Storage needed',
    required: true,
    retained: false,
    control: 'multiselect',
    options: STORAGE_OPTIONS,
  },
  {
    key: 'transportation',
    n: 9,
    label: 'Vehicle needing parking',
    retained: false,
    control: 'multiselect',
    options: PARKING_OPTIONS,
    help: 'The shelter records parking by vehicle type',
  },
  {
    key: 'selfcare',
    n: 10,
    label: 'Able to practice self-care',
    retained: false,
    control: 'yesno',
    help: 'No shelter-side counterpart yet — recorded for the referral only',
  },
  {
    key: 'special',
    n: 11,
    label: 'Special Situations',
    retained: false,
    control: 'multiselect',
    options: SPECIAL_SITUATION_OPTIONS,
    sensitive: true,
  },
];

const TAIL_FIELDS: FieldDef[] = [
  {
    key: 'consent',
    label: 'DHS data-sharing consent',
    retained: false,
    control: 'checkbox',
    checkboxLabel: 'Client gave consent',
    help: 'Records that the client consented to DHS data sharing (a plain yes/no — not PII). Consent content, signer, and delivery are unresolved — see GAP-21.',
  },
  {
    key: 'notes',
    label: 'Staff Observations / Notes',
    retained: true,
    control: 'textarea',
    help: 'Saved to referral.notes — include anything affecting placement',
  },
];

type TProps = {
  onCancel: () => void;
  onPause: () => void;
  onContinue: () => void;
  profile?: ProfileCardData | null;
  onEditProfile?: () => void;
};

export function ReferralIntakeForm({
  onCancel,
  onPause,
  onContinue,
  profile,
  onEditProfile,
}: TProps) {
  // Hydrate from the in-session draft (survives Pause / Edit-in-profile).
  const [values, setValues] = useState<Record<string, FieldValue>>(
    () => referralDraft.values() as Record<string, FieldValue>,
  );
  const set = (k: string, v: FieldValue) => {
    setValues((prev) => ({ ...prev, [k]: v }));
    referralDraft.setField(k, v); // write-through (buckets PII separately)
  };

  return (
    <View style={styles.container} testID="referral-intake-screen">
      <View style={styles.header}>
        <Pressable
          testID="intake-cancel-btn"
          style={[styles.headerBtn, styles.headerBtnFlex]}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="cancel referral"
          accessibilityHint="discards this referral"
        >
          <TextRegular size="sm" color={Colors.PRIMARY}>
            Cancel
          </TextRegular>
        </Pressable>
        <Pressable
          testID="intake-pause-btn"
          style={[styles.headerBtn, styles.headerBtnFlex]}
          onPress={onPause}
          accessibilityRole="button"
          accessibilityLabel="pause referral"
          accessibilityHint="saves a draft you can resume later"
        >
          <TextRegular size="sm" color={Colors.PRIMARY}>
            Pause
          </TextRegular>
        </Pressable>
        <Pressable
          testID="intake-next-btn"
          style={[styles.headerBtn, styles.headerBtnFlex]}
          onPress={onContinue}
          accessibilityRole="button"
          accessibilityLabel="continue to shelter picker"
          accessibilityHint="proceeds to select a shelter"
        >
          <TextBold size="sm" color={Colors.PRIMARY}>
            Next
          </TextBold>
        </Pressable>
      </View>

      <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
        <View style={styles.legend}>
          <View style={styles.legendRow}>
            <MemoryIcon color={Colors.NEUTRAL} />
            <TextRegular
              size="xs"
              color={Colors.NEUTRAL}
              style={styles.legendText}
            >
              {'Field retained in DB ('}
              <TextRegular size="xs" color={GREEN}>
                green
              </TextRegular>
              {') or only in app ('}
              <TextRegular size="xs" color={RED}>
                red
              </TextRegular>
              {')'}
            </TextRegular>
          </View>
          <View style={styles.legendRow}>
            <PiiTag />
            <TextRegular
              size="xs"
              color={Colors.NEUTRAL}
              style={styles.legendText}
            >
              {' = personally identifying · '}
              <TextRegular size="xs" color={RED}>
                red edge
              </TextRegular>
              {' = sensitive (health / DV)'}
            </TextRegular>
          </View>
        </View>

        <ProfileCard profile={profile} onEditProfile={onEditProfile} />

        <TextBold size="sm" style={styles.sectionLabel}>
          Required Information for Referral
        </TextBold>
        {REQUIRED_FIELDS.map((f) => (
          <Field
            key={f.key}
            f={f}
            value={values[f.key]}
            onChange={(v) => set(f.key, v)}
          />
        ))}

        <DeferredFieldsCard />

        <View style={styles.divider} />

        {TAIL_FIELDS.map((f) => (
          <Field
            key={f.key}
            f={f}
            value={values[f.key]}
            onChange={(v) => set(f.key, v)}
          />
        ))}

        <View style={styles.footerSpace} />
      </ScrollView>
    </View>
  );
}

/** Read-only profile fields (name + the profile-backed required fields). */
function ProfileCard({
  profile,
  onEditProfile,
}: {
  profile?: ProfileCardData | null;
  onEditProfile?: () => void;
}) {
  const p = profile ?? {};
  const name =
    [p.firstName, p.lastName].filter(Boolean).join(' ') +
    (p.nickname ? ` (${p.nickname})` : '');
  const rows: {
    label: string;
    value: string;
    pii?: boolean;
    sensitive?: boolean;
  }[] = [
    { label: 'Name', value: name || 'Not on file', pii: true },
    { label: 'Gender', value: p.displayGender || 'Not on file', pii: true },
    { label: 'Age (DOB)', value: p.dateOfBirth || 'Not on file', pii: true },
    {
      label: 'Mobility',
      value: p.adaAccommodation?.length
        ? p.adaAccommodation.filter(Boolean).join(', ')
        : 'Not on file',
      sensitive: true,
    },
    {
      label: 'Partners / household',
      value: p.householdMembers?.length
        ? `${p.householdMembers.length} on file`
        : 'None on file',
    },
    { label: 'Veteran', value: p.veteranStatus || 'Not on file' },
  ];

  return (
    <View style={styles.field}>
      <View style={styles.fieldHead}>
        <View style={styles.fieldLabelRow}>
          <TextBold size="sm">From the client&apos;s profile</TextBold>
        </View>
        <MemoryIcon color={GREEN} />
      </View>
      {rows.map((r) => (
        <View
          key={r.label}
          style={[styles.profileRow, r.sensitive && styles.profileRowSensitive]}
        >
          <View style={styles.profileLabelWrap}>
            <TextRegular size="xs" color={Colors.NEUTRAL}>
              {r.label}
            </TextRegular>
            {r.pii && <PiiTag />}
          </View>
          <TextRegular size="sm" color={Colors.NEUTRAL_DARK}>
            {r.value}
          </TextRegular>
        </View>
      ))}

      {onEditProfile && (
        <Pressable
          onPress={onEditProfile}
          style={styles.editLink}
          accessibilityRole="button"
          accessibilityLabel="edit in profile"
          accessibilityHint="opens the client profile to edit, then returns here"
        >
          <TextRegular size="sm" color={Colors.PRIMARY}>
            Edit in profile ›
          </TextRegular>
        </Pressable>
      )}
    </View>
  );
}

/** Subtle outline "memory" marker — a small database cylinder (retained vs not). */
function MemoryIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
      <Ellipse
        cx={12}
        cy={6}
        rx={7}
        ry={2.7}
        stroke={color}
        strokeWidth={1.4}
      />
      <Path
        d="M5 6v12c0 1.5 3.1 2.7 7 2.7s7-1.2 7-2.7V6"
        stroke={color}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      <Path
        d="M5 12c0 1.5 3.1 2.7 7 2.7s7-1.2 7-2.7"
        stroke={color}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Small red outline "PII" tag for personally-identifying fields. */
function PiiTag() {
  return (
    <View style={styles.piiTag}>
      <TextRegular size="xs" color={RED}>
        PII
      </TextRegular>
    </View>
  );
}

function Field({
  f,
  value,
  onChange,
}: {
  f: FieldDef;
  value: FieldValue | undefined;
  onChange: (v: FieldValue) => void;
}) {
  return (
    <View style={[styles.field, f.sensitive && styles.fieldSensitive]}>
      <View style={styles.fieldHead}>
        <View style={styles.fieldLabelRow}>
          <TextBold size="sm">{f.label}</TextBold>
          {f.required && (
            <TextRegular size="xs" color={Colors.ERROR}>
              *
            </TextRegular>
          )}
        </View>
        <View style={styles.fieldMarkers}>
          {f.pii && <PiiTag />}
          <MemoryIcon color={f.retained ? GREEN : RED} />
        </View>
      </View>

      {f.help && (
        <TextRegular size="xs" color={Colors.NEUTRAL} style={styles.help}>
          {f.help}
        </TextRegular>
      )}

      <Control f={f} value={value} onChange={onChange} />
    </View>
  );
}

function Control({
  f,
  value,
  onChange,
}: {
  f: FieldDef;
  value: FieldValue | undefined;
  onChange: (v: FieldValue) => void;
}) {
  if (f.control === 'yesno') {
    return (
      <View style={styles.chips}>
        {['Yes', 'No'].map((opt) => {
          const on = value === opt;
          return (
            <Pressable
              key={opt}
              testID={`${f.key}-${opt.toLowerCase()}-btn`}
              onPress={() => onChange(opt)}
              style={[styles.chip, on && styles.chipOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
            >
              <TextRegular
                size="xs"
                color={on ? Colors.WHITE : Colors.NEUTRAL_DARK}
              >
                {opt}
              </TextRegular>
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (f.control === 'multiselect') {
    // Same chip vocabulary as yes/no, but toggling and multi-valued: the shelter
    // stores these as lists, so the client side has to be able to say "cats and
    // a service animal" rather than just "pets: yes".
    const selected = Array.isArray(value) ? value : [];
    return (
      <View style={styles.chips}>
        {(f.options ?? []).map((opt) => {
          const on = selected.includes(opt.value);
          return (
            <Pressable
              key={opt.value}
              testID={`${f.key}-${opt.value}-btn`}
              onPress={() =>
                onChange(
                  on
                    ? selected.filter((v) => v !== opt.value)
                    : [...selected, opt.value],
                )
              }
              style={[styles.chip, on && styles.chipOn]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={opt.label}
              accessibilityHint={`toggles ${opt.label} for ${f.label}`}
            >
              <TextRegular
                size="xs"
                color={on ? Colors.WHITE : Colors.NEUTRAL_DARK}
              >
                {opt.label}
              </TextRegular>
            </Pressable>
          );
        })}
      </View>
    );
  }

  if (f.control === 'checkbox') {
    const checked = value === true;
    return (
      <Pressable
        style={styles.checkboxRow}
        onPress={() => onChange(!checked)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
      >
        <View style={[styles.checkbox, checked && styles.checkboxOn]}>
          {checked && (
            <TextRegular size="xs" color={Colors.WHITE}>
              ✓
            </TextRegular>
          )}
        </View>
        <TextRegular size="xs" color={Colors.NEUTRAL_DARK}>
          {f.checkboxLabel ?? 'Yes'}
        </TextRegular>
      </Pressable>
    );
  }

  // text | textarea
  return (
    <TextInput
      style={[styles.input, f.control === 'textarea' && styles.textarea]}
      multiline={f.control === 'textarea'}
      placeholder="Enter…"
      placeholderTextColor={Colors.NEUTRAL}
      value={typeof value === 'string' ? value : ''}
      onChangeText={onChange}
      accessibilityLabel={f.label}
      accessibilityHint={f.help ?? `enter ${f.label}`}
    />
  );
}

/**
 * Reference-only: the deferred Smartsheet superset, collapsed. Not collected and
 * not wired to anything — it exists so the team/testers can see how much of the
 * Phase-1 intake this form intentionally leaves out (GAP-02 / GAP-13).
 */
function DeferredFieldsCard() {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.deferredCard}>
      <Pressable
        style={styles.deferredHead}
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel="other Smartsheet fields, not collected"
        accessibilityHint="expands the list of deferred Smartsheet fields"
        accessibilityState={{ expanded: open }}
      >
        <View style={styles.deferredTitleWrap}>
          <TextBold size="sm" color={Colors.NEUTRAL_DARK}>
            Other Smartsheet fields
          </TextBold>
          <TextRegular size="xs" color={Colors.NEUTRAL}>
            {`${DEFERRED_FIELD_COUNT} fields · not collected`}
          </TextRegular>
        </View>
        <TextRegular size="sm" color={Colors.NEUTRAL}>
          {open ? '▾' : '▸'}
        </TextRegular>
      </Pressable>

      {open && (
        <View style={styles.deferredBody}>
          <TextRegular size="xs" color={Colors.NEUTRAL} style={styles.help}>
            Reference only — the rest of the Phase-1 Smartsheet intake, deferred
            and unratified (GAP-02 / GAP-13). The required section above is a
            small slice of this; a few items (Pets, DV, accommodations) appear
            there in simplified form.
          </TextRegular>
          {DEFERRED_SMARTSHEET_FIELDS.map((group) => (
            <View key={group.section} style={styles.deferredGroup}>
              <TextBold size="xs" color={Colors.NEUTRAL_DARK}>
                {group.section}
              </TextBold>
              <TextRegular
                size="xs"
                color={Colors.NEUTRAL}
                style={styles.deferredList}
              >
                {group.fields.join('  ·  ')}
              </TextRegular>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.NEUTRAL_EXTRA_LIGHT,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xs,
    backgroundColor: Colors.WHITE,
    paddingHorizontal: Spacings.md,
    paddingVertical: Spacings.sm,
    borderBottomWidth: 1,
    borderBottomColor: Colors.NEUTRAL_LIGHT,
  },
  headerBtn: {
    borderWidth: 1,
    borderColor: Colors.PRIMARY,
    borderRadius: 8,
    paddingHorizontal: Spacings.sm,
    paddingVertical: Spacings.xxs,
  },
  headerBtnFlex: {
    flex: 1,
    alignItems: 'center',
  },
  body: {
    flex: 1,
    paddingHorizontal: Spacings.md,
    paddingTop: Spacings.md,
  },
  legend: {
    gap: Spacings.xxs,
    marginBottom: Spacings.sm,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xxs,
  },
  legendText: {
    fontStyle: 'italic',
    flexShrink: 1,
  },
  sectionLabel: {
    marginBottom: Spacings.xs,
    marginTop: Spacings.sm,
  },
  field: {
    backgroundColor: Colors.WHITE,
    borderRadius: 8,
    padding: Spacings.md,
    marginBottom: Spacings.sm,
  },
  fieldSensitive: {
    borderLeftWidth: 3,
    borderLeftColor: RED,
  },
  fieldHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacings.sm,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xxs,
    flexShrink: 1,
  },
  fieldMarkers: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xxs,
  },
  piiTag: {
    borderWidth: 1,
    borderColor: RED,
    borderRadius: 3,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  help: {
    marginTop: 2,
    marginBottom: Spacings.xs,
  },
  profileRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacings.sm,
    paddingVertical: Spacings.xxs,
    borderTopWidth: 1,
    borderTopColor: Colors.NEUTRAL_EXTRA_LIGHT,
  },
  profileRowSensitive: {
    borderLeftWidth: 3,
    borderLeftColor: RED,
    paddingLeft: Spacings.xs,
  },
  profileLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xxs,
    flexShrink: 1,
  },
  editLink: {
    alignSelf: 'flex-start',
    marginTop: Spacings.sm,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacings.xs,
    marginTop: Spacings.xs,
  },
  chip: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.NEUTRAL_LIGHT,
    paddingHorizontal: Spacings.sm,
    paddingVertical: Spacings.xs,
    backgroundColor: Colors.WHITE,
  },
  chipOn: {
    backgroundColor: Colors.PRIMARY,
    borderColor: Colors.PRIMARY,
  },
  input: {
    backgroundColor: Colors.WHITE,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.NEUTRAL_LIGHT,
    paddingHorizontal: Spacings.md,
    paddingVertical: Spacings.sm,
    marginTop: Spacings.xs,
    fontSize: 14,
    color: Colors.NEUTRAL_DARK,
  },
  textarea: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacings.xs,
    marginTop: Spacings.xs,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: Colors.NEUTRAL_LIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.WHITE,
  },
  checkboxOn: {
    backgroundColor: Colors.PRIMARY,
    borderColor: Colors.PRIMARY,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.NEUTRAL_LIGHT,
    marginVertical: Spacings.md,
  },
  footerSpace: {
    height: Spacings.xl,
  },
  deferredCard: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.NEUTRAL_LIGHT,
    borderStyle: 'dashed',
    padding: Spacings.md,
    marginBottom: Spacings.sm,
  },
  deferredHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacings.sm,
  },
  deferredTitleWrap: {
    flexShrink: 1,
  },
  deferredBody: {
    marginTop: Spacings.xs,
  },
  deferredGroup: {
    marginTop: Spacings.xs,
    gap: 2,
  },
  deferredList: {
    lineHeight: 18,
  },
});

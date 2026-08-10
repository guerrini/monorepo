/**
 * Client needs collected on the intake form, in the shelter's own vocabulary.
 *
 * Why this exists: the shelter side has always stored these as closed value sets
 * (M2M lookups), while the intake form asked yes/no. `Pets: Yes` can never be
 * compared against `pets: [CATS]` — a boolean carries no species — so the match
 * tags previously ran off a hardcoded placeholder list instead of anything the
 * volunteer entered. Collecting the *same enums the shelter uses* closes that
 * gap without inventing vocabulary on either side.
 *
 * Deliberately free of React imports so the mapping is unit-testable, matching
 * the shelterAttributes.ts convention.
 */
import {
  AccessibilityChoices,
  DemographicChoices,
  ParkingChoices,
  PetChoices,
  SpecialSituationRestrictionChoices,
  StorageChoices,
} from '../../../apollo';
import {
  enumDisplayAccessibilityChoices,
  enumDisplayDemographics,
  enumDisplayParkingChoices,
  enumDisplayPetChoices,
  enumDisplaySpecialSituationRestrictionChoices,
  enumDisplayStorageChoices,
} from '../../../static';

export type TIntakeOption = { value: string; label: string };

// Options are derived from the display maps rather than listed by hand, so a new
// enum value shows up in the form the moment the schema regenerates.
function optionsFrom(map: Record<string, string>): TIntakeOption[] {
  return Object.entries(map)
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const PET_OPTIONS = optionsFrom(enumDisplayPetChoices);
export const DEMOGRAPHIC_OPTIONS = optionsFrom(enumDisplayDemographics);
export const ACCESSIBILITY_OPTIONS = optionsFrom(
  enumDisplayAccessibilityChoices,
);
export const STORAGE_OPTIONS = optionsFrom(enumDisplayStorageChoices);
export const PARKING_OPTIONS = optionsFrom(enumDisplayParkingChoices);
export const SPECIAL_SITUATION_OPTIONS = optionsFrom(
  enumDisplaySpecialSituationRestrictionChoices,
);

/**
 * The intake keys that feed shelter matching, and the map that turns each stored
 * enum value into the display label `matchTags` compares against.
 *
 * ⚠️ ONLY these three. The shelter query in Shelters.graphql fetches `pets`,
 * `demographics` and `accessibility` and nothing else, so a need drawn from any
 * other vocabulary could never be found on a shelter — `matchTags` would render
 * it as "never reported" (red outline) on *every* shelter, which reads as the
 * whole network failing to answer rather than as us not asking. Storage, parking
 * and special situations are collected for the referral record only; add them
 * here when, and only when, the shelter query starts returning them.
 */
const MATCHED_VOCABULARIES: ReadonlyArray<{
  key: string;
  labels: Record<string, string>;
}> = [
  { key: 'pets', labels: enumDisplayPetChoices },
  { key: 'demographics', labels: enumDisplayDemographics },
  { key: 'accessibility', labels: enumDisplayAccessibilityChoices },
];

export const MATCHED_INTAKE_KEYS = MATCHED_VOCABULARIES.map((v) => v.key);

/**
 * Turn stored intake answers into the client-need labels the shelter cards
 * colour against. Order is pets → demographics → accessibility so a card's tags
 * stay in a stable, predictable sequence between renders.
 *
 * An absent or empty answer contributes nothing, which is the honest result: no
 * stated need means no coloured tag, and `matchTags` already degrades to an
 * all-grey row in that case.
 */
export function needLabelsFromIntake(
  intake: Record<string, unknown> | null | undefined,
): string[] {
  if (!intake) return [];

  const labels: string[] = [];
  for (const { key, labels: map } of MATCHED_VOCABULARIES) {
    const answer = intake[key];
    if (!Array.isArray(answer)) continue; // pre-conversion yes/no strings included
    for (const value of answer) {
      // Unknown values are skipped rather than rendered raw: a stale draft saved
      // before an enum changed must not put "DOGS_UNDER_25_LBS" on screen.
      const label = typeof value === 'string' ? map[value] : undefined;
      if (label && !labels.includes(label)) labels.push(label);
    }
  }
  return labels;
}

// Re-exported so callers can build a fixture without importing the enums
// themselves; keeps test files and the seed script honest about real values.
export {
  AccessibilityChoices,
  DemographicChoices,
  ParkingChoices,
  PetChoices,
  SpecialSituationRestrictionChoices,
  StorageChoices,
};

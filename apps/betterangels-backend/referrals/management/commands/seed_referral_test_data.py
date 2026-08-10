"""Deterministic shelter records for referral match-tag testing.

The existing ``shelters/scripts/seed_shelters.py`` is faker-randomised: it calls
``make_complete_shelters``, which populates *every* attribute category on every
shelter. That is good for exercising the UI broadly, but it means two states of
the match-tag rule can never appear locally or on dev:

  * a need whose category the shelter reported but does not offer   (red fill)
  * a need whose category the shelter never reported at all         (red outline)

...because "never reported" does not occur in randomised data. This command adds
three *named, fixed* shelters chosen so that between them every tag state is
visible, and re-running replaces them rather than accumulating duplicates.

Usage (identical locally and against the shared dev instance):

    python manage.py seed_referral_test_data
    python manage.py seed_referral_test_data --clear     # remove, don't recreate

Client needs are entered per referral on the intake form, as multi-selects over
these same shelter enums (see clientNeeds.ts). The expectations printed below
assume Answer Set A from betterangels-notes/referral-test-brief.md:

    Cats / Single Women / Wheelchair Accessible

A different answer set colours the same shelters differently — that is the point
of having needs on the referral. Only pets, demographics and accessibility drive
tags, because Shelters.graphql returns only those three.
"""

from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from shelters.enums import (
    AccessibilityChoices,
    DemographicChoices,
    PetChoices,
    StatusChoices,
)
from shelters.models import Shelter
from shelters.tests.baker_recipes import make_complete_shelters

# Every seeded record carries this prefix so --clear can find them and so a
# tester can tell designed data apart from randomised noise at a glance.
NAME_PREFIX = "Shelter "

# Answer Set A from the test brief. Kept here only to document what the
# expectations below are computed against — needs are entered in the app, not seeded.
CLIENT_NEEDS = "Cats (pets) / Single Women (demographics) / Wheelchair Accessible (accessibility)"

SCENARIOS: list[dict[str, Any]] = [
    {
        "name": f"{NAME_PREFIX}One",
        # Every need met. The happy path a tester recognises immediately.
        "pets": [PetChoices.CATS, PetChoices.SERVICE_ANIMALS],
        "demographics": [DemographicChoices.SINGLE_WOMEN, DemographicChoices.FAMILIES],
        "accessibility": [
            AccessibilityChoices.WHEELCHAIR_ACCESSIBLE,
            AccessibilityChoices.ADA_ROOMS,
        ],
        "expect": [
            "green  fill    Cats",
            "green  fill    Single Women",
            "green  fill    Wheelchair Accessible",
            "no red tags, no notice",
            "collapsed      +3 more attributes",
        ],
    },
    {
        "name": f"{NAME_PREFIX}Two",
        # pets reported but no cats -> Cats is a CONFIRMED gap (red fill).
        # accessibility never reported -> Wheelchair Accessible is UNKNOWN (red outline).
        # demographics match -> Single Women is green.
        "pets": [PetChoices.DOGS_UNDER_25_LBS, PetChoices.PET_AREA],
        "demographics": [DemographicChoices.SINGLE_WOMEN],
        "accessibility": [],
        "expect": [
            "green  fill    Single Women",
            "red    fill    Cats                  (pets reported, cats absent)",
            "red    OUTLINE Wheelchair Accessible (accessibility never reported)",
            'notice         "Outlined needs were not reported by this shelter"',
            "collapsed      +2 more attributes",
        ],
    },
    {
        "name": f"{NAME_PREFIX}Three",
        # Reported nothing at all. Absence of data must not read as a mismatch.
        "pets": [],
        "demographics": [],
        "accessibility": [],
        "expect": [
            "red    OUTLINE Cats",
            "red    OUTLINE Single Women",
            "red    OUTLINE Wheelchair Accessible",
            'notice         "Outlined needs were not reported by this shelter"',
            "no +N toggle   (nothing to collapse)",
        ],
    },
]


class Command(BaseCommand):
    help = "Seed deterministic shelters that exercise every referral match-tag state."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--clear",
            action="store_true",
            help="Delete the seeded records and exit without recreating them.",
        )

    @transaction.atomic
    def handle(self, *args: Any, **options: Any) -> None:
        removed, _ = Shelter.objects.filter(name__startswith=NAME_PREFIX).delete()
        if options["clear"]:
            self.stdout.write(self.style.WARNING(f"Removed {removed} seeded record(s). Nothing recreated."))
            return
        if removed:
            self.stdout.write(f"Replaced {removed} existing seeded record(s).")

        self.stdout.write(f"\nExpectations below assume Answer Set A: {CLIENT_NEEDS}\n")

        for scenario in SCENARIOS:
            shelter = self._build(scenario)
            self.stdout.write(self.style.SUCCESS(f"\n{shelter.name}"))
            for line in scenario["expect"]:
                self.stdout.write(f"    {line}")

        self.stdout.write(
            self.style.SUCCESS(
                f"\n\nSeeded {len(SCENARIOS)} shelters. They appear in the referral shelter picker for any client.\n"
            )
        )

    def _build(self, scenario: dict[str, Any]) -> Shelter:
        # Reuse the tested recipe so every required field, photo and schedule is
        # populated the same way as the randomised seed, then override only the
        # three attribute categories the match rule reads.
        shelter = make_complete_shelters(
            _quantity=1,
            name=scenario["name"],
            status=StatusChoices.APPROVED,
            is_private=False,
        )[0]

        for field in ("pets", "demographics", "accessibility"):
            manager = getattr(shelter, field)
            wanted = scenario[field]
            manager.set(list(manager.model.objects.filter(name__in=wanted)) if wanted else [])

        return shelter

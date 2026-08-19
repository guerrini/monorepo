from functools import reduce
from operator import or_
from typing import Any, Callable, Optional, Sequence, Type, Union

from common.permissions.utils import resolve_organization_id
from django.db.models import Model, Q, QuerySet
from django.db.models.constants import LOOKUP_SEP
from strawberry.types.info import Info
from strawberry_django.auth.utils import get_current_user
from strawberry_django.permissions import (
    DjangoNoPermission,
    HasRetvalPerm,
    PermDefinition,
    PermTarget,
    UserType,
)
from strawberry_django.utils.query import filter_for_user


class PermissionedQuerySet(HasRetvalPerm):
    """Injects an org-scoped, permission-filtered QuerySet into ``info.context.qs``.

    Two filters are applied, and **both** are load-bearing:

    1. **Object permissions**, via guardian's ``filter_for_user``.  On its
       own this does *not* confine a record to one organization: guardian
       falls back to *global* model-level permissions, so a user whose group
       holds e.g. ``notes.change_note`` globally matches every note in the
       database.  See ``docs/teams_org_scoping.md``.
    2. **The active organization**, from the ``X-Organization-ID`` header.
       This is what actually confines the write, and it is why
       *organization_field* is a required argument rather than a defaulted
       one — a silent default would either be wrong for models that reach
       their org indirectly, or would quietly reproduce the cross-org hole
       for models that opt out.

    Making the argument required means every call site answers, visibly in
    the decorator, the question the permission model turns on: is this
    endpoint **org-owned** (a field path) or deliberately **platform-shared**
    (``None``)?  Previously that was answered by whether someone remembered
    to write ``.filter(organization_id=...)`` in the resolver body, which
    four of eleven call sites did not.

    It extends ``HasRetvalPerm`` because the permissions it applies are
    object-level ones: ``filter_for_user`` is guardian's per-object check,
    the same kind ``HasRetvalPerm`` performs.  What differs is *when* — the
    parent resolves the object and then checks it, while this applies the
    check to the queryset up front, because some mutations return a different
    type than the queryset model (``create_note_service_request`` checks Note
    CHANGE but returns a ``ServiceRequestType``) and a return-value check
    would fail on the mismatched type.  Resolvers enforce access by reading
    through ``permissioned_qs`` and converting a miss into
    ``PermissionDenied`` — see ``get_object_or_permission_error``.

    Because ``resolve_for_user_with_perms`` is overridden and never calls
    ``super()``, the parent's ``self.target`` dispatch never runs.  The
    ``target`` argument is therefore inert for this extension; it is accepted
    only to keep the signature compatible with the base class.

    Parameters
    ----------
    organization_field : str | Sequence[str] | None
        Field path(s) from *model* to the owning organization —
        ``"organization_id"`` for a direct FK, ``"note__organization_id"``
        for an indirect one.  Several paths are OR'd together, for models
        reachable through more than one relation.  ``None`` opts out of org
        scoping entirely and must be justified in a comment at the call
        site: it means the records are shared across organizations.
    allow_implicit_org : bool
        When the header is absent, adopt the caller's only organization
        instead of refusing.  For app builds predating #2330; removed by
        #2345.
    """

    def __init__(
        self,
        perms: Union[list[str], str],
        *,
        model: Type[Model],
        organization_field: Union[str, Sequence[str], None],
        allow_implicit_org: bool = False,
        message: Optional[str] = None,
        use_directives: bool = True,
        target: Optional[PermTarget] = None,
        any_perm: bool = True,
        perm_checker: Optional[Callable[[Info, UserType], Callable[[PermDefinition], bool]]] = None,
        obj_perm_checker: Optional[Callable[[Info, UserType], Callable[[PermDefinition, Any], bool]]] = None,
        with_anonymous: bool = True,
        with_superuser: bool = False,
    ) -> None:
        super().__init__(
            perms=perms,
            # Strawberry's default ("You don't have permission to access this
            # app.") names neither the record nor the organization.  Match
            # HasOrgPerm so a client gets the same denial either way.
            message=message or "You do not have permission to perform this action in this organization.",
            use_directives=use_directives,
            fail_silently=False,
            target=target,
            any_perm=any_perm,
            perm_checker=perm_checker,
            obj_perm_checker=obj_perm_checker,
            with_anonymous=with_anonymous,
            with_superuser=with_superuser,
        )
        self.model = model
        self.allow_implicit_org = allow_implicit_org

        if organization_field is None:
            self.organization_fields: Optional[list[str]] = None
        elif isinstance(organization_field, str):
            self.organization_fields = [organization_field]
        else:
            self.organization_fields = list(organization_field)
            if not self.organization_fields:
                raise ValueError("organization_field must name at least one path, or be None to opt out.")

    def _prepare_qs(self, info: Info) -> QuerySet[Model]:
        user = get_current_user(info)
        qs: QuerySet[Model] = filter_for_user(self.model._default_manager.all(), user, self.permissions)

        if self.organization_fields is None:
            return qs

        # Raises DjangoNoPermission when the header is required and absent.
        # Safe here because _prepare_qs runs under resolve_for_user_with_perms,
        # inside the frame where the framework catches that signal.
        org_id = resolve_organization_id(info, allow_implicit=self.allow_implicit_org)

        org_q = reduce(or_, (Q(**{f: org_id}) for f in self.organization_fields))

        if any(LOOKUP_SEP in f for f in self.organization_fields):
            # Filter through a subquery rather than a join.  A traversal may be
            # multi-valued (ServiceRequest reaches its org through two reverse
            # m2m paths) and would return the same row once per matching join
            # row, turning a later .get() into MultipleObjectsReturned.  ``IN``
            # is a semi-join, so the duplicates stay inside the subquery and
            # never need a DISTINCT over every selected column.
            #
            # Being wrong about the branch costs nothing: both are correct for
            # either shape, so the test only decides which plan we ask for.
            qs = qs.filter(pk__in=self.model._default_manager.filter(org_q).values("pk"))
        else:
            qs = qs.filter(org_q)

        return qs

    def resolve_for_user_with_perms(
        self,
        resolver: Callable,
        user: UserType | None,
        *,
        info: Info,
        source: Any,
    ) -> Any:
        """Prepare the queryset, then skip the return-value permission check.

        Some mutations return a different type than ``self.model`` (e.g.
        ``ServiceRequestType`` while checking ``NotePermissions.CHANGE``), so
        the parent's return-value check would fail on the mismatched type.
        Instead, mutations enforce access control via ``qs.get()`` with an
        explicit ``DoesNotExist → PermissionDenied``.

        The queryset is built *here* rather than in a ``resolve`` override
        so that a missing org header raises where strawberry-django catches
        it.  ``resolve`` runs before the framework's try/except, so a denial
        raised there escapes as an untyped error.
        """
        if user is None:
            # DjangoNoPermission is the strawberry-django internal signal;
            # PermissionDenied would bypass the framework's error handling.
            raise DjangoNoPermission

        info.context.qs = self._prepare_qs(info)

        return resolver()

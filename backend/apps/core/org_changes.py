"""
Changements de structure faits par le CEO : nommer le chef d'un service, le
laisser vacant, changer son rattachement. Une seule règle pour les lignes
hiérarchiques (`User.manager`), quel que soit l'écran d'où vient la demande :

- le chef d'un service rend compte au chef le plus proche au-dessus (sinon au CEO) ;
- les membres qui relevaient de l'ancien chef passent sous le nouveau ;
- un service sans chef fait remonter les siens au chef le plus proche au-dessus.
"""
from django.db import transaction

from apps.core.models import Department, User


class OrgChangeError(ValueError):
    """Changement refusé, avec un message à montrer tel quel."""


def head_above(department, exclude_id=None):
    """Chef le plus proche au-dessus du service (le service exclu), sinon le CEO."""
    seen = set()
    d = department.parent
    while d is not None and d.id not in seen:
        seen.add(d.id)
        if d.manager_id and d.manager_id != exclude_id:
            return d.manager
        d = d.parent
    ceo = User.objects.filter(company_id=department.company_id, role=User.Role.COMPANY_ADMIN, is_active=True)
    if exclude_id:
        ceo = ceo.exclude(pk=exclude_id)
    return ceo.order_by("id").first()


def head_of(department, exclude_id=None):
    """Chef du service lui-même s'il en a un, sinon celui d'au-dessus."""
    if department.manager_id and department.manager_id != exclude_id:
        return department.manager
    return head_above(department, exclude_id)


@transaction.atomic
def appoint_head(department, person):
    """Nomme `person` chef de `department` et réaligne les responsables."""
    if person.company_id != department.company_id:
        raise OrgChangeError("Cette personne n'appartient pas à l'entreprise de ce service.")
    if person.role not in (User.Role.MEMBER, User.Role.MANAGER):
        raise OrgChangeError("Seul un manager ou un collaborateur peut être nommé chef d'un service.")
    if not person.is_active:
        raise OrgChangeError(f"{person.get_full_name()} a un compte bloqué : débloquez-le avant d'en faire le chef d'un service.")
    old = department.manager
    if old is not None and old.id == person.id and person.department_id == department.id:
        return
    # Services qu'il dirigeait ailleurs : ils deviennent vacants, ses anciens
    # rattachés remontent au chef le plus proche au-dessus de leur service.
    for other in Department.objects.filter(manager=person).exclude(pk=department.pk):
        other.manager = None
        other.save(update_fields=["manager"])
        User.objects.filter(manager=person, department=other).exclude(pk=person.pk).update(
            manager=head_of(other, exclude_id=person.id)
        )
        _realign_children(other)
    department.manager = person
    department.save(update_fields=["manager"])
    person.department = department
    if person.role == User.Role.MEMBER:
        person.role = User.Role.MANAGER
    person.manager = head_above(department, exclude_id=person.id)
    person.save(update_fields=["department", "role", "manager"])
    # Ceux qui relevaient de l'ancien chef dans ce service (lui compris s'il y
    # reste) et les chefs des services rattachés passent sous le nouveau.
    if old is not None and old.id != person.id:
        User.objects.filter(manager=old, department=department).exclude(pk=person.pk).update(manager=person)
        if old.department_id == department.id:
            old.manager = person
            old.save(update_fields=["manager"])
    _realign_children(department)


@transaction.atomic
def vacate_head(department):
    """Laisse le service sans chef : ses rattachés remontent d'un niveau."""
    old = department.manager
    if old is None:
        return
    department.manager = None
    department.save(update_fields=["manager"])
    User.objects.filter(manager=old, department=department).exclude(pk=old.pk).update(manager=head_above(department))
    _realign_children(department)


@transaction.atomic
def realign_after_move(department):
    """Après un changement de rattachement : le chef du service (ou, sans chef,
    ses membres) rend compte au chef le plus proche de sa nouvelle place."""
    above = head_above(department)
    if department.manager_id:
        User.objects.filter(pk=department.manager_id).update(manager=above)
    else:
        User.objects.filter(department=department).exclude(manager__department=department).update(manager=above)
        _realign_children(department)


def _realign_children(department, target=None, seen=None):
    """Chefs des services rattachés ; à travers un service sans chef, on descend
    jusqu'aux chefs suivants (ses membres remontent au même responsable)."""
    target = target or head_of(department)
    seen = seen if seen is not None else {department.id}
    for child in Department.objects.filter(parent=department):
        if child.id in seen:
            continue
        seen.add(child.id)
        if child.manager_id:
            User.objects.filter(pk=child.manager_id).update(manager=target)
        else:
            User.objects.filter(department=child).exclude(manager__department=child).update(manager=target)
            _realign_children(child, target, seen)

"""Portée hiérarchique d'un encadrant.

Une direction est composée de services (`Department.parent`), qui peuvent
eux-mêmes contenir des sous-services, sans limite de profondeur. Un encadrant
couvre son département **et** tout ce qui en dépend, à tous les niveaux : le
directeur toute sa direction, un chef de service son service et ses
sous-services. Toutes les vues qui bornaient leur
requête à `department__manager=user` doivent passer par ici : dupliquer la
règle, c'est prendre le risque qu'un module l'applique et pas un autre — au
mieux un directeur qui ne voit plus la moitié de sa direction, au pire une
fuite de portée.
"""
from apps.core.models import Department


def descendant_ids(root_ids, company_id=None) -> list[int]:
    """Départements `root_ids` et tous ceux qui en dépendent, à toute profondeur.
    Une requête par niveau ; un ensemble « déjà vu » coupe toute boucle que des
    données anciennes contiendraient."""
    seen, frontier = set(), [i for i in root_ids if i is not None]
    order = []
    while frontier:
        fresh = [i for i in frontier if i not in seen]
        seen.update(fresh)
        order.extend(fresh)
        if not fresh:
            break
        qs = Department.objects.filter(parent_id__in=fresh)
        if company_id is not None:
            qs = qs.filter(company_id=company_id)
        frontier = list(qs.values_list("id", flat=True))
    return order


def ancestor_ids(department) -> list[int]:
    """Départements au-dessus de `department`, du parent direct à la direction."""
    out, seen = [], set()
    parent_id = department.parent_id
    while parent_id and parent_id not in seen:
        seen.add(parent_id)
        out.append(parent_id)
        parent_id = Department.objects.filter(pk=parent_id).values_list("parent_id", flat=True).first()
    return out


def managed_department_ids(user) -> list[int]:
    """Départements encadrés par `user` : ceux dont il est le manager, plus tout
    ce qui en dépend, à toute profondeur."""
    own = list(Department.objects.filter(manager=user).values_list("id", flat=True))
    if not own:
        return []
    return descendant_ids(own, getattr(user, "company_id", None))


def manages_department(user, department) -> bool:
    """Vrai si `user` encadre ce département — directement, ou parce qu'il
    encadre l'un des départements dont il dépend, à n'importe quel niveau."""
    if department is None:
        return False
    if department.manager_id == user.id:
        return True
    above = ancestor_ids(department)
    return bool(above) and Department.objects.filter(pk__in=above, manager=user).exists()


def manages_user(actor, target) -> bool:
    """Vrai si `actor` encadre `target` par son département de rattachement."""
    if target.department_id is None:
        return False
    return target.department_id in managed_department_ids(actor)


SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
PEER_PARAM = "peer_direction"


def peer_directions(user, rubrics=None):
    """Directions que le CEO a autorisé `user` (un directeur) à consulter en
    lecture seule — toutes rubriques confondues, ou l'une des `rubrics` données.
    Sans autorisation explicite, la liste est vide."""
    from apps.core.models import PeerAccess

    granted = [
        a.department_id
        for a in PeerAccess.objects.filter(viewer=user)
        if rubrics is None or set(a.rubrics) & set(rubrics)
    ]
    own = set(managed_department_ids(user))
    return Department.objects.filter(
        pk__in=granted, company_id=user.company_id, manager__role=user.Role.MANAGER
    ).exclude(id__in=own).select_related("manager")


def _peer_direction(request, rubrics=None):
    """Direction pair demandée (`?peer_direction=<id>`), si le lecteur est un
    directeur, que la requête est en lecture et que le CEO l'y autorise."""
    user = request.user
    raw = request.query_params.get(PEER_PARAM)
    if user.role != user.Role.MANAGER or request.method not in SAFE_METHODS or not raw or not str(raw).isdigit():
        return None
    return peer_directions(user, rubrics).filter(pk=int(raw)).first()


def viewing_peer(request, rubrics=None) -> bool:
    """Vrai quand la requête consulte une autre direction : la vue prend alors
    la place de la sienne (on ne mélange pas les deux équipes)."""
    return _peer_direction(request, rubrics) is not None


def readable_department_ids(request, rubrics=None) -> list[int]:
    """Périmètre de LECTURE d'un directeur : le sien, ou — s'il le demande
    (`?peer_direction=<id>`), en lecture seulement et avec l'accord du CEO pour
    la rubrique concernée — celui d'une autre direction, services compris. Les
    écritures restent bornées à `managed_department_ids` : consulter un pair ne
    donne aucun droit d'édition."""
    peer = _peer_direction(request, rubrics)
    if peer is None:
        return managed_department_ids(request.user)
    return descendant_ids([peer.id], peer.company_id)


def heads_by_department(company_id):
    """{département: son chef} et {département: son parent}, pour l'entreprise."""
    from apps.core.models import Department

    rows = list(Department.objects.filter(company_id=company_id).values_list("id", "manager_id", "parent_id"))
    return {d: m for d, m, _ in rows if m}, {d: p for d, _, p in rows}


def team_of(user_id, department_id, heads, parents):
    """Équipe dont une personne fait partie : son département, sauf si elle en
    est le chef — elle compte alors dans l'équipe du niveau au-dessus (None
    pour le chef d'une direction de premier niveau). Le directeur n'est jamais
    compté dans l'équipe qu'il dirige."""
    if department_id is not None and heads.get(department_id) == user_id:
        return parents.get(department_id)
    return department_id


def responses_of_team(qs, team):
    """Réponses (PSI, eNPS) à compter pour `team`, comme à l'écran : celles du
    chef de l'équipe vont à l'équipe du dessus, celles des chefs de ses
    services directs comptent dans la sienne. `qs` est déjà filtré par
    entreprise, campagne et portée."""
    heads, parents = heads_by_department(team.company_id)
    children = [d for d, p in parents.items() if p == team.id]
    # Candidats : réponses notant l'équipe ou un service direct (lecture du
    # jour), et réponses figées comptées dans l'équipe, où qu'elles notent.
    from django.db.models import Q
    qs = qs.filter(Q(team__in=[team.id] + children) | Q(team_frozen=True, counted_team=team))
    return [r for r in qs if counted_team_of(r, heads, parents) == team.id]


def counted_team_of(response, heads, parents):
    """Équipe où compte une réponse PSI/eNPS : celle figée à la réponse, sinon
    (réponse créée en masse) celle que donne l'organigramme du jour."""
    if getattr(response, "team_frozen", False):
        return response.counted_team_id
    return team_of(response.respondent_id, response.team_id, heads, parents)


def is_from_head(response, heads):
    """Vrai si une réponse de cohésion vient du chef de l'équipe notée."""
    if getattr(response, "team_frozen", False):
        return response.from_head
    return response.team_id is not None and heads.get(response.team_id) == response.respondent_id


def without_head(qs, team):
    """Réponses de cohésion d'une équipe sans celle de son chef : figée à la
    réponse, ou lue d'après l'organigramme du jour pour une réponse non figée."""
    from django.db.models import Q
    qs = qs.exclude(team_frozen=True, from_head=True)
    if team.manager_id:
        qs = qs.exclude(Q(team_frozen=False) & Q(respondent_id=team.manager_id))
    return qs

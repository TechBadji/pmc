"""
Peuple le 360° Feedback d'une entreprise de démonstration, une campagne par
année : auto-évaluation, avis du manager, de deux ou trois pairs et des
collaborateurs directs, pour chaque personne.

Chaque personne a un profil stable d'une année à l'autre (niveau de base,
familles fortes et faibles, tendance à se surestimer ou se sous-estimer) et
progresse légèrement chaque année ; les observateurs notent autour de ce
profil, avec leur propre sévérité. Les commentaires sont tirés de phrases
rattachées aux familles fortes et faibles de la personne.

    python manage.py seed_feedback360 --company pmc-demo --years 2022 2023 2024 2025
    python manage.py seed_feedback360 --company pmc-demo --years 2025 --reset

Une campagne « Année AAAA » (close) est créée pour chaque année sans campagne ;
sinon la campagne existante de l'année est reprise. Sans --reset, les avis
360° Feedback déjà présents sur ces campagnes sont laissés tels quels.
"""
import random
from datetime import date

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.core.models import Company, User
from apps.evaluations import feedback360_framework as fwm
from apps.evaluations.models import EvaluationCampaign, Feedback360
from apps.evaluations.views import Feedback360ViewSet

POSITIVE = {
    "analysis": ["Analyse les dossiers avec beaucoup de rigueur avant de décider.", "Ses décisions sont toujours argumentées et bien expliquées.", "Une vraie référence technique dans son domaine."],
    "organisation": ["Très bien organisé(e), ses dossiers sont toujours à jour.", "Anticipe les échéances et tient ses délais.", "Apporte régulièrement des idées nouvelles."],
    "self": ["Garde son calme dans les périodes de forte pression.", "S'adapte vite aux changements d'organisation.", "Persévérant(e), ne lâche rien face aux difficultés."],
    "integrity": ["Fiable : ce qui est promis est tenu.", "Discret(ète) et respectueux(se) de la confidentialité.", "Traite chacun avec équité."],
    "relations": ["Crée un bon climat dans l'équipe.", "À l'écoute des autres, toujours prêt(e) à aider.", "Travaille facilement avec les autres directions."],
    "engagement": ["Très investi(e), exigeant(e) sur la qualité du travail rendu.", "Prend des initiatives sans attendre qu'on le lui demande.", "Assume ses responsabilités, y compris quand ça ne va pas."],
    "communication": ["Communique clairement, sait aller à l'essentiel.", "Sait convaincre et emporter l'adhésion.", "Donne des retours constructifs."],
}
IMPROVE = {
    "analysis": ["Prendre davantage de recul avant de réagir.", "Approfondir l'analyse avant de trancher.", "Partager davantage ses connaissances avec l'équipe."],
    "organisation": ["Mieux hiérarchiser ses priorités.", "Prendre de la hauteur sur les enjeux globaux de l'entreprise.", "Formaliser davantage le suivi de ses projets."],
    "self": ["Mieux gérer le stress dans les périodes chargées.", "Accepter plus facilement les changements de dernière minute.", "Porter un regard plus critique sur son propre travail."],
    "integrity": ["Faire preuve de plus d'humilité dans les échanges.", "Être plus ouvert(e) aux points de vue différents.", "Veiller à traiter tout le monde de la même façon."],
    "relations": ["Mieux coopérer avec les autres équipes.", "Intervenir plus tôt pour désamorcer les tensions.", "Être plus attentif(ve) aux besoins des autres."],
    "engagement": ["Se fixer des objectifs plus ambitieux.", "Se rendre plus disponible pour l'équipe.", "Prendre plus d'initiatives."],
    "communication": ["S'affirmer davantage en réunion.", "Écouter jusqu'au bout avant de répondre.", "Être plus synthétique dans ses présentations."],
}
# Référentiel SUNU (principes CAP et cinq valeurs).
POSITIVE.update({
    "collaboration": ["Pense toujours à l'intérêt collectif avant celui de son service.", "Partage l'information sans qu'on ait à la demander.", "Répond présent quand l'équipe est sous pression."],
    "autonomy": ["Assume ses décisions, y compris quand elles ne réussissent pas.", "Ose proposer et tester de nouvelles approches.", "Décide sur la base des chiffres, pas des impressions."],
    "performance": ["Très à l'écoute des clients et des partenaires.", "Chaque action est reliée aux priorités de l'entreprise.", "Suit de près l'impact de ses actions."],
    "values": ["Le client est toujours au centre de ses décisions.", "Respectueux(se) de chacun, valorise le travail des autres.", "D'une intégrité irréprochable."],
})
IMPROVE.update({
    "collaboration": ["Partager davantage l'information avec les autres directions.", "Mieux soutenir les collègues dans les périodes chargées.", "Capitaliser davantage sur l'expérience des autres."],
    "autonomy": ["Prendre davantage de décisions sans attendre la validation.", "Oser davantage, quitte à se tromper.", "Mieux s'appuyer sur les faits avant de décider."],
    "performance": ["Mesurer plus systématiquement l'impact de ses actions.", "Relier davantage ses actions aux priorités stratégiques.", "Être plus à l'écoute des attentes des clients."],
    "values": ["Oser davantage innover dans ses façons de faire.", "Valoriser plus souvent la contribution de l'équipe.", "Placer encore plus le client au centre."],
})
# Référentiel général v2.
POSITIVE.update({
    "results": ["Tient ses engagements de délais, et prévient tôt quand ça coince.", "Un travail toujours abouti, on n'a pas à repasser derrière.", "Les clients internes sont ravis de travailler avec elle ou lui."],
    "thinking": ["Décide vite, avec les bons chiffres.", "Voit toujours l'impact au-delà de son service.", "Anticipe les risques bien avant les autres."],
    "adapt": ["Demande des retours et en tient vraiment compte.", "La première à adopter les nouveaux outils, y compris l'IA.", "Reste calme quand tout s'accélère."],
    "collaborate": ["Travaille sans esprit de territoire avec les autres directions.", "Fait une place à chacun en réunion.", "Toujours joignable et fiable, même à distance."],
    "communicate": ["Va droit à l'essentiel.", "Ose dire les choses, avec respect.", "Ses retours sont précis et utiles."],
    "integrity_v2": ["Fait ce qu'elle ou il dit.", "Reconnaît ses erreurs sans détour.", "D'une équité exemplaire."],
    "manager": ["Donne un cap clair et explique le pourquoi.", "Délègue vraiment et fait confiance.", "On ose tout dire dans son équipe."],
    "leader": ["Porte une vision qui donne envie.", "Arbitre toujours dans l'intérêt de l'entreprise.", "Incarne la culture qu'il ou elle demande."],
})
IMPROVE.update({
    "results": ["Mieux tenir les délais annoncés.", "Relier davantage son travail aux résultats de l'entreprise.", "Prendre plus en compte les attentes des clients internes."],
    "thinking": ["Décider plus vite, sans attendre la certitude.", "S'appuyer davantage sur les données.", "Regarder l'impact de ses choix sur les autres équipes."],
    "adapt": ["Demander plus souvent des retours.", "S'approprier plus vite les nouveaux outils numériques.", "Garder son calme dans les périodes tendues."],
    "collaborate": ["Aborder les désaccords directement plutôt qu'en aparté.", "Laisser plus de place aux idées des autres.", "Être plus réactif(ve) en travail à distance."],
    "communicate": ["Être plus concis(e).", "Écouter jusqu'au bout avant de répondre.", "Oser dire les choses à sa hiérarchie."],
    "integrity_v2": ["Tenir davantage ses engagements.", "Reconnaître plus facilement ses erreurs.", "Veiller à l'équité entre les membres de l'équipe."],
    "manager": ["Déléguer davantage.", "Prendre plus de temps pour développer chacun.", "Traiter plus tôt les difficultés d'équipe."],
    "leader": ["Partager davantage sa vision.", "Conduire les transformations jusqu'au bout.", "Arbitrer plus franchement entre directions."],
})
STOP = ["Arrêter de tout valider soi-même.", "Arrêter les réunions sans décision.", "Arrêter de répondre aux courriels tard le soir.",
        "Arrêter de reporter les sujets difficiles.", "Arrêter de couper la parole en réunion.", "Arrêter de reprendre les dossiers délégués.",
        "Arrêter de tout traiter en urgence.", "Arrêter de garder l'information pour soi."]
HORIZON = ["La capacité à déléguer et à faire grandir les autres.", "La vision d'ensemble et l'aisance avec les données.",
           "L'influence au-delà de son équipe.", "La prise de parole devant les instances de direction.",
           "La conduite du changement dans un contexte incertain.", "La maîtrise des outils numériques et de l'IA.",
           "La capacité à arbitrer vite entre des priorités concurrentes.", "Le développement d'un réseau transverse solide."]
EXAMPLE = ["Lors de la clôture trimestrielle, a réorganisé l'équipe en deux jours pour tenir l'échéance.",
           "A débloqué un désaccord entre deux directions en réunissant tout le monde autour des chiffres.",
           "A lancé un pilote d'outil d'IA qui a fait gagner une demi-journée par semaine à l'équipe.",
           "A repris un client mécontent et l'a convaincu de renouveler son contrat.",
           "A accueilli et formé deux nouvelles recrues en un mois, sans retard sur les dossiers.",
           "A osé signaler en comité un risque que personne n'avait vu ; le projet a été recadré à temps.",
           "A animé l'atelier de retour d'expérience après l'incident de mars, sans chercher de coupable.",
           "A simplifié le reporting mensuel : deux jours de travail en moins pour toute l'équipe."]
OTHER = ["RAS", "Bonne continuation.", "Une personne sur qui l'on peut compter.", "Un bel état d'esprit, à encourager.", ""]


def clamp(v):
    return max(1, min(5, int(round(v))))


class Command(BaseCommand):
    help = "Peuple le 360° Feedback d'une entreprise de démonstration, une campagne par année."

    def add_arguments(self, parser):
        parser.add_argument("--company", required=True, help="Slug ou nom exact de l'entreprise.")
        parser.add_argument("--years", type=int, nargs="+", required=True)
        parser.add_argument("--reset", action="store_true", help="Remplace les avis 360° Feedback existants de ces campagnes.")
        parser.add_argument("--seed", type=int, default=360)

    @transaction.atomic
    def handle(self, *args, **opts):
        company = Company.objects.filter(slug=opts["company"]).first() or Company.objects.filter(name=opts["company"]).first()
        if company is None:
            raise CommandError(f"Entreprise introuvable : {opts['company']}")
        people = list(User.objects.filter(company=company, is_active=True).select_related("department", "department__manager").order_by("id"))
        if len(people) < 3:
            raise CommandError("Pas assez de personnes dans cette entreprise.")
        rnd = random.Random(opts["seed"])
        fw = fwm.for_company(company)
        self.stdout.write(f"Référentiel : {fw.label}")
        group_keys = [g["key"] for g in fw.groups if not g.get("module")]
        profiles = {}
        for p in people:
            strong, weak = rnd.sample(group_keys, 2)
            profiles[p.id] = {
                "base": rnd.uniform(3.2, 4.3),
                "strong": strong,
                "weak": weak,
                "self_bias": rnd.choice([-0.6, -0.3, 0, 0.3, 0.6]),
                "items": {k: rnd.uniform(-0.4, 0.4) for g in fw.all_groups for k, _l, _q in g["items"]},
            }
        by_id = {p.id: p for p in people}

        def manager_of(p):
            if p.manager_id and p.manager_id in by_id:
                return by_id[p.manager_id]
            if p.department_id and p.department.manager_id and p.department.manager_id != p.id and p.department.manager_id in by_id:
                return by_id[p.department.manager_id]
            return None

        total = 0
        for index, year in enumerate(sorted(opts["years"])):
            campaign = EvaluationCampaign.objects.filter(company=company, start_date__year=year).order_by("start_date").first()
            if campaign is None:
                campaign = EvaluationCampaign.objects.create(
                    company=company, name=f"Année {year}", start_date=date(year, 1, 1), end_date=date(year, 12, 31), is_closed=True, closed_on=date(year, 12, 31),
                )
            existing = Feedback360.objects.filter(campaign=campaign, kind=Feedback360.Kind.FEEDBACK)
            if opts["reset"]:
                existing.delete()
            elif existing.exists():
                self.stdout.write(f"{campaign.name} : {existing.count()} avis déjà présents, campagne laissée telle quelle.")
                continue
            created = 0
            for subject in people:
                prof = profiles[subject.id]
                fs = fw.for_subject(subject)
                progress = 0.12 * index
                mgr = manager_of(subject)
                peers = [p for p in people if p.id != subject.id and p.id != getattr(mgr, "id", None)
                         and ((subject.manager_id and p.manager_id == subject.manager_id) or (subject.department_id and p.department_id == subject.department_id))
                         and p.manager_id != subject.id]
                observers = [(subject, prof["self_bias"])]
                if mgr:
                    observers.append((mgr, rnd.uniform(-0.3, 0.1)))
                observers += [(p, rnd.uniform(-0.4, 0.3)) for p in rnd.sample(peers, min(len(peers), rnd.choice([2, 3])))]
                observers += [(r, rnd.uniform(-0.1, 0.5)) for r in people if r.manager_id == subject.id][:5]
                for author, severity in observers:
                    ratings = {}
                    for g in fs.groups:
                        shift = 0.6 if g["key"] == prof["strong"] else -0.7 if g["key"] == prof["weak"] else 0
                        for key, _l, _q in g["items"]:
                            v = prof["base"] + progress + shift + prof["items"][key] + severity + rnd.gauss(0, 0.45)
                            ratings[key] = clamp(v)
                    if author.id != subject.id:
                        for key in rnd.sample(fs.item_keys, rnd.choice([0, 1, 2, 3])):
                            ratings[key] = fwm.NOT_OBSERVED
                    ranked = sorted(fs.item_keys, key=lambda k: ratings[k] + rnd.random() * 0.9)
                    rated = [k for k in ranked if ratings[k] != fwm.NOT_OBSERVED]
                    improvements, strengths = rated[:3], rated[-3:]
                    overall = clamp(prof["base"] + progress + severity + rnd.gauss(0, 0.3))
                    pos = POSITIVE[prof["strong"]] + POSITIVE[fs.items[strengths[-1]][0]]
                    neg = IMPROVE[prof["weak"]] + IMPROVE[fs.items[improvements[0]][0]]
                    extra = {}
                    if fs.v2:
                        snapshot = {k: clamp(prof["base"] + progress + severity + rnd.gauss(0, 0.5)) for k, _l, _q in fwm.SNAPSHOT}
                        overall = round(sum(snapshot.values()) / len(snapshot))
                        directions = {}
                        for g in fs.groups:
                            mean = sum(ratings[k] for k, _l, _q in g["items"] if ratings[k]) / max(1, sum(1 for k, _l, _q in g["items"] if ratings[k]))
                            want_more = 0.75 if g["key"] == prof["weak"] else 0.15 if g["key"] == prof["strong"] else 0.35
                            want_more += 0.25 * (3.6 - mean)
                            roll = rnd.random()
                            directions[g["key"]] = "more" if roll < want_more else ("less" if roll > 0.94 else "keep")
                        extra = {"snapshot": snapshot, "directions": directions}
                        if author.id != subject.id:
                            extra["context"] = {"duration": rnd.choice(["lt6m", "6_12m", "1_3y", "1_3y", "gt3y"]),
                                                "frequency": rnd.choice(["daily", "daily", "weekly", "weekly", "monthly", "rarely"])}
                        texts = {}
                        if rnd.random() < 0.45:
                            texts["horizon"] = rnd.choice(HORIZON)
                        if rnd.random() < 0.35:
                            texts["example"] = rnd.choice(EXAMPLE)
                        if texts:
                            extra["texts"] = texts
                    Feedback360.objects.create(
                        company=company, campaign=campaign, subject=subject, author=author, kind=Feedback360.Kind.FEEDBACK,
                        relation=Feedback360ViewSet._relation(author, subject),
                        answers={"ratings": ratings, "overall": overall, "strengths": strengths, "improvements": improvements,
                                 **extra, "framework": fw.key},
                        text_a=rnd.choice(pos) if rnd.random() < 0.8 else "",
                        text_b=rnd.choice(neg) if rnd.random() < 0.75 else "",
                        text_c=(rnd.choice(STOP) if rnd.random() < 0.4 else "") if fs.v2 else (rnd.choice(OTHER) if rnd.random() < 0.3 else ""),
                    )
                    created += 1
            total += created
            self.stdout.write(f"{campaign.name} : {created} avis créés pour {len(people)} personnes.")
        self.stdout.write(self.style.SUCCESS(f"Terminé : {total} avis 360° Feedback créés."))

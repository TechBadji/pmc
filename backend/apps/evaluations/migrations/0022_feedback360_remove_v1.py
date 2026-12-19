from django.db import migrations


def delete_v1(apps, schema_editor):
    """Supprime les avis 360° Feedback de l'ancien référentiel (42 comportements,
    et ceux d'avant, à 6 notes) : seuls restent ceux du référentiel v2 et de la
    maison SUNU."""
    Feedback360 = apps.get_model("evaluations", "Feedback360")
    stale = [
        pk for pk, answers in Feedback360.objects.filter(kind="FEEDBACK").values_list("pk", "answers")
        if not (isinstance(answers, dict) and answers.get("framework") in ("v2", "sunu"))
    ]
    Feedback360.objects.filter(pk__in=stale).delete()


class Migration(migrations.Migration):
    dependencies = [("evaluations", "0021_feedforward_participants")]

    operations = [
        migrations.RunPython(delete_v1, migrations.RunPython.noop),
        migrations.RemoveField(model_name="feedback360", name="scores"),
    ]

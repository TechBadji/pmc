from django.db import migrations


def delete_old_sunu(apps, schema_editor):
    """Supprime les avis du premier questionnaire SUNU (16 comportements, sans
    instantané) : le référentiel SUNU est désormais le général + la rubrique CAP."""
    Feedback360 = apps.get_model("evaluations", "Feedback360")
    old = [
        pk for pk, answers in Feedback360.objects.filter(kind="FEEDBACK").values_list("pk", "answers")
        if isinstance(answers, dict) and answers.get("framework") == "sunu" and "snapshot" not in answers
    ]
    Feedback360.objects.filter(pk__in=old).delete()


class Migration(migrations.Migration):
    dependencies = [("evaluations", "0022_feedback360_remove_v1")]

    operations = [migrations.RunPython(delete_old_sunu, migrations.RunPython.noop)]

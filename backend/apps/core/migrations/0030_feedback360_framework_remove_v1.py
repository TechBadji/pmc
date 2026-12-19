from django.db import migrations, models


def to_v2(apps, schema_editor):
    apps.get_model("core", "Company").objects.exclude(feedback360_framework__in=("v2", "sunu")).update(feedback360_framework="v2")


class Migration(migrations.Migration):
    dependencies = [("core", "0029_feedback360_framework_v2")]

    operations = [
        migrations.RunPython(to_v2, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="company",
            name="feedback360_framework",
            field=models.CharField(
                choices=[
                    ("v2", "Référentiel général v2 (tronc commun + modules Manager et Dirigeant)"),
                    ("sunu", "Maison SUNU : principes CAP et cinq valeurs"),
                ],
                default="v2", max_length=20, verbose_name="Référentiel du 360° Feedback",
            ),
        ),
    ]

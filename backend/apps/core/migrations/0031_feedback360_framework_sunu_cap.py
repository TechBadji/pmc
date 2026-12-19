from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0030_feedback360_framework_remove_v1")]

    operations = [
        migrations.AlterField(
            model_name="company",
            name="feedback360_framework",
            field=models.CharField(
                choices=[
                    ("v2", "Référentiel général v2 (tronc commun + modules Manager et Dirigeant)"),
                    ("sunu", "Maison SUNU : référentiel général + rubrique CAP"),
                ],
                default="v2", max_length=20, verbose_name="Référentiel du 360° Feedback",
            ),
        ),
    ]

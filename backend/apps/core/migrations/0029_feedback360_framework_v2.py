from django.db import migrations, models


def to_v2(apps, schema_editor):
    """Les entreprises au référentiel général passent au v2, sauf celles qui ont
    déjà des avis saisis avec le v1 (ils resteraient sinon masqués)."""
    Company = apps.get_model("core", "Company")
    Feedback360 = apps.get_model("evaluations", "Feedback360")
    for company in Company.objects.filter(feedback360_framework="standard"):
        used = any(
            isinstance(a, dict) and isinstance(a.get("ratings"), dict) and a.get("framework", "standard") == "standard"
            for a in Feedback360.objects.filter(company=company, kind="FEEDBACK").values_list("answers", flat=True)
        )
        if not used:
            company.feedback360_framework = "v2"
            company.save(update_fields=["feedback360_framework"])


def back(apps, schema_editor):
    apps.get_model("core", "Company").objects.filter(feedback360_framework="v2").update(feedback360_framework="standard")


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0028_company_feedback360_framework"),
        ("evaluations", "0021_feedforward_participants"),
    ]

    operations = [
        migrations.AlterField(
            model_name="company",
            name="feedback360_framework",
            field=models.CharField(
                choices=[
                    ("v2", "Référentiel général v2 (tronc commun + modules Manager et Dirigeant)"),
                    ("standard", "Référentiel général v1 (42 comportements)"),
                    ("sunu", "Maison SUNU : principes CAP et cinq valeurs"),
                ],
                default="v2", max_length=20, verbose_name="Référentiel du 360° Feedback",
            ),
        ),
        migrations.RunPython(to_v2, back),
    ]

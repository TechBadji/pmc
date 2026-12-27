from rest_framework import serializers

from apps.core.serializer_fields import DecimalCommaMixin
from apps.core.validators import require_same_company

from .models import SkillItem, SkillMatrix


class SkillItemSerializer(DecimalCommaMixin, serializers.ModelSerializer):
    class Meta:
        model = SkillItem
        fields = ["id", "matrix", "name", "description", "weight", "order", "level_descriptors"]

    def validate_level_descriptors(self, value):
        """Vide, ou exactement cinq textes (niveaux 1 à 5), chacun rempli et raisonnable."""
        if value in (None, []):
            return []
        if not isinstance(value, list) or len(value) != 5:
            raise serializers.ValidationError(
                "La grille doit contenir exactement 5 descriptions, une par niveau de 1 à 5."
            )
        cleaned = []
        for level, text in enumerate(value, start=1):
            if not isinstance(text, str):
                raise serializers.ValidationError(f"Le niveau {level} doit être un texte.")
            text = text.strip()
            if not text:
                raise serializers.ValidationError(
                    f"Le niveau {level} est vide : décrivez ce qu'on observe à ce niveau, ou videz toute la grille."
                )
            if len(text) > 600:
                raise serializers.ValidationError(
                    f"Le niveau {level} dépasse 600 caractères ({len(text)}) : raccourcissez-le."
                )
            cleaned.append(text)
        return cleaned

    def validate(self, attrs):
        actor = self.context["request"].user
        matrix = attrs.get("matrix", getattr(self.instance, "matrix", None))
        require_same_company(actor, matrix=matrix)
        return attrs


class SkillMatrixSerializer(serializers.ModelSerializer):
    items = SkillItemSerializer(many=True, read_only=True)

    class Meta:
        model = SkillMatrix
        fields = ["id", "company", "department", "name", "type", "items", "created_at"]
        read_only_fields = ["id", "company", "created_at"]

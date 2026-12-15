import { Alert, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Evaluation, Paginated } from "@/api/types";
import MemberIndicators from "@/components/MemberIndicators";

/** Tableau de bord du collaborateur : sa dernière évaluation et son parcours. */
export default function MyPerformancePage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [evaluations, setEvaluations] = useState<Evaluation[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 50 } })
      // Seules ses propres évaluations : un collaborateur peut aussi en voir d'autres selon les droits.
      .then((r) => setEvaluations(r.data.results.filter((e) => e.user === user?.id)))
      .catch(() => setLoadError(true));
  }, [user?.id]);

  return (
    <Stack spacing={3}>
      <Stack spacing={0.5}>
        <Typography variant="h5" fontWeight={700} className="pmc-no-print">
          {t("myPerformance.greeting", { name: user?.full_name || user?.email })}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {user?.position} — {user?.department_name ?? t("myPerformance.noDepartment")}
        </Typography>
      </Stack>

      {loadError && <Alert severity="error">{t("common.loadError")}</Alert>}

      {evaluations && evaluations.length > 0 ? (
        <MemberIndicators evaluations={evaluations} />
      ) : (
        evaluations && <Typography color="text.secondary">{t("myPerformance.noEvaluation")}</Typography>
      )}
    </Stack>
  );
}

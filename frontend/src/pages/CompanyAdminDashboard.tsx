import { Alert, Stack } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import { leadershipLine } from "@/utils/leadership";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import LeadershipOverview from "@/components/LeadershipOverview";
import CeoRubricsBoard from "@/components/dashboard/CeoRubricsBoard";
import { lastEvaluationByUser as lastByUserOf } from "@/utils/performance";

export default function CompanyAdminDashboard() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);

  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const failed = () => setLoadError(true);
    apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 } }).then((r) => setDepartments(r.data.results)).catch(failed);
    apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } }).then((r) => setMembers(r.data.results)).catch(failed);
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } })
      .then((r) => setEvaluations(r.data.results))
      .catch(failed);
  }, []);

  // Dernière évaluation connue par collaborateur (même logique que
  // EvaluationsPage/ID3AMatrixPage) — sert de base aux moyennes par
  // département, plutôt que la seule évaluation du manager comme proxy.
  const lastEvaluationByUser = useMemo(() => lastByUserOf(evaluations), [evaluations]);


  // La ligne dirigeante : celle que l'entreprise a fixée, sinon tous ses managers.
  const { partners, directors } = leadershipLine(members, user?.id);
  // Effectif encadré par chaque directeur : dernière ligne du tableau de tête.
  const headcountByDirector = new Map<number, number>();
  departments.forEach((d) => {
    if (d.manager) headcountByDirector.set(d.manager, d.member_count);
  });

  return (
    <Stack spacing={3}>
      {loadError && <Alert severity="error">{t("common.loadError")}</Alert>}
      {user && (
        <LeadershipOverview
          root={user}
          people={directors}
          partners={partners}
          headcountById={headcountByDirector}
          lastEvaluationByUser={lastEvaluationByUser}
          allPeople={members}
          departments={departments}
        />
      )}

      <PageHeader title={t("dashboard.companyAdmin.title")} />
      {/* Une tuile par rubrique, chacune menant à sa page. */}
      <CeoRubricsBoard departments={departments} members={members} evaluations={evaluations} />
    </Stack>
  );
}

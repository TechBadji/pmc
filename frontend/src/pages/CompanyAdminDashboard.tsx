import GroupsOutlinedIcon from "@mui/icons-material/GroupsOutlined";
import InsightsOutlinedIcon from "@mui/icons-material/InsightsOutlined";
import TrendingUpOutlinedIcon from "@mui/icons-material/TrendingUpOutlined";
import WorkspacesOutlinedIcon from "@mui/icons-material/WorkspacesOutlined";
import { Alert, Stack } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import { leadershipLine } from "@/utils/leadership";
import { useNavigate } from "react-router-dom";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import LeadershipOverview from "@/components/LeadershipOverview";
import StatCard from "@/components/StatCard";
import { EXECUTIVE_BADGE_COLOR } from "@/theme";
import CeoIndicators from "@/components/CeoIndicators";
import { lastEvaluationByUser as lastByUserOf } from "@/utils/performance";

export default function CompanyAdminDashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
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

  const companyAvgAltitude = evaluations.length
    ? evaluations.reduce((s, e) => s + Number(e.altitude_percentage), 0) / evaluations.length
    : 0;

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
      <Stack direction="row" spacing={2} flexWrap="wrap">
        <StatCard label={t("common.department")} value={departments.length} icon={<WorkspacesOutlinedIcon />} onClick={() => navigate("/teams")} />
        <StatCard
          label={t("dashboard.companyAdmin.evaluatedMembers")}
          value={evaluations.length}
          color="#B23FA0"
          icon={<GroupsOutlinedIcon />}
        />
        <StatCard
          label={t("nav.directorsReview")}
          value={directors.length}
          color={EXECUTIVE_BADGE_COLOR}
          icon={<InsightsOutlinedIcon />}
          onClick={() => navigate("/directors-performance-review")}
        />
        <StatCard
          label={t("dashboard.companyAdmin.avgPerformance")}
          value={`${companyAvgAltitude.toFixed(0)}%`}
          color="#0ca30c"
          icon={<TrendingUpOutlinedIcon />}
        />
      </Stack>

      {/* La liste des départements est dans « Équipes » ; ici, ce qui compte pour le dirigeant. */}
      <CeoIndicators departments={departments} members={members} evaluations={evaluations} />
    </Stack>
  );
}

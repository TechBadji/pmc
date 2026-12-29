import { Alert, Button, Stack } from "@mui/material";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import { leadershipLine } from "@/utils/leadership";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import LeadershipOverview from "@/components/LeadershipOverview";
import CeoRubricsBoard, { type DirectionScope } from "@/components/dashboard/CeoRubricsBoard";
import { lastEvaluationByUser as lastByUserOf } from "@/utils/performance";

export default function CompanyAdminDashboard() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);

  const [loadError, setLoadError] = useState(false);
  // Directeur choisi dans l'organigramme : le tableau de bord passe sur sa direction ; un second clic revient à l'entreprise.
  const [directorId, setDirectorId] = useState<number | null>(null);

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

  const direction: DirectionScope | null = useMemo(() => {
    if (directorId === null) return null;
    const roots = departments.filter((d) => d.manager === directorId);
    const root = roots.find((d) => d.parent === null) ?? roots[0];
    if (!root) return null;
    const ids = new Set(roots.map((d) => d.id));
    let grew = true;
    while (grew) {
      grew = false;
      departments.forEach((d) => {
        if (d.parent !== null && ids.has(d.parent) && !ids.has(d.id)) {
          ids.add(d.id);
          grew = true;
        }
      });
    }
    return { managerId: directorId, rootId: root.id, deptIds: [...ids], name: root.name };
  }, [directorId, departments]);
  const directorWithoutDept = directorId !== null && !direction;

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
          selectedId={directorId}
          hideStats={directorId !== null}
          onSelect={(id) => setDirectorId((cur) => (cur === id ? null : id))}
        />
      )}

      <PageHeader
        title={direction ? t("dashboard.companyAdmin.directionTitle", { name: direction.name }) : t("dashboard.companyAdmin.title")}
        actions={directorId !== null && (
          <Button startIcon={<ArrowBackRoundedIcon />} onClick={() => setDirectorId(null)}>{t("dashboard.companyAdmin.backToCompany")}</Button>
        )}
      />
      {directorWithoutDept && <Alert severity="info">{t("dashboard.companyAdmin.noDirection")}</Alert>}
      {/* Une tuile par rubrique, chacune menant à sa page. */}
      <CeoRubricsBoard departments={departments} members={members} evaluations={evaluations} direction={direction} />
    </Stack>
  );
}

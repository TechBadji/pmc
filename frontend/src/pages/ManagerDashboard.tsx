import { Stack } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import CeoIndicators from "@/components/CeoIndicators";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import type { Department, Evaluation, Paginated, UserRecord } from "@/api/types";
import LeadershipOverview from "@/components/LeadershipOverview";
import { directReportsIndex } from "@/components/ReportsCascade";
import ManagerTeamIndicators from "@/components/dashboard/ManagerTeamIndicators";
import { SUPPORT_THRESHOLD, lastEvaluationByUser } from "@/utils/performance";

/** Tableau de bord du manager : même lecture que celui du CEO — organigramme,
 * indicateurs de tête — à l'échelle du
 * département ; la liste des collaborateurs est dans « Mon équipe ». Les API appelées sont déjà restreintes côté serveur à
 * l'équipe du manager, la page ne peut donc rien montrer d'autre. */
export default function ManagerDashboard() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const [members, setMembers] = useState<UserRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);

  useEffect(() => {
    apiClient
      .get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } })
      .then((r) => setMembers(r.data.results))
      .catch(() => undefined);
    apiClient
      .get<Paginated<Evaluation>>("/evaluations/", { params: { page_size: 500 } })
      .then((r) => setEvaluations(r.data.results))
      .catch(() => undefined);
    // Départements encadrés : la direction et, le cas échéant, ses services.
    apiClient
      .get<Paginated<Department>>("/departments/", { params: { page_size: 500 } })
      .then((r) => setDepartments(r.data.results))
      .catch(() => setDepartments([]));
  }, []);

  const managerRecord = members.find((m) => m.id === user?.id);
  const directReports = members.filter((m) => m.id !== user?.id);
  const departmentName = managerRecord?.department_name ?? "";

  /** Services de la direction encadrée. Vide tant qu'aucun service n'existe :
   * la page reste alors exactement celle d'aujourd'hui. */
  const myDirection = departments.find((d) => d.manager === user?.id && d.parent === null) ?? null;
  const services = myDirection ? departments.filter((d) => d.parent === myDirection.id) : [];

  // La liste contient toutes les campagnes : sans ce tri, une ancienne
  // évaluation pouvait être présentée comme la situation actuelle.
  const lastByUser = useMemo(() => lastEvaluationByUser(evaluations), [evaluations]);

  /** Colonnes de l'organigramme : les chefs de service et les rattachés
   * directs dès qu'il existe des services — sinon toute l'équipe, comme
   * aujourd'hui. C'est la même lecture que chez le CEO, qui montre ses
   * directeurs et non l'ensemble des collaborateurs. */
  // Seuls ceux qui relèvent directement du directeur (chef direct, ou chef de
  // leur service quand aucun n'est désigné) : une personne placée sous un
  // collègue (promotion) apparaît dans l'équipe de ce collègue, pas à son niveau.
  const reportsIndex = useMemo(() => directReportsIndex(members, departments), [members, departments]);
  // Les chefs des services de sa direction y figurent toujours, même quand leur
  // responsable enregistré est ailleurs : ce sont ses colonnes.
  const serviceHeadIds = new Set(services.map((s) => s.manager).filter((id): id is number => id !== null && id !== user?.id));
  const overviewPeople = user
    ? [
        ...members.filter((m) => serviceHeadIds.has(m.id)),
        ...(reportsIndex.get(user.id) ?? []).filter((m) => !serviceHeadIds.has(m.id)),
      ]
    : [];
  /** Effectif encadré par chaque chef de service : remplit la dernière ligne
   * du tableau des parcours, vide en l'absence de service. */
  const headcountByHead = new Map<number, number>();
  services.forEach((s) => {
    if (s.manager !== null) headcountByHead.set(s.manager, s.member_count);
  });

  const rows = members.map((m) => ({ member: m, evaluation: lastByUser.get(m.id) ?? null }));
  // Les indicateurs portent sur l'équipe encadrée. La ligne du manager reste
  // dans le tableau comme repère, mais sa propre note ne se mélange pas à la
  // performance de son équipe : le bandeau décrit la même population.
  const evaluated = rows.filter((r) => r.evaluation !== null && r.member.id !== user?.id);
  // Même seuil que la liste "à accompagner" de la page Plans d'action, vers
  // laquelle mène la carte : les deux doivent compter les mêmes personnes.
  const toSupport = evaluated.filter(
    (r) => Number(r.evaluation!.altitude_percentage) < SUPPORT_THRESHOLD
  ).length;

  return (
    <Stack spacing={3}>
      <PageHeader title={departmentName ? `${t("dashboard.manager.title")} — ${departmentName}` : t("dashboard.manager.title")} />

      {managerRecord && (
        <LeadershipOverview
          root={managerRecord}
          people={overviewPeople}
          headcountById={headcountByHead}
          titleKey="dashboard.manager.overviewTitle"
          lastEvaluationByUser={lastByUser}
          allPeople={members}
          departments={departments}
        />
      )}

      {/* Le tableau des services est dans « Mon équipe » ; ici, les indicateurs de l'équipe. */}
      <CeoIndicators
        scope="team"
        departments={services}
        members={members}
        evaluations={evaluations}
        population={directReports.filter((m) => m.is_active)}
        enpsTeam={myDirection?.id ?? managerRecord?.department ?? null}
        team={{ supportCount: toSupport, supportThreshold: SUPPORT_THRESHOLD, reviewCount: directReports.length }}
      />

      {/* Climat et engagement : les indicateurs des autres rubriques, lus pour l'équipe. */}
      <ManagerTeamIndicators
        teamId={myDirection?.id ?? managerRecord?.department ?? null}
        lastEvaluations={evaluated.map((r) => r.evaluation!)}
      />
    </Stack>
  );
}

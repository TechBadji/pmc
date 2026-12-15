import { Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@mui/material";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { Department, Evaluation, UserRecord } from "@/api/types";
import { performanceColors } from "@/theme";
import { average, lastEvaluationByUser, ratingForAltitude } from "@/utils/performance";

/** Liste des départements du dirigeant : responsable, effectif, moyennes HSI/SSI
 *  et performance (dernière évaluation de chaque membre). Un clic ouvre le département. */
export default function DepartmentsOverviewTable({
  departments,
  members,
  evaluations,
  title,
}: {
  departments: Department[];
  members: UserRecord[];
  evaluations: Evaluation[];
  title?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const lastByUser = useMemo(() => lastEvaluationByUser(evaluations), [evaluations]);
  const rows = departments.map((department) => {
    const deptEvals = members
      .filter((m) => m.department === department.id)
      .map((m) => lastByUser.get(m.id))
      .filter((e): e is Evaluation => e !== undefined);
    return {
      department,
      avgHsi: average(deptEvals.map((e) => Number(e.hsi))),
      avgSsi: average(deptEvals.map((e) => Number(e.ssi))),
      avgAltitude: average(deptEvals.map((e) => Number(e.altitude_percentage))),
      evaluatedCount: deptEvals.length,
    };
  });
  if (!departments.length) return null;
  return (
    <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
      <Typography variant="subtitle1" fontWeight={700} sx={{ px: 2, pt: 1.5 }}>
        {title ?? t("dashboard.companyAdmin.departmentsTitle")}
      </Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>{t("common.department")}</TableCell>
              <TableCell>{t("common.manager")}</TableCell>
              <TableCell align="right">{t("dashboard.companyAdmin.headcount")}</TableCell>
              <TableCell align="right">HSI</TableCell>
              <TableCell align="right">SSI</TableCell>
              <TableCell align="right">{t("dashboard.companyAdmin.performance")}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              const rating = row.evaluatedCount ? ratingForAltitude(row.avgAltitude) : null;
              const go = () => navigate(`/departments/${row.department.id}`);
              return (
                <TableRow
                  key={row.department.id}
                  hover
                  sx={{ cursor: "pointer" }}
                  onClick={go}
                  tabIndex={0}
                  role="button"
                  aria-label={row.department.name}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      go();
                    }
                  }}
                >
                  <TableCell>{row.department.name}</TableCell>
                  <TableCell>{row.department.manager_name ?? "—"}</TableCell>
                  <TableCell align="right">{row.department.member_count}</TableCell>
                  <TableCell align="right">{row.evaluatedCount ? row.avgHsi.toFixed(2) : "—"}</TableCell>
                  <TableCell align="right">{row.evaluatedCount ? row.avgSsi.toFixed(2) : "—"}</TableCell>
                  <TableCell align="right">
                    {rating ? (
                      <span style={{ color: performanceColors[rating], fontWeight: 600 }} title={t(`common.performance.${rating}`)}>
                        {row.avgAltitude.toFixed(0)}%
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

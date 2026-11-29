import { Alert, Chip, List, ListItemButton, ListItemText, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Company, Paginated } from "@/api/types";
import PageHeader from "@/components/layout/PageHeader";
import { CohesionCriteriaEditor } from "@/pages/CompanyCohesionCriteriaPage";

const isCustom = (c: Company) => Boolean(c.cohesion_criteria?.some((x) => x.trim()));

/** Rubrique super admin « Critères de cohésion » : la liste des entreprises,
 *  et les critères modifiables de celle qui est sélectionnée. */
export default function CohesionCriteriaAdminPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { companyId } = useParams();
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [filter, setFilter] = useState("");
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    apiClient
      .get<Paginated<Company>>("/companies/", { params: { page_size: 1000 } })
      .then((r) => setCompanies([...r.data.results].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setLoadError(true));
  }, []);

  const shown = (companies ?? []).filter((c) => !filter || c.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <Stack spacing={2.5}>
      <PageHeader title={t("cohesionCriteriaAdmin.sectionTitle")} subtitle={t("cohesionCriteriaAdmin.sectionSubtitle")} />
      {loadError && <Alert severity="error">{t("cohesionCriteriaAdmin.listFailed")}</Alert>}
      <Stack direction={{ xs: "column", md: "row" }} spacing={2.5} alignItems="flex-start">
        <Paper variant="outlined" sx={{ width: { xs: "100%", md: 300 }, flexShrink: 0, position: { md: "sticky" }, top: { md: 80 } }}>
          <Stack sx={{ p: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
            <TextField size="small" placeholder={t("cohesionCriteriaAdmin.search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </Stack>
          <List dense sx={{ maxHeight: { md: "70vh" }, overflowY: "auto" }}>
            {shown.map((c) => (
              <ListItemButton key={c.id} selected={String(c.id) === companyId} onClick={() => navigate(`/cohesion-criteria/${c.id}`)}>
                <ListItemText primary={c.name} />
                {isCustom(c) && <Chip size="small" color="primary" label={t("cohesionCriteriaAdmin.custom")} />}
              </ListItemButton>
            ))}
            {companies && shown.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
                {t("cohesionCriteriaAdmin.noCompany")}
              </Typography>
            )}
          </List>
        </Paper>
        {companyId ? (
          <CohesionCriteriaEditor
            key={companyId}
            companyId={companyId}
            embedded
            onSaved={(saved) => setCompanies((list) => list?.map((c) => (c.id === saved.id ? saved : c)) ?? list)}
          />
        ) : (
          <Alert severity="info" sx={{ flex: 1 }}>
            {t("cohesionCriteriaAdmin.pickCompany")}
          </Alert>
        )}
      </Stack>
    </Stack>
  );
}

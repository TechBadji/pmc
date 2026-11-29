import { Alert, Chip, List, ListItemButton, ListItemText, Paper, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { apiClient } from "@/api/client";
import type { Company, Paginated } from "@/api/types";
import PageHeader from "@/components/layout/PageHeader";

/** Rubrique super admin organisée en deux colonnes : la liste des entreprises
 *  à gauche, et à droite le réglage de celle qui est sélectionnée
 *  (`<basePath>/<id>`). `badge` marque les entreprises déjà personnalisées. */
export default function CompanyPickerLayout({
  basePath,
  title,
  subtitle,
  pickHint,
  badge,
  children,
}: {
  basePath: string;
  title: string;
  subtitle: string;
  pickHint: string;
  badge?: (c: Company) => string | null;
  children: (companyId: string, onSaved: (c: Company) => void) => ReactNode;
}) {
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
  const onSaved = (saved: Company) => setCompanies((list) => list?.map((c) => (c.id === saved.id ? saved : c)) ?? list);

  return (
    <Stack spacing={2.5}>
      <PageHeader title={title} subtitle={subtitle} />
      {loadError && <Alert severity="error">{t("companyPicker.listFailed")}</Alert>}
      <Stack direction={{ xs: "column", md: "row" }} spacing={2.5} alignItems="flex-start">
        <Paper variant="outlined" sx={{ width: { xs: "100%", md: 300 }, flexShrink: 0, position: { md: "sticky" }, top: { md: 80 } }}>
          <Stack sx={{ p: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
            <TextField size="small" placeholder={t("companyPicker.search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
          </Stack>
          <List dense sx={{ maxHeight: { md: "70vh" }, overflowY: "auto" }}>
            {shown.map((c) => {
              const label = badge?.(c);
              return (
                <ListItemButton key={c.id} selected={String(c.id) === companyId} onClick={() => navigate(`${basePath}/${c.id}`)}>
                  <ListItemText primary={c.name} />
                  {label && <Chip size="small" color="primary" label={label} />}
                </ListItemButton>
              );
            })}
            {companies && shown.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 1 }}>
                {t("companyPicker.noCompany")}
              </Typography>
            )}
          </List>
        </Paper>
        {companyId ? (
          children(companyId, onSaved)
        ) : (
          <Alert severity="info" sx={{ flex: 1 }}>
            {pickHint}
          </Alert>
        )}
      </Stack>
    </Stack>
  );
}

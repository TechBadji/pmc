import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Button,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import PageHeader from "@/components/layout/PageHeader";
import PerformanceScaleLegend from "@/components/PerformanceScaleLegend";
import SkillReferentialCard from "@/components/skills/SkillReferentialCard";
import { apiClient } from "@/api/client";
import type { Paginated, SkillMatrix } from "@/api/types";

export default function SkillsPage() {
  const { t } = useTranslation();
  const [matrices, setMatrices] = useState<SkillMatrix[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loaded, setLoaded] = useState(false);

  function load() {
    setLoadError(false);
    apiClient
      .get<Paginated<SkillMatrix>>("/skill-matrices/", { params: { page_size: 500 } })
      .then((r) => {
        setMatrices(r.data.results);
        setLoaded(true);
      })
      .catch(() => setLoadError(true));
  }

  useEffect(load, []);

  const byPosition = matrices.reduce<Record<string, SkillMatrix[]>>((acc, m) => {
    (acc[m.name] ??= []).push(m);
    return acc;
  }, {});

  return (
    <Stack spacing={3}>
      <PageHeader title={t("nav.skillMatrices")} subtitle={t("referential.subtitle")} />
      <PerformanceScaleLegend />
      {loaded && matrices.length === 0 && <Alert severity="info">{t("referential.empty")}</Alert>}
      {loadError && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={load}>
              {t("common.retry")}
            </Button>
          }
        >
          {t("common.loadError")}
        </Alert>
      )}

      {Object.entries(byPosition).map(([position, group]) => (
        <Accordion key={position} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Typography fontWeight={600}>{position}</Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Stack direction={{ xs: "column", md: "row" }} spacing={3} alignItems="flex-start">
              {[...group].sort((a, b) => (a.type === b.type ? 0 : a.type === "HARD" ? -1 : 1)).map((matrix) => (
                <SkillReferentialCard key={matrix.id} matrix={matrix} />
              ))}
            </Stack>
          </AccordionDetails>
        </Accordion>
      ))}
    </Stack>
  );
}

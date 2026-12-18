import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type { Company } from "@/api/types";
import InlineApiError from "@/components/feedback/InlineApiError";
import { describeApiError, type ApiErrorInfo } from "@/utils/apiError";

type FrameworkKey = "v2" | "standard" | "sunu";

interface Props {
  company: Company | null;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Super admin : choisit le référentiel du 360° Feedback d'une entreprise
 *  (général, ou maison SUNU avec le rapport SUNU Attitude). */
export default function CompanyFeedbackFrameworkDialog({ company, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const current: FrameworkKey = company?.feedback360_framework ?? "v2";
  const [value, setValue] = useState<FrameworkKey>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorInfo | null>(null);

  useEffect(() => {
    setValue(company?.feedback360_framework ?? "v2");
    setError(null);
  }, [company?.id, company?.feedback360_framework]);

  async function save() {
    if (!company) return;
    if (value === current) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiClient.patch(`/companies/${company.id}/`, { feedback360_framework: value });
      onDone(t("feedback360.admin.saved", { company: company.name, label: t(`feedback360.admin.${value}`) }));
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!company} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t("feedback360.admin.title", { company: company?.name ?? "" })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t("feedback360.admin.intro")}
          </Typography>
          <RadioGroup value={value} onChange={(e) => setValue(e.target.value as FrameworkKey)}>
            {(["v2", "standard", "sunu"] as const).map((key) => (
              <FormControlLabel
                key={key}
                value={key}
                control={<Radio />}
                sx={{ alignItems: "flex-start", mb: 1, "& .MuiRadio-root": { pt: 0.5 } }}
                label={
                  <Stack>
                    <Typography fontWeight={700}>{t(`feedback360.admin.${key}`)}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {t(`feedback360.admin.${key}Hint`)}
                    </Typography>
                  </Stack>
                }
              />
            ))}
          </RadioGroup>
          {value !== current && <Alert severity="warning">{t("feedback360.admin.warning")}</Alert>}
          {error && <InlineApiError info={error} onClose={() => setError(null)} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("feedback360.admin.cancel")}
        </Button>
        <Button variant="contained" onClick={save} disabled={busy}>
          {t("feedback360.admin.save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

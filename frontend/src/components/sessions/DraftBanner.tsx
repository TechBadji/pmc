import { Alert, Button, Stack } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { DraftControl } from "@/utils/drafts";

/** Proposition de reprendre un brouillon retrouvé à l'ouverture d'un formulaire. */
export default function DraftBanner<T>({ draft }: { draft: DraftControl<T> }) {
  const { t, i18n } = useTranslation();
  if (!draft.pending) return null;
  const date = new Date(draft.pending.savedAt).toLocaleString(i18n.language, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <Alert
      severity="info"
      sx={{ mb: 2, alignItems: "center" }}
      action={
        <Stack direction="row" spacing={1}>
          <Button size="small" color="inherit" onClick={draft.discard}>
            {t("drafts.discard")}
          </Button>
          <Button size="small" variant="contained" onClick={draft.restore}>
            {t("drafts.restore")}
          </Button>
        </Stack>
      }
    >
      {t("drafts.found", { date })}
    </Alert>
  );
}

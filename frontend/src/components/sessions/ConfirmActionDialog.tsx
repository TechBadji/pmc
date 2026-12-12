import { Button, Dialog, DialogActions, DialogContent, DialogContentText } from "@mui/material";
import { useTranslation } from "react-i18next";

/** Confirmation d'une action qui déconnecte quelqu'un. */
export default function ConfirmActionDialog({
  message,
  busy,
  onConfirm,
  onCancel,
}: {
  message: string | null;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={message !== null} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth>
      <DialogContent>
        <DialogContentText color="text.primary">{message}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={busy}>
          {t("sessions.confirm.cancel")}
        </Button>
        <Button variant="contained" color="error" onClick={onConfirm} disabled={busy}>
          {t("sessions.confirm.ok")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

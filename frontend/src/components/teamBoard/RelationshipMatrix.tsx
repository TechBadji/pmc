import AutoFixHighOutlinedIcon from "@mui/icons-material/AutoFixHighOutlined";
import {
  Alert,
  Avatar,
  Box,
  Button,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import type { TeamRelationship, UserRecord } from "@/api/types";
import { RELATION_COLORS } from "./BoardPieces";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import { useIssues } from "@/utils/validation";

const QUALITIES: TeamRelationship["quality"][] = ["EXCELLENT", "CORRECT", "DIFFICULT", "TOXIC"];

/** Clé d'un avis orienté : ce que `from` pense de sa relation avec `to`. Les
 * deux personnes d'un binôme peuvent la vivre différemment ; la toile colore
 * chaque moitié du lien avec l'avis de la personne de ce côté. */
function viewKey(from: number, to: number) {
  return `${from}>${to}`;
}

/**
 * Saisie de la dynamique relationnelle d'une équipe.
 *
 * Dans un département, chacun est en relation avec tous les autres : ce qui
 * varie n'est pas l'existence du lien mais sa nature. La saisie se fait donc
 * personne par personne — on choisit un collaborateur, et ses liens avec
 * chacun des autres s'affichent d'un bloc. Une liste à plat des quinze binômes
 * d'une équipe de six oblige à chercher les siens ; ici, on qualifie les cinq
 * relations d'une personne, puis on passe à la suivante.
 *
 * Chaque avis est orienté : la personne choisie donne SON avis sur chacun des
 * autres. L'avis inverse (celui de l'autre personne) se saisit en la
 * choisissant à son tour ; il est rappelé sous le nom pour comparaison.
 */
export default function RelationshipMatrix({
  teamId,
  members,
  relationships,
  onChanged,
  readOnly,
}: {
  teamId: number;
  members: UserRecord[];
  relationships: TeamRelationship[];
  onChanged: () => void;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<number | "">("");
  const { issues, check, clear } = useIssues();

  const byView = useMemo(() => {
    const map = new Map<string, TeamRelationship>();
    relationships.forEach((r) => map.set(viewKey(r.from_user, r.to_user), r));
    return map;
  }, [relationships]);

  // Avis attendus : chacun sur chacun des autres.
  const views = useMemo(() => {
    const list: { a: UserRecord; b: UserRecord; relation: TeamRelationship | undefined }[] = [];
    members.forEach((a) => members.forEach((b) => {
      if (a.id !== b.id) list.push({ a, b, relation: byView.get(viewKey(a.id, b.id)) });
    }));
    return list;
  }, [members, byView]);

  // Personne dont on qualifie les liens : le responsable d'abord, c'est par
  // lui qu'on commence naturellement une revue d'équipe.
  const manager = members.find((m) => m.role === "MANAGER") ?? members[0];
  const focus = members.find((m) => m.id === focusId) ?? manager;
  const others = members.filter((m) => m.id !== focus?.id);
  // « Poser les manquants » ne remplit que les avis de la personne choisie : on n'invente pas l'avis des autres.
  const missing = views.filter((v) => !v.relation && v.a.id === focus?.id);
  const done = views.filter((v) => v.relation).length;

  async function setQuality(a: UserRecord, b: UserRecord, quality: TeamRelationship["quality"]) {
    const existing = byView.get(viewKey(a.id, b.id));
    const memberIds = new Set(members.map((m) => m.id));
    const proceed = check([
      [a.id === b.id, t("validation.relationship.samePerson")],
      [!memberIds.has(a.id) || !memberIds.has(b.id), t("validation.relationship.notMember")],
      [!QUALITIES.includes(quality), t("validation.relationship.noQuality", { a: a.full_name || a.email, b: b.full_name || b.email })],
    ]);
    if (!proceed) return;
    setBusy(true);
    setError(null);
    try {
      if (existing) {
        await apiClient.patch(`/team-relationships/${existing.id}/`, { quality });
      } else {
        await apiClient.post("/team-relationships/", {
          team: teamId,
          from_user: a.id,
          to_user: b.id,
          quality,
        });
      }
      onChanged();
    } catch {
      setError("save");
      // Un binôme déjà créé ailleurs : recharger montre l'état réel au lieu de laisser un choix périmé.
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  /** Remet un binôme « à qualifier » : la relation est supprimée, puis peut être redéfinie. */
  async function resetQuality(a: UserRecord, b: UserRecord) {
    const existing = byView.get(viewKey(a.id, b.id));
    if (!existing) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/team-relationships/${existing.id}/`);
      onChanged();
    } catch {
      setError("save");
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  /** Pose en une fois les binômes non encore qualifiés, en « correcte ». */
  async function fillMissing() {
    const proceed = check([[missing.some((v) => v.a.id === v.b.id), t("validation.relationship.samePerson")]]);
    if (!proceed) return;
    setBusy(true);
    setError(null);
    try {
      // En série plutôt qu'en parallèle : la contrainte d'unicité porte sur le
      // couple, deux écritures simultanées sur le même binôme se percuteraient.
      for (const view of missing) {
        await apiClient.post("/team-relationships/", {
          team: teamId,
          from_user: view.a.id,
          to_user: view.b.id,
          quality: "CORRECT",
        });
      }
      onChanged();
    } catch {
      setError("save");
      // Les binômes déjà posés avant l'échec doivent apparaître : on recharge quand même.
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (members.length < 2) {
    return <Alert severity="info">{t("teamBoard.noMember")}</Alert>;
  }

  return (
    <Paper elevation={0} sx={{ p: 1.5, border: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
        <Select
          size="small"
          value={focus?.id ?? ""}
          onChange={(e) => {
            setFocusId(Number(e.target.value));
            clear();
          }}
          sx={{ minWidth: 260 }}
        >
          {members.map((m) => (
            <MenuItem key={m.id} value={m.id}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Avatar src={m.avatar ?? undefined} sx={{ width: 24, height: 24, fontSize: 11 }}>
                  {(m.full_name || m.email).charAt(0)}
                </Avatar>
                <Typography variant="body2">{m.full_name || m.email}</Typography>
                {m.role === "MANAGER" && (
                  <Typography variant="caption" color="text.secondary">
                    {t("departments.serviceHead")}
                  </Typography>
                )}
              </Stack>
            </MenuItem>
          ))}
        </Select>

        <Typography variant="caption" color="text.secondary">
          {t("teamBoard.matrixProgress", { done, total: views.length })}
        </Typography>

        {missing.length > 0 && !readOnly && (
          <Button size="small" startIcon={<AutoFixHighOutlinedIcon />} onClick={fillMissing} disabled={busy}>
            {t("teamBoard.matrixFill", { count: missing.length })}
          </Button>
        )}
      </Stack>

      {issues.length > 0 && (
        <Box sx={{ mb: 1 }}>
          <ValidationSummary issues={issues} onClose={clear} />
        </Box>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {t("teamBoard.saveFailed")}
        </Alert>
      )}

      <TableContainer sx={{ maxHeight: 420 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700 }}>
                {t("teamBoard.relationViewOf", { name: focus?.full_name || focus?.email || "" })}
              </TableCell>
              <TableCell sx={{ fontWeight: 700, width: 230 }}>{t("teamBoard.relationQualityOwn", { name: (focus?.full_name || focus?.email || "").split(" ")[0] })}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {others.map((other) => {
              const relation = focus ? byView.get(viewKey(focus.id, other.id)) : undefined;
              const back = focus ? byView.get(viewKey(other.id, focus.id)) : undefined;
              const quality: TeamRelationship["quality"] | "" = relation?.quality ?? "";
              return (
                <TableRow key={other.id} hover>
                  <TableCell>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <Avatar src={other.avatar ?? undefined} sx={{ width: 30, height: 30, fontSize: 13 }}>
                        {(other.full_name || other.email).charAt(0)}
                      </Avatar>
                      <Stack sx={{ minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>
                          {other.full_name || other.email}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap>
                          {other.position}
                        </Typography>
                        <Typography variant="caption" noWrap sx={{ color: back && back.quality !== quality && quality ? "error.main" : "text.secondary" }}>
                          {t("teamBoard.matrixBackView", { name: (other.full_name || other.email).split(" ")[0] })}{" "}
                          <b style={{ color: back ? RELATION_COLORS[back.quality] : undefined }}>
                            {back ? t(`teamBoard.quality.${back.quality}`) : t("teamBoard.asym.unrated").toLowerCase()}
                          </b>
                        </Typography>
                      </Stack>
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Select
                      size="small"
                      fullWidth
                      displayEmpty
                      value={quality}
                      disabled={readOnly || busy || !focus}
                      onChange={(e) => {
                        if (!focus) return;
                        const value = e.target.value as TeamRelationship["quality"] | "";
                        if (value === "") resetQuality(focus, other);
                        else setQuality(focus, other, value);
                      }}
                      renderValue={(value) =>
                        !value ? (
                          <Typography variant="body2" color="warning.main">
                            {t("teamBoard.toQualify")}
                          </Typography>
                        ) : (
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box
                              sx={{
                                width: 20,
                                height: 4,
                                borderRadius: 2,
                                bgcolor: RELATION_COLORS[value as TeamRelationship["quality"]],
                              }}
                            />
                            <Typography variant="body2">{t(`cohesion.relationQuality.${value}`)}</Typography>
                          </Stack>
                        )
                      }
                    >
                      <MenuItem value="">
                        <Typography variant="body2" color="warning.main">
                          {t("teamBoard.toQualify")}
                        </Typography>
                      </MenuItem>
                      {QUALITIES.map((q) => (
                        <MenuItem key={q} value={q}>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Box sx={{ width: 20, height: 4, borderRadius: 2, bgcolor: RELATION_COLORS[q] }} />
                            <Typography variant="body2">{t(`cohesion.relationQuality.${q}`)}</Typography>
                          </Stack>
                        </MenuItem>
                      ))}
                    </Select>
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

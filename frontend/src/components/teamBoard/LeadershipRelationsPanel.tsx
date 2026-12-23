import { Alert, Avatar, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import { RELATION_COLORS, TeamSpiderGraph, BOARD_TEXT } from "./BoardPieces";
import type { TeamRelationship, UserRecord } from "@/api/types";

type Quality = "EXCELLENT" | "CORRECT" | "DIFFICULT" | "TOXIC";
const QUALITIES: Quality[] = ["EXCELLENT", "CORRECT", "DIFFICULT", "TOXIC"];
const BAD = new Set<Quality>(["DIFFICULT", "TOXIC"]);

interface Member {
  id: number;
  full_name: string;
  login: string;
  position: string;
  role: "COMPANY_ADMIN" | "MANAGER";
  avatar: string | null;
}
interface Rating {
  rater: number;
  to_user: number;
  quality: Quality;
}
interface Payload {
  members: Member[];
  can_read_all: boolean;
  ratings: Rating[];
}

function Person({ m, size = 36 }: { m: Member; size?: number }) {
  return (
    <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
      <Avatar src={m.avatar ?? undefined} sx={{ width: size, height: size, fontSize: size * 0.4 }}>
        {m.full_name.slice(0, 1)}
      </Avatar>
      <Box sx={{ minWidth: 0 }}>
        <Typography fontWeight={700} fontSize={14} noWrap>
          {m.full_name}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap component="div">
          {m.position}
        </Typography>
      </Box>
    </Stack>
  );
}

function QualityChip({ q }: { q: Quality | undefined }) {
  const { t } = useTranslation();
  if (!q) return <Typography variant="caption" color="text.disabled">—</Typography>;
  return (
    <Chip
      size="small"
      label={t(`committee.quality.${q}`)}
      sx={{ bgcolor: RELATION_COLORS[q], color: "#fff", fontWeight: 700, minWidth: 84 }}
    />
  );
}

/**
 * Dynamique relationnelle du comité de direction : chaque directeur, et le
 * CEO, qualifie sa propre relation avec chacun des autres membres. Le CEO lit
 * en plus la synthèse — qui voit quoi, ses relations avec ses directeurs vues
 * des deux côtés, les binômes de directeurs et ceux qui sont en tension.
 */
export default function LeadershipRelationsPanel() {
  const { t } = useTranslation();
  const [data, setData] = useState<Payload | null>(null);
  const me = useAppSelector((st) => st.auth.user?.id ?? null);
  const company = useAppSelector((st) => st.auth.user?.company_name ?? "");
  const [error, setError] = useState<"load" | "forbidden" | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showDiagram, setShowDiagram] = useState(false);

  async function resetMine() {
    setResetting(true);
    setSaveError(false);
    try {
      await apiClient.post("/leadership-relationships/reset/");
      setData((prev) => (prev && me !== null ? { ...prev, ratings: prev.ratings.filter((r) => r.rater !== me) } : prev));
      setConfirmReset(false);
    } catch {
      setSaveError(true);
      load();
    } finally {
      setResetting(false);
    }
  }

  const load = useCallback(() => {
    apiClient
      .get<Payload>("/leadership-relationships/")
      .then((r) => {
        setData(r.data);
        setError(null);
      })
      .catch((e) => setError(e?.response?.status === 403 ? "forbidden" : "load"));
  }, []);
  useEffect(load, [load]);

  const byPair = useMemo(() => {
    const map = new Map<string, Quality>();
    data?.ratings.forEach((r) => map.set(`${r.rater}>${r.to_user}`, r.quality));
    return map;
  }, [data]);
  const view = (a: number, b: number) => byPair.get(`${a}>${b}`);

  async function rate(toUser: number, quality: Quality | null) {
    setBusy(toUser);
    setSaveError(false);
    try {
      await apiClient.post("/leadership-relationships/", { to_user: toUser, quality: quality ?? "" });
      setData((prev) =>
        prev && me !== null
          ? {
              ...prev,
              ratings: [
                ...prev.ratings.filter((r) => !(r.rater === me && r.to_user === toUser)),
                ...(quality ? [{ rater: me, to_user: toUser, quality }] : []),
              ],
            }
          : prev
      );
    } catch {
      setSaveError(true);
      load();
    } finally {
      setBusy(null);
    }
  }

  if (error === "forbidden") return <Alert severity="info">{t("committee.notMember", { company })}</Alert>;
  if (error) return <Alert severity="error">{t("committee.loadFailed", { company })}</Alert>;
  if (!data || me === null) return <LinearProgress />;

  const others = data.members.filter((m) => m.id !== me);
  if (others.length === 0) return <Alert severity="info">{t("committee.alone", { company })}</Alert>;
  const mine = others.filter((m) => view(me, m.id)).length;
  const ceos = data.members.filter((m) => m.role === "COMPANY_ADMIN");
  const directors = data.members.filter((m) => m.role === "MANAGER");

  const reading = (a: number, b: number) => {
    const x = view(a, b);
    const y = view(b, a);
    if (x && y) return x === y ? "agree" : "diverge";
    return x || y ? "partial" : "none";
  };
  const readingColor = { agree: "success", diverge: "warning", partial: "default", none: "default" } as const;

  const peerPairs: [Member, Member][] = [];
  directors.forEach((a, i) => directors.slice(i + 1).forEach((b) => peerPairs.push([a, b])));
  const allPairs: [Member, Member][] = [];
  data.members.forEach((a, i) => data.members.slice(i + 1).forEach((b) => allPairs.push([a, b])));
  const tensions = allPairs.filter(([a, b]) => BAD.has(view(a.id, b.id)!) || BAD.has(view(b.id, a.id)!));
  const complete = data.members.filter((m) => data.members.every((o) => o.id === m.id || view(m.id, o.id))).length;
  const counts = QUALITIES.map((q) => ({ q, n: data.ratings.filter((r) => r.quality === q).length }));
  const totalViews = counts.reduce((s, c) => s + c.n, 0);

  const pairTable = (pairs: [Member, Member][]) => (
    <TableContainer>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("committee.pair")}</TableCell>
            <TableCell align="center">{t("committee.viewOf")} ①</TableCell>
            <TableCell align="center">{t("committee.viewOf")} ②</TableCell>
            <TableCell align="center">{t("committee.agreement")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {pairs.map(([a, b]) => {
            const r = reading(a.id, b.id);
            return (
              <TableRow key={`${a.id}-${b.id}`}>
                <TableCell>
                  <Stack spacing={0.75}>
                    <Stack direction="row" spacing={1} alignItems="center"><Typography fontSize={12} fontWeight={800}>①</Typography><Person m={a} size={28} /></Stack>
                    <Stack direction="row" spacing={1} alignItems="center"><Typography fontSize={12} fontWeight={800}>②</Typography><Person m={b} size={28} /></Stack>
                  </Stack>
                </TableCell>
                <TableCell align="center"><QualityChip q={view(a.id, b.id)} /></TableCell>
                <TableCell align="center"><QualityChip q={view(b.id, a.id)} /></TableCell>
                <TableCell align="center">
                  <Chip size="small" variant={r === "agree" || r === "diverge" ? "filled" : "outlined"} color={readingColor[r]} label={t(`committee.${r}`)} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );

  // Schéma du comité : les deux avis de chaque binôme sont transmis tels quels ;
  // la toile colore chaque moitié du lien selon l'avis de la personne de ce côté.
  const memberIds = new Set(data.members.map((m) => m.id));
  const nameById = new Map(data.members.map((m) => [m.id, m.full_name]));
  const diagramLinks: TeamRelationship[] = data.ratings
    .filter((r) => memberIds.has(r.rater) && memberIds.has(r.to_user) && r.quality)
    .map((r) => ({ id: r.rater * 100000 + r.to_user, team: 0, from_user: r.rater, from_user_name: nameById.get(r.rater) ?? "", to_user: r.to_user, to_user_name: nameById.get(r.to_user) ?? "", quality: r.quality }));
  const diagramMembers = data.members.map((m) => ({ ...m, email: m.login, first_name: "", last_name: "" })) as unknown as UserRecord[];
  const diagramCenter = ceos[0]?.id ?? null;

  return (
    <Stack spacing={3}>
      <Dialog open={showDiagram} onClose={() => setShowDiagram(false)} maxWidth="md" fullWidth>
        <DialogContent>
          <Box sx={{ bgcolor: "#efe9cd", borderRadius: 1, py: 1, mb: 2, textAlign: "center" }}>
            <Typography sx={{ fontWeight: 800, fontSize: 17, color: BOARD_TEXT }}>
              {t("committee.diagramTitle").toUpperCase()}
            </Typography>
          </Box>
          <Stack spacing={1} alignItems="center">
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" color="text.secondary">{t("committee.diagramTeam")}</Typography>
              <Box sx={{ bgcolor: "#2f6bad", px: 2, py: 0.4, borderRadius: 0.5 }}>
                <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: 13 }}>{t("committee.scopeCommittee", { company })}</Typography>
              </Box>
            </Stack>
            <TeamSpiderGraph members={diagramMembers} relationships={diagramLinks} centerId={diagramCenter} size={460} />
            <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center" }}>
              {t(data.can_read_all ? "committee.diagramNoteCeo" : "committee.diagramNoteManager")}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowDiagram(false)}>{t("committee.close")}</Button>
        </DialogActions>
      </Dialog>
      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, border: "1px solid", borderColor: "divider" }}>
        <Typography variant="h6" fontWeight={800}>
          {t("committee.title", { company })}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
          {t(data.can_read_all ? "committee.introCeo" : "committee.introManager")}
        </Typography>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography fontWeight={700}>{t("committee.myRelations")}</Typography>
          <Stack direction="row" spacing={2} alignItems="center">
            <Typography variant="body2" color={mine === others.length ? "success.main" : "text.secondary"} fontWeight={700}>
              {t("committee.progress", { n: mine, total: others.length })}
            </Typography>
            <Button size="small" variant="contained" disabled={data.ratings.length === 0} onClick={() => setShowDiagram(true)} sx={{ fontWeight: 700 }}>
              {t("committee.showDiagram")}
            </Button>
            <Button size="small" variant="outlined" color="warning" disabled={mine === 0 || resetting} onClick={() => setConfirmReset(true)} sx={{ fontWeight: 700 }}>
              {t("committee.reset")}
            </Button>
          </Stack>
        </Stack>
        <Stack divider={<Box sx={{ borderTop: "1px solid", borderColor: "divider" }} />}>
          {others.map((m) => {
            const current = view(me, m.id) ?? null;
            return (
              <Stack key={m.id} direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} justifyContent="space-between" sx={{ py: 1.25 }}>
                <Person m={m} />
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={current}
                  disabled={busy === m.id}
                  onChange={(_, v: Quality | null) => rate(m.id, v)}
                  sx={{ flexWrap: "wrap" }}
                >
                  {QUALITIES.map((q) => (
                    <ToggleButton
                      key={q}
                      value={q}
                      sx={{
                        px: 1.5,
                        fontWeight: 700,
                        textTransform: "none",
                        color: RELATION_COLORS[q],
                        borderColor: RELATION_COLORS[q],
                        "&.Mui-selected, &.Mui-selected:hover": { bgcolor: RELATION_COLORS[q], color: "#fff" },
                      }}
                    >
                      {t(`committee.quality.${q}`)}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </Stack>
            );
          })}
        </Stack>
        {saveError && <Alert severity="error" sx={{ mt: 1 }}>{t("committee.saveFailed")}</Alert>}
        <Dialog open={confirmReset} onClose={() => !resetting && setConfirmReset(false)}>
          <DialogTitle>{t("committee.resetTitle")}</DialogTitle>
          <DialogContent>
            <DialogContentText>{t("committee.resetConfirm", { n: mine })}</DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmReset(false)} disabled={resetting}>{t("committee.cancel")}</Button>
            <Button variant="contained" color="warning" onClick={resetMine} disabled={resetting}>{t("committee.reset")}</Button>
          </DialogActions>
        </Dialog>
      </Paper>

      {data.can_read_all && (
        <>
          <Typography variant="h6" fontWeight={800}>
            {t("committee.synthesis")}
          </Typography>

          <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
            <Paper elevation={0} sx={{ p: 2, flex: 1, border: "1px solid", borderColor: "divider" }}>
              <Typography variant="overline" color="text.secondary">{t("committee.participation")}</Typography>
              <Typography fontWeight={800} fontSize={22}>{complete} / {data.members.length}</Typography>
              <Typography variant="body2" color="text.secondary">{t("committee.participationValue", { n: complete, total: data.members.length })}</Typography>
            </Paper>
            <Paper elevation={0} sx={{ p: 2, flex: 2, border: "1px solid", borderColor: "divider" }}>
              <Typography variant="overline" color="text.secondary">{t("committee.distribution")}</Typography>
              <Box sx={{ display: "flex", height: 14, borderRadius: 1, overflow: "hidden", bgcolor: "grey.200", my: 1 }}>
                {totalViews > 0 && counts.map(({ q, n }) => n > 0 && <Box key={q} sx={{ width: `${(100 * n) / totalViews}%`, bgcolor: RELATION_COLORS[q] }} />)}
              </Box>
              <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
                {counts.map(({ q, n }) => (
                  <Stack key={q} direction="row" spacing={0.75} alignItems="center">
                    <Box sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: RELATION_COLORS[q] }} />
                    <Typography variant="body2">{t(`committee.quality.${q}`)} : <b>{n}</b></Typography>
                  </Stack>
                ))}
              </Stack>
            </Paper>
          </Stack>

          <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
            <Typography fontWeight={800}>{t("committee.matrixTitle")}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t("committee.matrixHint")}</Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t("committee.rater")}</TableCell>
                    {data.members.map((m) => (
                      <TableCell key={m.id} align="center">
                        <Stack alignItems="center" spacing={0.5}>
                          <Avatar src={m.avatar ?? undefined} sx={{ width: 30, height: 30 }}>{m.full_name.slice(0, 1)}</Avatar>
                          <Typography fontSize={12} fontWeight={700}>{m.full_name}</Typography>
                        </Stack>
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.members.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell><Person m={row} size={30} /></TableCell>
                      {data.members.map((col) => (
                        <TableCell key={col.id} align="center" sx={{ bgcolor: row.id === col.id ? "grey.100" : undefined }}>
                          {row.id === col.id ? "" : <QualityChip q={view(row.id, col.id)} />}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: tensions.length ? "error.light" : "divider" }}>
            <Typography fontWeight={800}>{t("committee.tension")}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{t("committee.tensionHint")}</Typography>
            {tensions.length ? pairTable(tensions) : <Alert severity="success">{t("committee.noTension")}</Alert>}
          </Paper>

          <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
            <Typography fontWeight={800} sx={{ mb: 1 }}>{t("committee.ceoTitle")}</Typography>
            {pairTable(ceos.flatMap((c) => directors.map((d) => [c, d] as [Member, Member])))}
          </Paper>

          {peerPairs.length > 0 && (
            <Paper elevation={0} sx={{ p: 2, border: "1px solid", borderColor: "divider" }}>
              <Typography fontWeight={800} sx={{ mb: 1 }}>{t("committee.peersTitle")}</Typography>
              {pairTable(peerPairs)}
            </Paper>
          )}
        </>
      )}
    </Stack>
  );
}

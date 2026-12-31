import { useDisplayScope } from "@/utils/displayScope";
import { Alert, Box, Button, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import ReportButton from "@/components/reports/ReportButton";
import { useTranslation } from "react-i18next";
import { apiClient } from "@/api/client";
import { useAppSelector } from "@/app/hooks";
import ValidationSummary from "@/components/feedback/ValidationSummary";
import PageHeader from "@/components/layout/PageHeader";
import PersonPerformanceId from "@/components/PersonPerformanceId";
import { PerformanceEntryWithPicker } from "@/components/PersonPerformanceIdEntry";
import { BoardPeriodBar } from "@/components/teamBoard/BoardPieces";
import TeamPerformanceIdBoard from "@/components/teamBoard/TeamPerformanceIdBoard";
import { today, useTeamBoard } from "@/features/teamBoard";
import type { Department, Paginated, UserRecord } from "@/api/types";

export default function PerformancePage() {
  const { t } = useTranslation();
  const { user } = useAppSelector((s) => s.auth);
  const isCompanyAdmin = user?.role === "COMPANY_ADMIN";
  const [people, setPeople] = useState<UserRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  // Deux fiches d'identité : celle d'une personne, celle de l'équipe.
  const scope = useDisplayScope();
  const [view, setView] = useState<"person" | "team" | "entry">(() => scope.firstShown("performance", ["person", "team", "entry"] as const));
  const [teamId, setTeamId] = useState<number | "">("");
  // Personne affichée dans la fiche Performance ID, reprise par le bouton de rapport.
  const [shownPersonId, setShownPersonId] = useState<number | "">("");
  // Campagne de l'évaluation affichée sur la fiche : présélectionnée dans le rapport.
  const [shownCampaignId, setShownCampaignId] = useState<number | "">("");
  const board = useTeamBoard(teamId);
  // La planche se lit en texte ; on n'ouvre les champs que pendant une saisie,
  // qu'il s'agisse d'une nouvelle entrée ou d'une correction demandée.
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    apiClient.get<Paginated<UserRecord>>("/users/", { params: { page_size: 500 } }).then((r) => setPeople(r.data.results));
    apiClient.get<Paginated<Department>>("/departments/", { params: { page_size: 500 } }).then((r) => {
      setDepartments(r.data.results);
      // Un directeur n'a qu'une direction : elle s'ouvre sans rien choisir.
      if (r.data.results.length > 0) setTeamId((prev) => (prev === "" ? r.data.results[0].id : prev));
    });
  }, []);

  // Côté CEO, le sélecteur ne propose que les managers (revue individuelle
  // des directeurs) — les autres collaborateurs restent consultables via
  // "Mon équipe" côté manager. `people` reste complet pour les lookups
  // internes (rattachement, collègues d'équipe pour la dynamique d'équipe).
  const selectablePeople = useMemo(
    () => (isCompanyAdmin ? people.filter((p) => p.role === "MANAGER") : people),
    [people, isCompanyAdmin]
  );

  const canEditBoard = isCompanyAdmin || user?.role === "MANAGER";

  return (
    <Stack spacing={3}>
      <Box className="pmc-no-print">
        <PageHeader
          title={t("performanceId.pageTitle")}
          view={t(
            view === "person"
              ? isCompanyAdmin
                ? "performanceId.viewManager"
                : "performanceId.viewMember"
              : view === "entry"
                ? "performanceEntry.toggleLabel"
                : "performanceId.viewTeam"
          )}
          actions={canEditBoard && <ReportButton
                // Seul le rapport de la vue affichée : Performance ID d'une personne ou Team Performance ID.
                kinds={[view === "team" ? "team_id" : "person_id"]}
                defaultKind={view === "team" ? "team_id" : "person_id"}
                defaultCampaign={view === "team" ? "" : shownCampaignId}
                defaultTeam={teamId}
                defaultSubject={view === "team" ? "" : shownPersonId}
                defaultDate={view === "team" ? board.dates.find((d) => d.id === board.currentId)?.date : undefined}
                extraParams={(kind) => (view === "team" && kind === "team_id" && board.currentId !== "" ? { board: board.currentId } : {})}

              />}
        />
      </Box>

      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" useFlexGap className="pmc-no-print">
        <ToggleButtonGroup
          size="small"
          exclusive
          value={view}
          onChange={(_, v) => v && setView(v)}
          sx={{
            height: 40,
            "& .MuiToggleButton-root": { px: 2, fontWeight: 700, borderColor: "primary.main", color: "primary.main" },
            "& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": { bgcolor: "primary.main", color: "#fff !important" },
          }}
        >
          {!scope.viewHidden("performance.person") && (
            <ToggleButton value="person">
              {isCompanyAdmin ? t("performanceId.viewManager") : t("performanceId.viewMember")}
            </ToggleButton>
          )}
          {!scope.viewHidden("performance.team") && <ToggleButton value="team">{t("performanceId.viewTeam")}</ToggleButton>}
          {!scope.viewHidden("performance.entry") && <ToggleButton value="entry">{t("performanceEntry.toggleLabel")}</ToggleButton>}
        </ToggleButtonGroup>

        {view === "team" && (
          <TextField
            select
            size="small"
            label={t("cohesion.team")}
            value={teamId}
            onChange={(e) => setTeamId(Number(e.target.value))}
            sx={{ minWidth: 260 }}
          >
            {departments.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>

      {view === "person" ? (
        <PersonPerformanceId people={people} selectablePeople={selectablePeople} onSelect={setShownPersonId} onCampaign={setShownCampaignId} />
      ) : view === "entry" ? (
        <PerformanceEntryWithPicker
          selectable={people}
          canEditFor={(p) => isCompanyAdmin || user?.role === "MANAGER" || p.id === user?.id}
        />
      ) : (
        <Stack spacing={2}>
          <BoardPeriodBar
            dates={board.dates}
            currentId={board.currentId}
            onSelect={board.select}
            onNew={() => {
              board.startNew(today());
              setEditing(true);
            }}
            onSave={async () => {
              const ok = await board.save();
              if (ok) setEditing(false);
            }}
            dirty={board.dirty}
            saving={board.saving}
            canEdit={canEditBoard}
            extra={
              canEditBoard && (
                <Button size="small" variant={editing ? "contained" : "outlined"} onClick={() => setEditing((e) => !e)}>
                  {editing ? t("teamBoard.stopEditing") : t("common.edit")}
                </Button>
              )
            }
          />
          <ValidationSummary issues={board.issues} onClose={board.clearIssues} />
          {board.error === "duplicate" && <Alert severity="warning">{t("teamBoard.duplicateDate")}</Alert>}
          {board.error === "save" && <Alert severity="error">{t("teamBoard.saveFailed")}</Alert>}
          <TeamPerformanceIdBoard
            teamId={teamId}
            teamName={departments.find((d) => d.id === teamId)?.name ?? ""}
            board={board.draft}
            patch={board.patch}
            readOnly={!canEditBoard}
            editing={editing && canEditBoard}
          />
        </Stack>
      )}
    </Stack>
  );
}

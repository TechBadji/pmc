import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import { Avatar, Box, ButtonBase, Collapse, Paper, Stack, Tooltip, Typography } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Department, Evaluation, UserRecord } from "@/api/types";
import ReportsCascade, { directReportsIndex } from "@/components/ReportsCascade";
import { EXECUTIVE_BADGE_COLOR, performanceColors } from "@/theme";
import { leadershipStat } from "@/utils/leadership";

const LABEL_WIDTH = 220;
const COL_WIDTH = 111;

interface PersonNodeProps {
  name: string;
  position: string;
  avatar: string | null;
  evaluation?: Evaluation;
  root?: boolean;
  hidePerformance?: boolean;
}

// sx forcé sur le tooltip MUI pour retirer son chrome gris foncé par défaut
// et ne laisser paraître que la Paper claire ci-dessous — même traitement
// que CustomTooltip sur la Matrice ID-3A (survol d'une vignette).
const TOOLTIP_SLOT_SX = { bgcolor: "transparent", p: 0, m: 0, maxWidth: "none", boxShadow: "none" };

/** Contenu du hover — performance en cours (Altitude/HSI/SSI), même habillage
 * (Paper claire bordée) que CustomTooltip sur la Matrice ID-3A. */
function PerformanceTooltip({ name, position, avatar, evaluation, hidePerformance }: { name: string; position: string; avatar: string | null; evaluation?: Evaluation; hidePerformance?: boolean }) {
  const { t } = useTranslation();
  return (
    <Paper elevation={0} sx={{ p: 1.5, minWidth: 200, border: "1px solid", borderColor: "divider" }}>
      <Stack direction="row" spacing={1.25} alignItems="center">
        <Avatar src={avatar ?? undefined} sx={{ width: 32, height: 32, fontSize: 14, bgcolor: "primary.main" }}>
          {name.charAt(0).toUpperCase()}
        </Avatar>
        <Box>
          <Typography variant="subtitle2" fontWeight={700} lineHeight={1.2}>
            {name}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block">
            {position}
          </Typography>
        </Box>
      </Stack>
      {hidePerformance ? null : evaluation ? (
        <>
          <Typography variant="body2" sx={{ mt: 0.75 }}>
            {t("evaluationForm.aptitudes")} (HSI): <strong>{Number(evaluation.hsi).toFixed(1)}</strong> ·{" "}
            {t("evaluationForm.attitudes")} (SSI): <strong>{Number(evaluation.ssi).toFixed(1)}</strong>
          </Typography>
          <Typography variant="body2" sx={{ color: performanceColors[evaluation.performance_rating] }}>
            {t("dashboard.manager.altitude")}: <strong>{evaluation.altitude_percentage}%</strong> —{" "}
            {t(`common.performance.${evaluation.performance_rating}`)}
          </Typography>
        </>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
          {t("evaluations.notEvaluated")}
        </Typography>
      )}
    </Paper>
  );
}

function PersonNode({ name, position, avatar, evaluation, root, hidePerformance }: PersonNodeProps) {
  const size = root ? 70 : 61;
  return (
    <Tooltip
      title={<PerformanceTooltip name={name} position={position} avatar={avatar} evaluation={evaluation} hidePerformance={hidePerformance} />}
      slotProps={{ tooltip: { sx: TOOLTIP_SLOT_SX } }}
    >
      <Stack alignItems="center" spacing={0.5} sx={{ width: "100%", cursor: "inherit" }}>
        <Avatar
          src={avatar ?? undefined}
          sx={{
            width: size,
            height: size,
            fontSize: size / 2.6,
            bgcolor: "primary.main",
            border: "2px solid",
            borderColor: root ? EXECUTIVE_BADGE_COLOR : "divider",
            boxShadow: root ? `0 3px 10px ${EXECUTIVE_BADGE_COLOR}33` : "0 2px 6px rgba(0,0,0,0.08)",
          }}
        >
          {name.charAt(0).toUpperCase()}
        </Avatar>
        <Paper
          elevation={0}
          sx={{ px: 1, py: 0.2, border: "1px solid", borderColor: "divider", borderRadius: 1, width: "100%", textAlign: "center" }}
        >
          <Typography variant="caption" fontWeight={700} noWrap sx={{ fontSize: root ? 14.5 : 13.75 }}>
            {name}
          </Typography>
        </Paper>
        <Box
          sx={{
            px: 1,
            py: 0.2,
            borderRadius: 1,
            width: "100%",
            textAlign: "center",
            bgcolor: root ? EXECUTIVE_BADGE_COLOR : "action.hover",
          }}
        >
          <Typography
            variant="caption"
            fontWeight={600}
            noWrap
            sx={{ color: root ? "#fff" : "text.secondary", lineHeight: 1.25, display: "block", fontSize: root ? 11 : 12 }}
          >
            {position || "—"}
          </Typography>
        </Box>
      </Stack>
    </Tooltip>
  );
}

interface StatRow {
  labelKey: string;
  values: (number | null)[];
  gapBefore?: boolean;
}

/** Personne pouvant occuper la racine de l'organigramme : le CEO sur le
 * tableau de bord entreprise, le manager sur celui de son département. */
interface RootPerson {
  id: number;
  full_name: string;
  position: string;
  avatar: string | null;
}

/**
 * Organigramme d'un responsable et de ceux qui lui reportent, surmontant le
 * tableau des données de carrière — âge, ancienneté, expérience — colonne par
 * colonne. Générique pour servir les deux échelles : CEO et directeurs,
 * manager et son équipe. La dernière ligne (effectif encadré) n'a de sens que
 * lorsque les personnes affichées encadrent elles-mêmes du monde : elle est
 * omise quand aucun effectif n'est fourni.
 */
export default function LeadershipOverview({
  root,
  people,
  partners = [],
  headcountById,
  titleKey = "dashboard.companyAdmin.leadershipTitle",
  lastEvaluationByUser,
  hidePerformance,
  allPeople,
  departments = [],
}: {
  /** Tout l'effectif : quand il est fourni, un clic sur une personne déroule sa ligne hiérarchique. */
  allPeople?: UserRecord[];
  departments?: Department[];
  root: RootPerson;
  people: UserRecord[];
  /** Personnes placées au côté de la racine, sur la ligne du haut (un co-fondateur). */
  partners?: UserRecord[];
  headcountById?: Map<number, number>;
  titleKey?: string;
  lastEvaluationByUser: Map<number, Evaluation>;
  /** Performances non lisibles par le lecteur (pair d'un autre périmètre) : l'infobulle ne les mentionne pas. */
  hidePerformance?: boolean;
}) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<number | null>(null);
  const index = useMemo(() => (allPeople ? directReportsIndex(allPeople, departments) : null), [allPeople, departments]);

  const directors = people;
  const openIdx = directors.findIndex((d) => d.id === openId);
  // Garde la dernière branche affichée pendant que le panneau se referme.
  const [lastShown, setLastShown] = useState<number>(-1);
  if (openIdx >= 0 && openIdx !== lastShown) setLastShown(openIdx);
  const shownIdx = openIdx >= 0 ? openIdx : lastShown;
  const shown = shownIdx >= 0 ? directors[shownIdx] : undefined;
  // Largeur visible de la carte : la branche s'y centre sous le dirigeant et
  // peut déborder de l'organigramme quand il est plus étroit que ses cartes.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, [directors.length]);
  if (directors.length === 0) return null;

  // Chaque chiffre est celui saisi par le dirigeant quand il existe, sinon le calculé.
  const headcounts = directors.map((d) => leadershipStat(d, "team_managers", headcountById?.get(d.id)));

  const statRows: StatRow[] = [
    { labelKey: "dashboard.companyAdmin.age", values: directors.map((d) => leadershipStat(d, "age")) },
    { labelKey: "dashboard.companyAdmin.yearsInRole", values: directors.map((d) => leadershipStat(d, "years_in_role")) },
    { labelKey: "dashboard.companyAdmin.yearsInCompany", values: directors.map((d) => leadershipStat(d, "years_in_company")) },
    { labelKey: "dashboard.companyAdmin.totalExperience", values: directors.map((d) => leadershipStat(d, "total_experience")) },
    ...(headcounts.some((v) => v !== null)
      ? [{ labelKey: "dashboard.companyAdmin.teamHeadcount", values: headcounts, gapBefore: true }]
      : []),
  ];

  // Colonnes fixes partagées par l'organigramme et le tableau ci-dessous —
  // deux grilles séparées, mais des largeurs identiques garantissent que
  // chaque valeur reste alignée sous la photo du directeur correspondant.
  const gridTemplateColumns = `${LABEL_WIDTH}px repeat(${directors.length}, ${COL_WIDTH}px)`;
  const gridMinWidth = LABEL_WIDTH + directors.length * COL_WIDTH;
  const areaW = Math.max(boxW, gridMinWidth);

  return (
    <Paper elevation={0} sx={{ p: { xs: 2, sm: 2.5 }, border: "1px solid", borderColor: "divider" }}>
      <Typography variant="subtitle1" fontWeight={800} textAlign="center" sx={{ color: "primary.main", mb: 2, letterSpacing: 0.3 }}>
        {t(titleKey)}
      </Typography>

      {/* Au-delà de sept ou huit colonnes les grilles sont plus larges que la
          carte : elles défilent alors à l'intérieur de celle-ci. `width: 0`
          avec `minWidth: 100%` empêche leur largeur fixe de remonter jusqu'à
          la page (qui s'élargissait d'autant) ; et le centrage se fait par
          marges automatiques, qui s'annulent quand la grille déborde — un
          `alignItems: center` rognerait son bord gauche sans pouvoir y revenir. */}
      <Box ref={scrollRef} sx={{ display: "flex", flexDirection: "column", overflowX: "auto", width: 0, minWidth: "100%" }}>
        <Box sx={{ display: "grid", gridTemplateColumns, width: `${gridMinWidth}px`, flexShrink: 0, mx: "auto", fontSize: 14.5 }}>
          {/* CEO centré sur les colonnes des directeurs (pas sur toute la
              largeur, décalée par la colonne des intitulés à gauche). */}
          <Box />
          {partners.length === 0 ? (
            <Box sx={{ gridColumn: `2 / ${directors.length + 2}`, justifySelf: "center", width: 128 }}>
              <PersonNode name={root.full_name} position={root.position} avatar={root.avatar} evaluation={lastEvaluationByUser.get(root.id)} root hidePerformance={hidePerformance} />
            </Box>
          ) : (
            // Ligne du haut partagée : les associés à gauche, la racine à
            // droite, reliés par un trait dont le milieu descend vers la
            // ligne du dessous (le trait vertical ci-après est centré).
            <Stack direction="row" alignItems="center" sx={{ gridColumn: `2 / ${directors.length + 2}`, justifySelf: "center" }}>
              {partners.map((p) => (
                <Stack key={p.id} direction="row" alignItems="center">
                  <Box sx={{ width: 200 }}>
                    <PersonNode name={p.full_name || p.email} position={p.position} avatar={p.avatar} evaluation={lastEvaluationByUser.get(p.id)} root hidePerformance={hidePerformance} />
                  </Box>
                  <Box sx={{ width: 90, height: 2, bgcolor: "divider", mb: 6 }} />
                </Stack>
              ))}
              <Box sx={{ width: 200 }}>
                <PersonNode name={root.full_name} position={root.position} avatar={root.avatar} evaluation={lastEvaluationByUser.get(root.id)} root hidePerformance={hidePerformance} />
              </Box>
            </Stack>
          )}

          <Box />
          <Box sx={{ gridColumn: `2 / ${directors.length + 2}`, justifySelf: "center", width: 2, height: 15, bgcolor: "divider" }} />

          {/* barre de connexion horizontale, alignée sur les colonnes directeurs */}
          <Box />
          <Box sx={{ gridColumn: `2 / ${directors.length + 2}`, height: 2, bgcolor: "divider" }} />

          {/* organigramme : flèche + photo de chaque directeur, dans sa colonne */}
          <Box />
          {directors.map((d) => (
            <Stack key={d.id} alignItems="center" spacing={0} sx={{ px: 0.75, pt: 0.25 }}>
              <KeyboardArrowDownRoundedIcon fontSize="small" sx={{ color: "divider" }} />
              {index ? (
                // Un clic déroule toute la ligne hiérarchique de la personne ; un second clic la replie.
                <ButtonBase
                  onClick={() => setOpenId((cur) => (cur === d.id ? null : d.id))}
                  aria-expanded={openId === d.id}
                  sx={{
                    width: "100%",
                    borderRadius: 1.5,
                    p: 0.25,
                    outline: openId === d.id ? `2px solid ${EXECUTIVE_BADGE_COLOR}` : "2px solid transparent",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                >
                  <PersonNode name={d.full_name || d.email} position={d.position} avatar={d.avatar} evaluation={lastEvaluationByUser.get(d.id)} hidePerformance={hidePerformance} />
                </ButtonBase>
              ) : (
                <PersonNode
                  name={d.full_name || d.email}
                  position={d.position}
                  avatar={d.avatar}
                  evaluation={lastEvaluationByUser.get(d.id)}
                  hidePerformance={hidePerformance}
                />
              )}
            </Stack>
          ))}
        </Box>

        {/* Branche du dirigeant choisi, ouverte juste sous sa carte, avant les chiffres. */}
        {index && (
          <Collapse in={openIdx >= 0} timeout={260} unmountOnExit sx={{ width: `${areaW}px`, flexShrink: 0 }}>
            {shown && (
              <ReportsCascade head={shown} index={index} evaluations={lastEvaluationByUser} anchorX={(areaW - gridMinWidth) / 2 + LABEL_WIDTH + shownIdx * COL_WIDTH + COL_WIDTH / 2} width={areaW} />
            )}
          </Collapse>
        )}

        {/* tableau de statistiques — grille séparée mais mêmes colonnes
            fixes (LABEL_WIDTH/COL_WIDTH) que l'organigramme ci-dessus, donc
            chaque valeur reste alignée sous la photo du bon directeur. */}
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns,
            width: `${gridMinWidth}px`,
            flexShrink: 0,
            mx: "auto",
            fontSize: 11.5,
            mt: 1.5,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            overflow: "hidden",
          }}
        >
          {statRows.map((row, rowIdx) => (
            <Box key={row.labelKey} sx={{ display: "contents" }}>
              <Box
                sx={{
                  bgcolor: row.gapBefore ? EXECUTIVE_BADGE_COLOR + "33" : EXECUTIVE_BADGE_COLOR + "1f",
                  px: 1.4,
                  py: 0.55,
                  fontWeight: 700,
                  borderTop: rowIdx === 0 ? "none" : "1px solid",
                  borderColor: "divider",
                }}
              >
                {t(row.labelKey)}
              </Box>
              {row.values.map((v, i) => (
                <Box
                  key={i}
                  sx={{
                    px: 0.85,
                    py: 0.55,
                    textAlign: "center",
                    borderLeft: "1px solid",
                    borderTop: rowIdx === 0 ? "none" : "1px solid",
                    borderColor: "divider",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {v !== null ? String(v).padStart(2, "0") : "—"}
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      </Box>
    </Paper>
  );
}

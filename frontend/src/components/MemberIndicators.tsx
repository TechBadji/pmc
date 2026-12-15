import { Box, Stack, Tooltip, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { Evaluation, SkillScore } from "@/api/types";
import { HARD_SKILLS_COLOR, SOFT_SKILLS_COLOR, performanceColors } from "@/theme";
import { ratingForAltitude } from "@/utils/performance";
import { skillScoreDescription, skillScoreLabel } from "@/utils/skillScale";
import { AltitudeRing, DISPLAY, HeroFigure, INK, INK_SOFT, MID, NUM, Panel } from "./CeoIndicators";

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1).replace(".", ",")}`;
const num = (v: unknown) => Number(v);

/** Une compétence : nom, barre sur 5, note et libellé de l'échelle en bulle. */
function SkillRow({ s }: { s: SkillScore }) {
  const { t } = useTranslation();
  const kind = s.skill_type === "HARD" ? "hard" : "soft";
  const color = s.skill_type === "HARD" ? HARD_SKILLS_COLOR : SOFT_SKILLS_COLOR;
  const v = num(s.score);
  return (
    <Tooltip title={skillScoreDescription(t, kind, v) ?? ""} placement="top-start">
      <Stack direction="row" alignItems="center" spacing={1.5}>
        <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{s.skill_name}</Typography>
        <Box sx={{ width: 90, height: 6, borderRadius: 3, bgcolor: "action.hover", flexShrink: 0 }}>
          <Box sx={{ width: `${(v / 5) * 100}%`, height: "100%", borderRadius: 3, bgcolor: color }} />
        </Box>
        <Typography variant="body2" fontWeight={700} sx={{ width: 32, textAlign: "right", color, ...NUM }}>{v.toFixed(1).replace(".0", "").replace(".", ",")}</Typography>
      </Stack>
    </Tooltip>
  );
}

/** Tableau de bord du collaborateur : sa dernière évaluation, en regard de la précédente. */
export default function MemberIndicators({ evaluations }: { evaluations: Evaluation[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const sorted = [...evaluations].sort((a, b) => b.campaign_start_date.localeCompare(a.campaign_start_date));
  const now = sorted[0];
  if (!now) return null;
  const prev = sorted[1];
  const alt = num(now.altitude_percentage);
  const delta = prev ? alt - num(prev.altitude_percentage) : null;
  const hsi = num(now.hsi);
  const ssi = num(now.ssi);

  const quadrants = [
    { key: "quadrantExperts", hi: true, si: false, color: HARD_SKILLS_COLOR },
    { key: "quadrantTalents", hi: true, si: true, color: performanceColors.OUTSTANDING },
    { key: "quadrantWatch", hi: false, si: false, color: performanceColors.VERY_LOW },
    { key: "quadrantRelational", hi: false, si: true, color: SOFT_SKILLS_COLOR },
  ];
  const mine = quadrants.find((q) => q.hi === hsi >= MID && q.si === ssi >= MID)!;

  const skills = now.skill_scores.filter((s) => Number.isFinite(num(s.score)) && num(s.score) > 0);
  const byScore = [...skills].sort((a, b) => num(b.score) - num(a.score));
  const top = byScore.slice(0, 3);
  const low = byScore.length > 3 ? byScore.slice(-3).reverse().filter((s) => !top.includes(s)) : [];

  const history = [...sorted].reverse().slice(-6);

  return (
    <Stack spacing={2}>
      <Box sx={{ bgcolor: INK, color: "#fff", borderRadius: 3, px: { xs: 2.5, md: 4 }, py: { xs: 2.5, md: 3 } }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={{ xs: 2.5, md: 4 }} alignItems={{ md: "center" }}>
          <Stack direction="row" spacing={3} alignItems="center">
            <AltitudeRing value={alt} />
            <Box>
              <Typography sx={{ fontFamily: DISPLAY, fontWeight: 800, fontSize: 26, lineHeight: 1.15 }}>{t("memberIndicators.heroTitle")}</Typography>
              <Typography variant="body2" sx={{ color: INK_SOFT, mt: 0.5 }}>{t("ceoIndicators.subtitle", { campaign: now.campaign_name })}</Typography>
              <Typography variant="body2" sx={{ color: INK_SOFT, mt: 1.5 }}>
                {t("memberIndicators.altitude")} · {t(`common.performance.${ratingForAltitude(alt)}`)}
              </Typography>
            </Box>
          </Stack>
          <Box sx={{ flex: 1, display: "grid", gap: 1, rowGap: 1.5, gridTemplateColumns: "repeat(2, 1fr)", borderLeft: { md: "1px solid rgba(255,255,255,0.14)" }, pl: { md: 3 } }}>
            <HeroFigure
              label={t("ceoIndicators.evolution")}
              value={delta === null ? "—" : `${signed(delta)} pts`}
              color={delta === null ? undefined : delta >= 0 ? "#7fdc8a" : "#ff9a8a"}
              detail={prev ? t("memberIndicators.vsCampaign", { campaign: prev.campaign_name }) : t("memberIndicators.firstEvaluation")}
            />
            <HeroFigure
              label={t("memberIndicators.objectives")}
              value={`${num(now.business_objectives_score).toFixed(0)} %`}
              detail={t("memberIndicators.peopleObjectives", { value: num(now.people_objectives_score).toFixed(0) })}
            />
            <HeroFigure
              label={t("memberIndicators.aptitudes")}
              value={`${hsi.toFixed(2).replace(".", ",")} / 5`}
              detail={skillScoreLabel(t, "hard", hsi, true) ?? undefined}
              onClick={() => navigate("/my-performance-id")}
            />
            <HeroFigure
              label={t("memberIndicators.attitudes")}
              value={`${ssi.toFixed(2).replace(".", ",")} / 5`}
              detail={skillScoreLabel(t, "soft", ssi, true) ?? undefined}
              onClick={() => navigate("/my-performance-id")}
            />
          </Box>
        </Stack>
      </Box>

      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" } }}>
        <Panel title={t("memberIndicators.positionTitle")} onOpen={() => navigate("/my-performance-id")}>
          <Stack direction="row" spacing={1}>
            <Typography variant="caption" sx={{ writingMode: "vertical-rl", transform: "rotate(180deg)", color: HARD_SKILLS_COLOR, fontWeight: 700, textAlign: "center" }}>
              {t("ceoIndicators.aptitudes")}
            </Typography>
            <Box sx={{ flex: 1 }}>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px", bgcolor: "divider", borderRadius: 1.5, overflow: "hidden" }}>
                {quadrants.map((q) => {
                  const here = q === mine;
                  return (
                    <Stack key={q.key} justifyContent="center" sx={{ bgcolor: "background.paper", p: 1.5, minHeight: 78, position: "relative" }}>
                      <Box sx={{ position: "absolute", inset: 0, bgcolor: q.color, opacity: here ? 0.16 : 0.04 }} />
                      {here && <Box sx={{ position: "absolute", inset: 0, border: `2px solid ${q.color}` }} />}
                      <Typography variant="body2" sx={{ position: "relative", fontWeight: here ? 700 : 400, color: here ? q.color : "text.secondary" }}>
                        {t(`id3aMatrix.${q.key}`)}
                      </Typography>
                      {here && (
                        <Typography variant="caption" sx={{ position: "relative", ...NUM }}>
                          {t("memberIndicators.youAreHere", { hsi: hsi.toFixed(2).replace(".", ","), ssi: ssi.toFixed(2).replace(".", ",") })}
                        </Typography>
                      )}
                    </Stack>
                  );
                })}
              </Box>
              <Typography variant="caption" sx={{ display: "block", textAlign: "center", mt: 0.5, color: SOFT_SKILLS_COLOR, fontWeight: 700 }}>
                {t("ceoIndicators.attitudes")}
              </Typography>
            </Box>
          </Stack>
        </Panel>

        <Panel title={t("memberIndicators.historyTitle")}>
          {history.length < 2 ? (
            <Typography variant="body2" color="text.secondary">{t("memberIndicators.historyEmpty")}</Typography>
          ) : (
            <Stack spacing={1.1}>
              {history.map((e) => {
                const a = num(e.altitude_percentage);
                return (
                  <Stack key={e.id} direction="row" alignItems="center" spacing={1.5}>
                    <Typography variant="body2" sx={{ width: 130, flexShrink: 0 }} noWrap>{e.campaign_name}</Typography>
                    <Box sx={{ flex: 1, height: 8, bgcolor: "action.hover", borderRadius: 4, position: "relative" }}>
                      <Box sx={{ width: `${Math.min(a, 125) / 1.25}%`, height: "100%", borderRadius: 4, bgcolor: performanceColors[ratingForAltitude(a)] }} />
                      <Box sx={{ position: "absolute", top: -3, bottom: -3, left: `${90 / 1.25}%`, width: 2, bgcolor: "text.secondary", opacity: 0.6 }} />
                    </Box>
                    <Typography variant="body2" fontWeight={700} sx={{ width: 56, textAlign: "right", whiteSpace: "nowrap", color: performanceColors[ratingForAltitude(a)], ...NUM }}>
                      {a.toFixed(0)} %
                    </Typography>
                  </Stack>
                );
              })}
              <Typography variant="caption" color="text.secondary">{t("memberIndicators.historyHint")}</Typography>
            </Stack>
          )}
        </Panel>

        {skills.length > 0 && (
          <Panel title={t("memberIndicators.skillsTitle")} span={2} onOpen={() => navigate("/my-performance-id")}>
            <Box sx={{ display: "grid", gap: 3, gridTemplateColumns: { xs: "1fr", md: low.length ? "1fr 1fr" : "1fr" } }}>
              <Stack spacing={1}>
                <Typography variant="body2" fontWeight={700} sx={{ color: INK }}>{t("memberIndicators.topSkills")}</Typography>
                {top.map((s) => <SkillRow key={`${s.skill_type}-${s.skill_name}`} s={s} />)}
              </Stack>
              {low.length > 0 && (
                <Stack spacing={1}>
                  <Typography variant="body2" fontWeight={700} sx={{ color: INK }}>{t("memberIndicators.lowSkills")}</Typography>
                  {low.map((s) => <SkillRow key={`${s.skill_type}-${s.skill_name}`} s={s} />)}
                </Stack>
              )}
            </Box>
          </Panel>
        )}
      </Box>
    </Stack>
  );
}

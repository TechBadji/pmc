import { CircularProgress, Stack } from "@mui/material";
import { Suspense, lazy } from "react";
import { Route, Routes } from "react-router-dom";
import AppLayout from "@/components/layout/AppLayout";
import { PeerDirectionScope } from "@/app/peerDirection";
import ProtectedRoute from "@/components/layout/ProtectedRoute";
import ChangePasswordPage from "@/features/auth/ChangePasswordPage";
import LoginPage from "@/features/auth/LoginPage";
import TwoFactorDialog from "@/features/auth/TwoFactorDialog";
import SessionSync from "@/components/sessions/SessionSync";
import NotFoundPage from "@/pages/NotFoundPage";

/* Chaque écran est chargé à la demande. Les planches de cette application
 * embarquent des bibliothèques graphiques lourdes — Recharts est importé par
 * six écrans — et tout servir au premier affichage faisait payer à chaque
 * utilisateur, à chaque connexion, le poids de pages qu'il n'ouvrira peut-être
 * jamais. Seuls la connexion et le changement de mot de passe restent dans le
 * paquet initial : ce sont les deux écrans que tout le monde traverse. */
/* Variantes figées de la page de connexion, servies pour comparer plusieurs
 * directions artistiques côte à côte. Chargées à la demande : ce sont des
 * planches de travail, elles n'ont rien à faire dans le paquet initial. */
const LoginPage1 = lazy(() => import("@/features/auth/variants/login1/LoginPage1"));
const LoginPage2 = lazy(() => import("@/features/auth/variants/login2/LoginPage2"));
const LandingV2 = lazy(() => import("@/features/v2/LandingV2"));
const LoginV2 = lazy(() => import("@/features/v2/LoginV2"));

const ActionPlansPage = lazy(() => import("@/pages/ActionPlansPage"));
const BulkUploadPage = lazy(() => import("@/pages/BulkUploadPage"));
const CohesionFormPage = lazy(() => import("@/pages/CohesionFormPage"));
const CohesionSurveyPage = lazy(() => import("@/pages/CohesionSurveyPage"));
const CompaniesPage = lazy(() => import("@/pages/CompaniesPage"));
const CompanyDepartmentsPage = lazy(() => import("@/pages/CompanyDepartmentsPage"));
const DashboardPage = lazy(() => import("@/pages/DashboardPage"));
const DepartmentDetailPage = lazy(() => import("@/pages/DepartmentDetailPage"));
const DirectorsPerformanceReviewPage = lazy(() => import("@/pages/DirectorsPerformanceReviewPage"));
const EvaluationCampaignsPage = lazy(() => import("@/pages/EvaluationCampaignsPage"));
const EvaluationFormPage = lazy(() => import("@/pages/EvaluationFormPage"));
const EvaluationsPage = lazy(() => import("@/pages/EvaluationsPage"));
const ID3AMatrixPage = lazy(() => import("@/pages/ID3AMatrixPage"));
const LogsPage = lazy(() => import("@/pages/LogsPage"));
const MyPerformancePage = lazy(() => import("@/pages/MyPerformancePage"));
const MyPerformanceIdPage = lazy(() => import("@/pages/MyPerformanceIdPage"));
const LeadershipStatsPage = lazy(() => import("@/pages/LeadershipStatsPage"));
const CompanyDisplayScopePage = lazy(() => import("@/pages/CompanyDisplayScopePage"));
const CompanyCohesionCriteriaPage = lazy(() => import("@/pages/CompanyCohesionCriteriaPage"));
const CohesionCriteriaAdminPage = lazy(() => import("@/pages/CohesionCriteriaAdminPage"));
const CompanyBrandingPage = lazy(() => import("@/pages/CompanyBrandingPage"));
const PresencePage = lazy(() => import("@/pages/PresencePage"));
const SessionsAdminPage = lazy(() => import("@/pages/SessionsAdminPage"));
const ReportArchivesPage = lazy(() => import("@/pages/ReportArchivesPage"));
const MyStrengthsPage = lazy(() => import("@/pages/MyStrengthsPage"));
const PsychologicalSafetyPage = lazy(() => import("@/pages/PsychologicalSafetyPage"));
const PsychologicalSafetyReviewPage = lazy(() => import("@/pages/PsychologicalSafetyReviewPage"));
const DisplayScopeAdminPage = lazy(() => import("@/pages/DisplayScopeAdminPage"));
const PlatformUsersPage = lazy(() => import("@/pages/PlatformUsersPage"));
const TeamCohesionPage = lazy(() => import("@/pages/TeamCohesionPage"));
const PasswordResetRequestsPage = lazy(() => import("@/pages/PasswordResetRequestsPage"));
const PerformancePage = lazy(() => import("@/pages/PerformancePage"));
const ProfilePage = lazy(() => import("@/pages/ProfilePage"));
const SettingsPage = lazy(() => import("@/pages/SettingsPage"));
const SkillsAdminPage = lazy(() => import("@/pages/SkillsAdminPage"));
const TalentsDashboardPage = lazy(() => import("@/pages/TalentsDashboardPage"));
const SkillsPage = lazy(() => import("@/pages/SkillsPage"));
const TeamsPage = lazy(() => import("@/pages/TeamsPage"));

/** Le temps du chargement d'un écran, on garde la place plutôt que de faire
 * sauter la mise en page. */
function RouteFallback() {
  return (
    <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
      <CircularProgress />
    </Stack>
  );
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <TwoFactorDialog />
      <SessionSync />
      <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/login1" element={<LoginPage1 />} />
      <Route path="/login2" element={<LoginPage2 />} />
      {/* Planches v2 (accueil + connexion), testées en local uniquement. */}
      <Route path="/v2" element={<LandingV2 />} />
      <Route path="/login-v2" element={<LoginV2 />} />

      <Route element={<ProtectedRoute />}>
        <Route path="/change-password" element={<ChangePasswordPage />} />

        <Route element={<AppLayout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/companies" element={<CompaniesPage />} />
          <Route path="/platform-users" element={<PlatformUsersPage />} />
          <Route path="/companies/:companyId/departments" element={<CompanyDepartmentsPage />} />
          <Route path="/companies/:companyId/upload" element={<BulkUploadPage />} />
          <Route path="/companies/:companyId/display" element={<CompanyDisplayScopePage />} />
          <Route path="/companies/:companyId/cohesion-criteria" element={<CompanyCohesionCriteriaPage />} />
          <Route path="/display-scope" element={<DisplayScopeAdminPage />} />
          <Route path="/display-scope/:companyId" element={<DisplayScopeAdminPage />} />
          <Route path="/cohesion-criteria" element={<CohesionCriteriaAdminPage />} />
          <Route path="/cohesion-criteria/:companyId" element={<CohesionCriteriaAdminPage />} />
          <Route path="/branding" element={<CompanyBrandingPage />} />
          <Route path="/branding/:companyId" element={<CompanyBrandingPage />} />
          <Route path="/presence" element={<PresencePage />} />
          <Route path="/sessions" element={<SessionsAdminPage />} />
          <Route path="/reports" element={<ReportArchivesPage />} />
          <Route path="/skills-admin" element={<SkillsAdminPage />} />
          <Route path="/upload" element={<BulkUploadPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/departments/:id" element={<DepartmentDetailPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/cohesion" element={<PeerDirectionScope rubric="COHESION"><CohesionFormPage /></PeerDirectionScope>} />
          <Route path="/cohesion-survey" element={<CohesionSurveyPage />} />
          <Route path="/cohesion-survey-org" element={<CohesionSurveyPage scope="ORGANISATION" />} />
          <Route path="/id3a-matrix" element={<PeerDirectionScope rubric="ID3A"><ID3AMatrixPage /></PeerDirectionScope>} />
          <Route path="/talents-dashboard" element={<TalentsDashboardPage />} />
          <Route path="/evaluation-campaigns" element={<EvaluationCampaignsPage />} />
          <Route path="/evaluations" element={<PeerDirectionScope rubric="EVALUATIONS"><EvaluationsPage /></PeerDirectionScope>} />
          <Route path="/evaluations/new" element={<EvaluationFormPage />} />
          <Route path="/evaluations/:id" element={<EvaluationFormPage />} />
          <Route path="/directors-performance-review" element={<DirectorsPerformanceReviewPage />} />
          <Route path="/action-plans" element={<ActionPlansPage />} />
          <Route path="/performances" element={<PerformancePage />} />
          <Route path="/my-performance" element={<MyPerformancePage />} />
          <Route path="/my-performance-id" element={<MyPerformanceIdPage />} />
          <Route path="/leadership-stats" element={<LeadershipStatsPage />} />
          <Route path="/team-cohesion" element={<TeamCohesionPage />} />
          <Route path="/my-strengths" element={<MyStrengthsPage />} />
          <Route path="/psychological-safety" element={<PsychologicalSafetyPage />} />
          <Route path="/psychological-safety-review" element={<PsychologicalSafetyReviewPage />} />
          <Route path="/password-requests" element={<PasswordResetRequestsPage />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
      </Routes>
    </Suspense>
  );
}

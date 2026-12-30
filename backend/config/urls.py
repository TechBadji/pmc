"""URL principal de l'API ID-PMC."""
from apps.core.presence import PresenceView
from apps.teams.report_views import ReportJobDownloadView, ReportJobView, ReportPdfView
from django.conf import settings
from django.contrib import admin
from django.http import HttpResponse
from django.urls import include, path, re_path
from django.views.static import serve as serve_static
from rest_framework.routers import DefaultRouter

from apps.core import session_views

from apps.actionplans.views import ActionPlanViewSet
from apps.core.views import (
    AuditLogViewSet,
    ChangePasswordView,
    CompanyViewSet,
    DepartmentViewSet,
    ForgotPasswordView,
    MeView,
    PasswordResetRequestViewSet,
    GuessSheetViewSet,
    PerformanceProfileViewSet,
    LoginCodeView,
    LoginView,
    LogoutView,
    CsrfView,
    SessionStateView,
    SessionRefreshView,
    UserViewSet,
)
from apps.core.settings_views import (
    CompanySettingsView,
    DataResetCatalogueView,
    DataResetPreviewView,
    DataResetView,
    PeerAccessView,
)
from apps.evaluations.views import (
    EvaluationCampaignViewSet,
    EvaluationViewSet,
    EmployeeSelfAssessmentViewSet,
    ManagerialSelfAssessmentViewSet,
    ManagerialSynthesisViewSet,
    Feedback360ViewSet,
    MonkeyManagementAssessmentViewSet,
    PerformanceObjectiveViewSet,
    ReportArchiveViewSet,
    SkillNoteViewSet,
)
from apps.skills.views import SkillItemViewSet, SkillMatrixViewSet
from apps.core.platform_users import PlatformUserViewSet
from apps.teams.leadership import LeadershipRelationshipViewSet
from apps.teams.views import (
    CohesionResponseViewSet,
    EnpsResponseViewSet,
    PsychologicalSafetyResponseViewSet,
    PsychologicalSafetyReviewViewSet,
    TeamBoardViewSet,
    TeamCohesionAnalysisViewSet,
    TeamRelationshipViewSet,
)

router = DefaultRouter()
router.register("companies", CompanyViewSet, basename="company")
router.register("departments", DepartmentViewSet, basename="department")
router.register("users", UserViewSet, basename="user")
router.register("platform-users", PlatformUserViewSet, basename="platform-user")
router.register("skill-matrices", SkillMatrixViewSet, basename="skill-matrix")
router.register("skill-items", SkillItemViewSet, basename="skill-item")
router.register("evaluation-campaigns", EvaluationCampaignViewSet, basename="evaluation-campaign")
router.register("evaluations", EvaluationViewSet, basename="evaluation")
router.register("skill-notes", SkillNoteViewSet, basename="skill-note")
router.register("self-assessments", EmployeeSelfAssessmentViewSet, basename="self-assessment")
router.register("managerial-self-assessments", ManagerialSelfAssessmentViewSet, basename="managerial-self-assessment")
router.register("managerial-syntheses", ManagerialSynthesisViewSet, basename="managerial-synthesis")
router.register("feedback-360", Feedback360ViewSet, basename="feedback-360")
router.register("report-archives", ReportArchiveViewSet, basename="report-archive")
router.register("monkey-management-assessments", MonkeyManagementAssessmentViewSet, basename="monkey-management-assessment")
router.register("performance-objectives", PerformanceObjectiveViewSet, basename="performance-objective")
router.register("cohesion-analyses", TeamCohesionAnalysisViewSet, basename="cohesion-analysis")
router.register("enps-responses", EnpsResponseViewSet, basename="enps-response")
router.register("psychological-safety-responses", PsychologicalSafetyResponseViewSet, basename="psi-response")
router.register("psychological-safety-review", PsychologicalSafetyReviewViewSet, basename="psi-review")
router.register("cohesion-responses", CohesionResponseViewSet, basename="cohesion-response")
router.register("team-relationships", TeamRelationshipViewSet, basename="team-relationship")
router.register("leadership-relationships", LeadershipRelationshipViewSet, basename="leadership-relationship")
router.register("team-boards", TeamBoardViewSet, basename="team-board")
router.register("action-plans", ActionPlanViewSet, basename="action-plan")
router.register("password-reset-requests", PasswordResetRequestViewSet, basename="password-reset-request")
router.register("audit-logs", AuditLogViewSet, basename="audit-log")
router.register("guess-sheets", GuessSheetViewSet, basename="guess-sheet")
router.register("performance-profiles", PerformanceProfileViewSet, basename="performance-profile")

urlpatterns = [
    path("health/", lambda request: HttpResponse("ok"), name="health"),
    path("admin/", admin.site.urls),
    path("api/auth/login/", LoginView.as_view(), name="login"),
    path("api/auth/login/code/", LoginCodeView.as_view(), name="login_code"),
    path("api/auth/logout/", LogoutView.as_view(), name="logout"),
    path("api/auth/csrf/", CsrfView.as_view(), name="csrf"),
    path("api/auth/session/", SessionStateView.as_view(), name="session"),
    path("api/auth/session/refresh/", SessionRefreshView.as_view(), name="session_refresh"),
    path("api/auth/sessions/", session_views.MySessionsView.as_view(), name="my_sessions"),
    path("api/auth/sessions/revoke-others/", session_views.RevokeOtherSessionsView.as_view(), name="my_sessions_revoke_others"),
    path("api/auth/sessions/<int:pk>/", session_views.MySessionDetailView.as_view(), name="my_session"),
    path("api/admin/sessions/", session_views.AdminSessionsView.as_view(), name="admin_sessions"),
    path("api/admin/sessions/revoke/", session_views.AdminRevokeSessionsView.as_view(), name="admin_sessions_revoke"),
    path("api/admin/sessions/policy/", session_views.AdminSessionPolicyView.as_view(), name="admin_session_policy"),
    path("api/admin/sessions/limit/", session_views.AdminSessionLimitView.as_view(), name="admin_sessions_limit"),
    path("api/admin/sessions/<int:pk>/", session_views.AdminSessionDetailView.as_view(), name="admin_session"),
    path("api/admin/login-lockouts/", session_views.AdminLoginLockoutsView.as_view(), name="admin_login_lockouts"),
    path("api/auth/me/", MeView.as_view(), name="me"),
    path("api/auth/change-password/", ChangePasswordView.as_view(), name="change_password"),
    path("api/auth/forgot-password/", ForgotPasswordView.as_view(), name="forgot_password"),
    path("api/presence/", PresenceView.as_view(), name="presence"),
    path("api/reports/pdf/", ReportPdfView.as_view(), name="report-pdf"),
    path("api/reports/jobs/", ReportJobView.as_view(), name="report-jobs"),
    path("api/reports/jobs/<int:pk>/", ReportJobView.as_view(), name="report-job"),
    path("api/reports/jobs/<int:pk>/download/", ReportJobDownloadView.as_view(), name="report-job-download"),
    path("api/company-settings/", CompanySettingsView.as_view(), name="company-settings"),
    path("api/company-settings/peer-access/", PeerAccessView.as_view(), name="peer-access"),
    path("api/company-settings/data-reset/", DataResetCatalogueView.as_view(), name="data-reset-catalogue"),
    path("api/company-settings/data-reset/preview/", DataResetPreviewView.as_view(), name="data-reset-preview"),
    path("api/company-settings/data-reset/run/", DataResetView.as_view(), name="data-reset-run"),
    path("api/", include(router.urls)),
]

urlpatterns += [
    # `django.conf.urls.static.static()` no-op quand DEBUG=False (vérifié en
    # interne, indépendamment de tout `if settings.DEBUG` autour de l'appel)
    # — on enregistre donc la route manuellement pour qu'elle fonctionne
    # aussi en production (voir MEDIA_ROOT toujours servi dans settings.py).
    re_path(
        r"^media/(?P<path>.*)$",
        serve_static,
        {"document_root": settings.MEDIA_ROOT},
    ),
]

import type { Role } from "@/api/types";

export interface NavItem {
  labelKey: string;
  path: string;
  /** Sous-menus : l'entrée n'est alors qu'un titre repliable, sans page propre. */
  children?: NavItem[];
  icon:
    | "dashboard"
    | "business"
    | "groups"
    | "hub"
    | "scatterPlot"
    | "assignment"
    | "person"
    | "school"
    | "upload"
    | "lockReset"
    | "history"
    | "event"
    | "insights"
    | "online"
    | "devices"
    | "archive"
    | "image"
    | "visibility";
}

export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  SUPER_ADMIN: [
    { labelKey: "nav.dashboard", path: "/", icon: "dashboard" },
    { labelKey: "nav.companies", path: "/companies", icon: "business" },
    { labelKey: "nav.platformUsers", path: "/platform-users", icon: "groups" },
    { labelKey: "nav.displayScopeAdmin", path: "/display-scope", icon: "visibility" },
    { labelKey: "nav.skillMatrices", path: "/skills-admin", icon: "school" },
    { labelKey: "nav.psychologicalSafety", path: "/psychological-safety-review", icon: "insights" },
    { labelKey: "nav.cohesionCriteria", path: "/cohesion-criteria", icon: "hub" },
    { labelKey: "nav.branding", path: "/branding", icon: "image" },
    { labelKey: "nav.bulkUpload", path: "/upload", icon: "upload" },
    { labelKey: "nav.passwordRequests", path: "/password-requests", icon: "lockReset" },
    { labelKey: "nav.logs", path: "/logs", icon: "history" },
    { labelKey: "nav.presence", path: "/presence", icon: "online" },
    { labelKey: "nav.sessions", path: "/sessions", icon: "devices" },
    { labelKey: "nav.reportArchives", path: "/reports", icon: "archive" },
  ],
  COMPANY_ADMIN: [
    { labelKey: "nav.dashboard", path: "/", icon: "dashboard" },
    { labelKey: "nav.teams", path: "/teams", icon: "groups" },
    { labelKey: "nav.cohesion", path: "/cohesion", icon: "hub" },
    { labelKey: "nav.skillMatrices", path: "/skills", icon: "school" },
    { labelKey: "nav.id3aMatrix", path: "/id3a-matrix", icon: "scatterPlot" },
    { labelKey: "nav.talentsDashboard", path: "/talents-dashboard", icon: "insights" },
    { labelKey: "nav.evaluationCampaigns", path: "/evaluation-campaigns", icon: "event" },
    { labelKey: "nav.evaluations", path: "/evaluations", icon: "assignment" },
    { labelKey: "nav.actionPlans", path: "/action-plans", icon: "assignment" },
    { labelKey: "nav.performances", path: "/performances", icon: "person" },
    { labelKey: "nav.myPerformanceId", path: "/my-performance-id", icon: "person" },
    { labelKey: "nav.passwordRequests", path: "/password-requests", icon: "lockReset" },
  ],
  MANAGER: [
    { labelKey: "nav.dashboard", path: "/", icon: "dashboard" },
    { labelKey: "nav.myTeam", path: "/teams", icon: "groups" },
    { labelKey: "nav.cohesion", path: "/cohesion", icon: "hub" },
    { labelKey: "nav.id3aMatrix", path: "/id3a-matrix", icon: "scatterPlot" },
    { labelKey: "nav.talentsDashboard", path: "/talents-dashboard", icon: "insights" },
    { labelKey: "nav.evaluations", path: "/evaluations", icon: "assignment" },
    { labelKey: "nav.actionPlans", path: "/action-plans", icon: "assignment" },
    { labelKey: "nav.performances", path: "/performances", icon: "person" },
    { labelKey: "nav.myPerformanceId", path: "/my-performance-id", icon: "person" },
  ],
  MEMBER: [
    { labelKey: "nav.dashboard", path: "/", icon: "dashboard" },
    { labelKey: "nav.cohesionSurvey", path: "/cohesion-survey", icon: "hub" },
    { labelKey: "nav.cohesionSurveyOrg", path: "/cohesion-survey-org", icon: "business" },
    { labelKey: "nav.teamCohesion", path: "/team-cohesion", icon: "groups" },
    { labelKey: "nav.evaluations", path: "/evaluations", icon: "assignment" },
    { labelKey: "nav.myPerformanceId", path: "/my-performance-id", icon: "person" },
  ],
};

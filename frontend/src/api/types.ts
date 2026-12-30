export type Role = "SUPER_ADMIN" | "COMPANY_ADMIN" | "MANAGER" | "MEMBER";
export type Plan = "DEMO" | "STANDARD" | "PREMIUM";
export type ThemePreference = "LIGHT" | "DARK" | "SYSTEM";
export type AppLanguage = "fr" | "en";

export interface Me {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  role: Role;
  role_display: string;
  position: string;
  company: number | null;
  company_name: string | null;
  company_cohesion_min_respondents: number | null;
  /** Critères de cohésion réécrits pour l'entreprise : dix libellés, une chaîne
   *  vide gardant le libellé par défaut ; liste vide = tous par défaut. */
  company_cohesion_criteria?: string[];
  /** Logo de l'entreprise (adresse relative, servie par /media/), ou `null`. */
  company_logo?: string | null;
  company_branding?: CompanyBranding | null;
  /** Périmètre affiché pour l'entreprise (voir `utils/displayScope.ts`). */
  company_display_scope?: { nav?: Record<string, string[]>; hidden_views?: string[]; hidden_views_by_role?: Record<string, string[]> };
  department: number | null;
  department_name: string | null;
  manager: number | null;
  must_change_password: boolean;
  avatar: string | null;
  avatar_full_body: string | null;
  phone: string;
  birth_date: string | null;
  age: number | null;
  career_start_date: string | null;
  total_experience_years: number | null;
  hire_date: string | null;
  years_in_company: number | null;
  role_start_date: string | null;
  years_in_current_role: number | null;
  theme_preference: ThemePreference;
  language: AppLanguage;
}

export interface PlanFeatures {
  label: string;
  max_users: number | null;
  max_departments: number | null;
  cohesion_analysis: boolean;
  id3a_matrix: boolean;
  action_plans: boolean;
  bulk_upload: boolean;
  custom_skill_matrices: boolean;
  data_export: boolean;
}

export interface Company {
  id: number;
  name: string;
  slug: string;
  sector: string;
  employee_count: number;
  plan: Plan;
  plan_features: PlanFeatures;
  is_active: boolean;
  is_compliant: boolean;
  admin_first_name: string;
  admin_last_name: string;
  admin_user: number | null;
  admin_email: string | null;
  admin_login: string | null;
  admin_is_active: boolean | null;
  admin_must_change_password: boolean | null;
  /** Périmètre affiché de l'entreprise (voir `utils/displayScope.ts`). */
  display_scope?: import("@/utils/displayScope").DisplayScope;
  /** Critères de cohésion réécrits : dix libellés ("" = défaut), ou liste vide. */
  cohesion_criteria?: string[];
  logo?: string | null;
  branding?: CompanyBranding;
  user_count: number;
  department_count: number;
  created_at: string;
  /** Double authentification par e-mail exigée pour les comptes de l'entreprise. */
  two_factor_enabled?: boolean;
  feedback360_framework?: "v2" | "sunu";
}

export interface Department {
  id: number;
  company: number;
  name: string;
  code: string;
  manager: number | null;
  manager_name: string | null;
  manager_position: string | null;
  member_count: number;
  /** Direction de rattachement : renseigné pour un service, nul pour une
   * direction. La hiérarchie s'arrête à ce niveau. */
  parent: number | null;
  parent_name: string | null;
  service_count: number;
}

export interface UserRecord {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  full_name: string;
  role: Role;
  role_display: string;
  position: string;
  company: number;
  department: number | null;
  department_name: string | null;
  manager: number | null;
  is_active: boolean;
  generated_login: string;
  must_change_password: boolean;
  avatar: string | null;
  avatar_full_body: string | null;
  phone: string;
  birth_date: string | null;
  age: number | null;
  career_start_date: string | null;
  total_experience_years: number | null;
  hire_date: string | null;
  years_in_company: number | null;
  /** Place fixée dans l'aperçu de l'équipe dirigeante : 0 = au côté du dirigeant, 1… = rang en dessous. */
  leadership_rank?: number | null;
  /** Chiffres de l'aperçu de l'équipe dirigeante saisis par le dirigeant ; ils l'emportent sur les valeurs calculées. */
  leadership_stats?: Partial<Record<"age" | "years_in_role" | "years_in_company" | "total_experience" | "team_managers", number>>;
  role_start_date: string | null;
  years_in_current_role: number | null;
  theme_preference: ThemePreference;
  language: AppLanguage;
}

export interface BulkUploadCreatedRow {
  row: number;
  full_name: string;
  email: string;
  login: string;
  department: string;
  role: string;
  password: string;
}

export interface BulkUploadErrorRow {
  row: number;
  error: string;
}

export interface BulkUploadResult {
  created: BulkUploadCreatedRow[];
  errors: BulkUploadErrorRow[];
  created_count: number;
}

export type PerformanceRating =
  | "VERY_LOW"
  | "LOW"
  | "AVERAGE"
  | "GOOD"
  | "OUTSTANDING";

export interface SkillScore {
  id: number;
  evaluation: number;
  skill_item: number;
  skill_name: string;
  skill_type: "HARD" | "SOFT";
  score: string;
  objective_score: string | null;
  achievement_rate: string | null;
}

export interface Evaluation {
  id: number;
  user: number;
  user_name: string;
  user_position: string;
  user_age: number | null;
  user_role: Role;
  user_department: string | null;
  user_avatar: string | null;
  evaluator: number | null;
  campaign: number;
  campaign_name: string;
  campaign_start_date: string;
  campaign_end_date: string;
  campaign_is_closed: boolean;
  business_objectives_score: string;
  objectives_set_on?: string | null;
  evaluated_on?: string | null;
  next_evaluation_on?: string | null;
  manager_visa?: string;
  people_objectives_score: string;
  notes: string;
  skill_scores: SkillScore[];
  hsi: string;
  ssi: string;
  hso: string;
  ssio: string;
  altitude_percentage: string;
  performance_rating: PerformanceRating;
}

export type SkillNoteCategory = "SOFT_STRENGTH" | "SOFT_WEAKNESS" | "HARD_STRENGTH" | "HARD_WEAKNESS";

export interface SkillNote {
  id: number;
  evaluation: number;
  category: SkillNoteCategory;
  order: number;
  text: string;
  score: number | null;
}

export type ManagerialAssessmentCategory =
  | "COMMUNICATION"
  | "ECOUTE"
  | "MOTIVATION"
  | "DELEGATION"
  | "TEMPS_PRIORITES";

export interface ManagerialSelfAssessmentScoreEntry {
  order: number;
  score: number | null;
  objective_score: number | null;
  comment?: string;
}

export interface ManagerialSelfAssessment {
  id: number;
  user: number;
  campaign: number;
  campaign_name: string;
  campaign_is_closed: boolean;
  category: ManagerialAssessmentCategory;
  scores: ManagerialSelfAssessmentScoreEntry[];
  ic_score: string;
  oc_score: string;
  created_at: string;
  updated_at: string;
}

export interface ManagerialSynthesis {
  id: number;
  user: number;
  campaign: number;
  key_skills: string[];
  improvement_areas: string[];
  created_at: string;
  updated_at: string;
}

export type MonkeyManagementLevel = "EMPOWERING_LEADER" | "GOOD_DELEGATOR" | "MONKEY_RISK" | "MONKEY_MAGNET";

export interface MonkeyManagementScoreEntry {
  order: number;
  score: number | null;
}

export interface MonkeyManagementAssessment {
  id: number;
  user: number;
  campaign: number;
  campaign_name: string;
  campaign_is_closed: boolean;
  scores: MonkeyManagementScoreEntry[];
  total_score: number;
  level: MonkeyManagementLevel | null;
  monkeys: string[];
  why_accepted: string;
  return_to_whom: string;
  behavior_to_change: string;
  next_responsibility: string;
  created_at: string;
  updated_at: string;
}

export interface EvaluationCampaign {
  id: number;
  company: number;
  name: string;
  start_date: string;
  end_date: string;
  effective_end_date: string;
  is_closed: boolean;
  created_by: number | null;
  created_by_name: string | null;
  evaluations_count: number;
  created_at: string;
  /** Participants de la séance du 360° Feedforward : périmètre des rapports (vide = toute l'entreprise). */
  feedforward_participants?: number[];
  /** Contributions Round 1 données et reçues par personne (sur demande, direction seulement). */
  feedforward_activity?: Record<string, { given: number; received: number }> | null;
}

export interface SkillItem {
  id: number;
  matrix: number;
  name: string;
  description: string;
  weight: string;
  order: number;
  /** Ce qu'on observe à chaque niveau, du 1 au 5 ; vide = échelle générique. */
  level_descriptors?: string[];
}

export interface SkillMatrix {
  id: number;
  company: number;
  department: number | null;
  name: string;
  type: "HARD" | "SOFT";
  items: SkillItem[];
}

export interface CohesionCriterionScore {
  id?: number;
  criterion: string;
  /** Numéro du critère (1 à 10) : la clé de rapprochement, le libellé pouvant
   *  être réécrit par entreprise. */
  criterion_index?: number | null;
  score: number;
  objective_score: number | null;
  achieved_score: number | null;
}

export interface TeamCohesionAnalysis {
  id: number;
  team: number;
  team_name: string;
  date: string;
  ice_score: string;
  oce_score: string;
  achieved_score: string | null;
  tco: number | null;
  notes: string;
  criterion_scores: CohesionCriterionScore[];
  created_at: string;
}

export interface ActionPlan {
  id: number;
  manager: number;
  manager_name: string;
  team: number;
  team_name: string;
  target_user: number | null;
  target_user_name: string | null;
  category: "HARD_SKILLS" | "SOFT_SKILLS" | "PERFORMANCE";
  priority: string;
  objective: string;
  baseline: string;
  target: string;
  cost: string;
  status: "TODO" | "IN_PROGRESS" | "DONE";
  start_date: string | null;
  due_date: string | null;
  responsible: string;
  eval_note: string;
  /** Numéro de la priorité de développement (1-3) dans la grille du plan de
   * développement d'un manager ; `order` numérote ses actions. */
  priority_order: number | null;
  order: number | null;
}

export interface PasswordResetRequest {
  id: number;
  user: number;
  user_name: string;
  user_email: string;
  user_role: Role;
  user_role_display: string;
  company_name: string | null;
  requested_at: string;
  resolved: boolean;
  resolved_at: string | null;
  resolved_by: number | null;
  resolved_by_name: string | null;
}

export interface TeamRelationship {
  id: number;
  team: number;
  from_user: number;
  from_user_name: string;
  to_user: number;
  to_user_name: string;
  quality: "EXCELLENT" | "CORRECT" | "DIFFICULT" | "TOXIC";
}

export interface PerformanceProfile {
  id: number;
  user: number;
  gender: string;
  contract_type: string;
  qualifications: string[];
  previous_positions: string[];
  previous_position_dates: string[];
  professional_achievements: string[];
  personal_achievements: string[];
  vision_aspirations: string;
  personal_projects: string;
  professional_role_models: string[];
  role_models_in_life: string[];
  dislikes: string[];
  motivates: string[];
  personality_traits: string[];
  hobbies: string[];
  bono_hat: string;
  performance_pct: string;
  performer_category: "" | "OUTSTANDING" | "GOOD" | "AVERAGE" | "LOW" | "VERY_LOW";
  brings_to_team: string[];
  brings_to_manager: string[];
  expects_from_team: string[];
  expects_from_manager: string[];
  dev_priorities: string[];
  dev_professional_perspectives: string[];
  dev_actions_support: string[];
  dev_risks_obstacles: string[];
  updated_at: string;
}

export interface AuditLog {
  id: number;
  created_at: string;
  actor: number | null;
  actor_name: string;
  actor_role: Role | "";
  company_name: string;
  action: string;
  description: string;
  /** Origine de la requête, figée à l'écriture ; vide pour un événement sans requête HTTP. */
  ip_address: string | null;
  country_code: string;
  country_name: string;
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

/** Carte d'identité d'une équipe à une date donnée — support des planches
 * Forces & faiblesses, Relationship Dynamic et Team Performance ID. */
export interface TeamBoard {
  id: number;
  team: number;
  team_name: string;
  date: string;
  people_strengths: string[];
  people_weaknesses: string[];
  business_strengths: string[];
  business_weaknesses: string[];
  catalysts: string[];
  nourishers: string[];
  inhibitors: string[];
  toxins: string[];
  vision_missions: string;
  values: string[];
  counter_values: string[];
  achievements: string[];
  failures_lessons: string[];
  objectives: string[];
  priorities_cohesion: string[];
  priorities_business: string[];
  /** Une ligne par année : objectif visé et résultat obtenu. */
  targets_vs_actuals: { year: string; target: number | null; actual: number | null }[];
  /** Mêmes séries, projetées sur les années à venir. */
  objectives_plan: { year: string; target: number | null; actual: number | null }[];
}

/** Ligne de la fiche de fixation d'objectifs / d'évaluation annuelle.
 * Les valeurs numériques transitent en chaîne : la saisie est libre, la
 * conversion se fait côté serveur. */
export interface PerformanceObjective {
  id: number;
  evaluation: number | null;
  team: number | null;
  campaign: number | null;
  category: "BUSINESS" | "MANAGERIAL";
  order: number;
  label: string;
  indicator: string;
  reference_value: string | null;
  target_value: string | null;
  actual_value: string | null;
  weight: string | null;
  /** Taux d'atteinte calculé par le serveur. */
  achievement_percent: number | null;
}

/** Avis individuel d'un collaborateur sur sa direction. */
export interface CohesionResponse {
  id: number;
  team: number;
  respondent: number;
  respondent_name: string;
  date: string;
  scores: { criterion: string; score: number; index?: number }[];
  updated_at: string;
}

/** Résultat agrégé d'une direction : le niveau, la dispersion, la
 *  participation — et l'écart avec la note de son encadrant. */
export interface CohesionDirectionResult {
  team: number;
  team_name: string;
  respondents: number;
  headcount: number | null;
  participation: number | null;
  min_respondents: number;
  published: boolean;
  score: number | null;
  low_share: number | null;
  manager_score: number | null;
  gap: number | null;
  /** Cible que l'encadrement s'est fixée sur sa fiche — l'OCE. */
  oce?: number | null;
  /** Nombre de fiches ayant servi à calculer l'OCE d'une organisation. */
  oce_source_count?: number;
  criteria: {
    criterion: string;
    /** Numéro du critère (1 à 10), ou `null` pour une note ancienne non reconnue. */
    index?: number | null;
    score: number | null;
    answers: number;
    /** Note la plus souvent choisie, et la part des répondants qui l'ont
     *  choisie : le sentiment dominant, là où la moyenne ne donne qu'un point
     *  d'équilibre que personne n'a forcément exprimé. */
    mode: number | null;
    mode_share: number | null;
    distribution: Record<string, number>;
    low_share: number | null;
  }[];
}

export interface CohesionAggregate {
  directions: CohesionDirectionResult[];
  company_score: number | null;
  /** Avis portant sur l'entreprise elle-même. Ce n'est pas la moyenne des
   *  directions : on peut juger sa direction soudée et l'organisation
   *  cloisonnée, et les deux lectures se présentent en regard. Le serveur lui
   *  donne la forme d'une direction pour que l'écran les affiche pareil. */
  organisation?: CohesionDirectionResult;
}

export interface GuessSheet {
  id: number;
  guessed_name: string;
  data: { form?: Record<string, any>; extras?: Record<string, string> };
  created_at: string;
  updated_at: string;
}

export type PsiScope = "TEAM" | "ORGANISATION";

export interface PsiResponse {
  id: number;
  campaign: number;
  scope: PsiScope;
  team: number | null;
  scores: number[];
  updated_at: string;
}

export interface PsiSummary {
  respondents: number;
  headcount: number;
  published: boolean;
  min_respondents: number;
  dimensions?: { key: string; score: number }[];
  global?: number;
}

export interface PsiResults {
  /** `level` : profondeur dans l'organigramme (0 = direction) ; `consolidated` :
   * PSI de tout le périmètre, présent pour un département qui porte des services. */
  teams: (PsiSummary & { team: number; team_name: string; parent?: number | null; level?: number; consolidated?: PsiSummary & { departments: number } })[];
  company?: PsiSummary;
  /** Avis donnés sur l'organisation elle-même (portée ORGANISATION). */
  organisation?: PsiSummary;
}

export type PsiVerdict = "SAFE" | "WATCH" | "UNSAFE";

/** Réponse individuelle au PSI, lue par le super administrateur seul. */
export interface PsiReview {
  id: number;
  company: number;
  campaign: number;
  campaign_name: string;
  team: number;
  team_name: string;
  respondent: number;
  respondent_name: string;
  respondent_login: string;
  respondent_role: Role;
  respondent_position: string;
  respondent_avatar: string | null;
  scores: number[];
  dimensions: { key: string; score: number }[];
  global_score: number;
  verdict: PsiVerdict | "";
  verdict_comment: string;
  verdict_by_name: string;
  verdict_at: string | null;
  updated_at: string;
}

export type FeedbackKind = "FEEDBACK" | "FORWARD";
export type FeedbackRelation = "SELF" | "MANAGER" | "REPORT" | "PEER";

export interface Feedback360 {
  id: number;
  campaign: number;
  subject: number;
  subject_name: string;
  kind: FeedbackKind;
  relation: FeedbackRelation;
  text_a: string;
  text_b: string;
  text_c: string;
  /** Réponses au guide ID-PMC Feedforward (kind FORWARD), par rubrique. */
  answers: Record<string, any>;
  updated_at: string;
}

export interface FeedforwardContribution {
  author: number;
  author_name: string;
  author_position: string;
  author_avatar: string | null;
  relation: FeedbackRelation;
  answers: Record<string, string>;
  updated_at: string;
}

export interface FeedforwardReceived {
  subject: number;
  subject_name: string;
  round1: FeedforwardContribution[];
  round2: Record<string, string> | null;
}

export interface FeedbackGroup {
  relation: FeedbackRelation;
  count: number;
  published: boolean;
  /** Moyennes (sans les « non observé ») ; null si toute la catégorie a répondu « non observé ». */
  items?: Record<string, number | null>;
  groups?: Record<string, number | null>;
  overall?: number | null;
  distribution?: number[];
  strengths?: Record<string, number>;
  improvements?: Record<string, number>;
  comments?: Record<string, string>[];
  /** Maison SUNU : notes en % de la grille NP 707 (`attitude`, `values_mean`, principes CAP, valeurs). */
  sunu?: { attitude: number | null; pct: Record<string, number | null> };
  snapshot?: Record<string, number | null>;
  directions?: Record<string, { more: number; keep: number; less: number }>;
  spread?: Record<string, number | null>;
  context?: Record<string, Record<string, number>>;
}

/** Référentiel du 360° Feedback (backend/apps/evaluations/feedback360_framework.py). */
export interface FeedbackFramework {
  key: "v2" | "sunu";
  label: string;
  intro: string;
  count: number;
  snapshot: { key: string; label: string; question: string }[];
  snapshot_scale: { value: number; label: string }[];
  directions: { value: "more" | "keep" | "less"; label: string }[];
  context: { key: string; question: string; options: { value: string; label: string }[] }[];
  scale: { value: number; label: string; hint: string }[];
  picks: number;
  overall: { key: string; label: string; question: string };
  groups: { key: string; label: string; description: string; module?: string | null; rubric?: string | null; items: { key: string; label: string; question: string }[] }[];
  questions: { key: string; label: string; hint: string }[];
  /** Maison SUNU : les cinq valeurs, lues dans les comportements généraux (vide ailleurs). */
  values: { key: string; label: string }[];
}

/** Où le logo de l'entreprise apparaît (voir `backend/apps/core/branding.py`). */
export interface CompanyBranding {
  header: boolean;
  sidebar: boolean;
  print: boolean;
  report_cover: boolean;
  report_pages: boolean;
  email: boolean;
  header_size: "small" | "medium" | "large";
}

/** Auto-évaluation du collaborateur sur une campagne ; la note finale reste l'évaluation du manager. */
export interface EmployeeSelfAssessment {
  id: number;
  user: number;
  user_name: string;
  campaign: number;
  campaign_name: string;
  campaign_is_closed: boolean;
  /** {id de compétence: note 1 à 5} */
  skill_scores: Record<string, number>;
  /** {id d'objectif: réalisé estimé} */
  objective_scores: Record<string, number>;
  business_score: string | null;
  people_score: string | null;
  comment: string;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

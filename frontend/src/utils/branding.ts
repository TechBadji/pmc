import type { CompanyBranding } from "@/api/types";

/** Hauteur du logo dans la barre du haut, selon le réglage de l'entreprise. */
export const HEADER_LOGO_HEIGHT: Record<CompanyBranding["header_size"], number> = { small: 28, medium: 40, large: 52 };

export const DEFAULT_BRANDING: CompanyBranding = {
  header: true,
  sidebar: false,
  print: true,
  report_cover: true,
  report_pages: true,
  email: true,
  header_size: "medium",
};

export const BRANDING_PLACES = ["header", "sidebar", "print", "report_cover", "report_pages", "email"] as const;

import { useTranslation } from "react-i18next";
import CompanyPickerLayout from "@/components/CompanyPickerLayout";
import CompanyDisplayScopePage from "@/pages/CompanyDisplayScopePage";

/** Rubrique super admin « Gestion des rubriques » : la liste des entreprises,
 *  et les rubriques autorisées dans celle qui est sélectionnée. */
export default function DisplayScopeAdminPage() {
  const { t } = useTranslation();
  return (
    <CompanyPickerLayout
      basePath="/display-scope"
      title={t("displayScopeAdmin.sectionTitle")}
      subtitle={t("displayScopeAdmin.sectionSubtitle")}
      pickHint={t("displayScopeAdmin.pickCompany")}
      badge={(c) => (c.display_scope && Object.keys(c.display_scope).length ? t("displayScopeAdmin.custom") : null)}
    >
      {(companyId, onSaved) => <CompanyDisplayScopePage key={companyId} companyId={companyId} embedded onSaved={onSaved} />}
    </CompanyPickerLayout>
  );
}

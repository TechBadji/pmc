import { useTranslation } from "react-i18next";
import CompanyPickerLayout from "@/components/CompanyPickerLayout";
import { CohesionCriteriaEditor } from "@/pages/CompanyCohesionCriteriaPage";

/** Rubrique super admin « Critères de cohésion » : la liste des entreprises,
 *  et les critères modifiables de celle qui est sélectionnée. */
export default function CohesionCriteriaAdminPage() {
  const { t } = useTranslation();
  return (
    <CompanyPickerLayout
      basePath="/cohesion-criteria"
      title={t("cohesionCriteriaAdmin.sectionTitle")}
      subtitle={t("cohesionCriteriaAdmin.sectionSubtitle")}
      pickHint={t("cohesionCriteriaAdmin.pickCompany")}
      badge={(c) => (c.cohesion_criteria?.some((x) => x.trim()) ? t("cohesionCriteriaAdmin.custom") : null)}
    >
      {(companyId, onSaved) => <CohesionCriteriaEditor key={companyId} companyId={companyId} embedded onSaved={onSaved} />}
    </CompanyPickerLayout>
  );
}

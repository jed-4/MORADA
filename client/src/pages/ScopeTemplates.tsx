import { useMemo } from "react";
import { type ScopeTemplate } from "@shared/schema";
import { Layers } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { auDate } from "@shared/auDate";
import { scopeTemplateCounts } from "@shared/scopeTemplateLoad";
import { countsLabel } from "@/components/scope/scopeView";
import {
  TemplateListPage,
  type TemplateListConfig,
} from "@/components/templates/TemplateListPage";

const STORAGE_KEY = "scope-templates";
interface ScopeTemplateForm {
  name: string;
  description: string;
  category: string;
}

const countsOf = (t: ScopeTemplate) => scopeTemplateCounts(t.templateData);
const updatedOn = (t: ScopeTemplate) => auDate(t.updatedAt ?? t.createdAt);

export default function ScopeTemplates() {
  const { user } = useAuth();

  const config = useMemo<TemplateListConfig<ScopeTemplate, ScopeTemplateForm>>(
    () => ({
      pageTitle: "Scope Templates",
      emptyIcon: Layers,
      emptyDescription: "Start by adding your first scope template",
      emptyActionLabel: "Create Template",
      api: { base: "/api/scope-templates" },
      list: {
        line: (t) => t.description,
        meta: (t) => [countsLabel(countsOf(t).stages, countsOf(t).items), t.category, updatedOn(t) && `Updated ${updatedOn(t)}`].filter(Boolean).join(" · "),
      },
      detailRoute: (id) => `/scope-templates/${id}`,
      table: {
        storageKey: STORAGE_KEY,
        columns: [],
        editAction: { navigate: (t) => `/scope-templates/${t.id}` },
      },
      searchFields: (t) => [t.name, t.category],
      form: {
        initialValues: { name: "", description: "", category: "" },
        fromEntity: (t) => ({
          name: t.name,
          description: t.description || "",
          category: t.category || "",
        }),
        validate: (f) =>
          f.name.trim()
            ? null
            : { title: "Missing name", description: "Please enter a template name." },
        toPayload: (f, mode) => ({
          name: f.name,
          description: f.description,
          category: f.category,
          ...(mode === "create" ? { templateData: [] } : {}),
        }),
        fields: [
          {
            type: "text",
            key: "name",
            label: "Template Name *",
            placeholder: "e.g., Residential Build",
            testId: "input-template-name",
          },
          {
            type: "text",
            key: "category",
            label: "Category",
            placeholder: "e.g., Residential, Commercial",
            testId: "input-template-category",
          },
          {
            type: "textarea",
            key: "description",
            label: "Description",
            placeholder: "Describe what this template is for...",
            rows: 3,
            testId: "input-template-description",
          },
        ],
        titles: {
          create: "Create Scope Template",
          edit: "Edit Scope Template",
          createDescription: "Create a new scope template that can be reused across projects.",
          editDescription: "Update the template name, category, or description.",
        },
      },
      duplicatePayload: (template) => ({
        name: `${template.name} (Copy)`,
        description: template.description,
        category: template.category,
        templateData: template.templateData,
        createdBy: user?.id,
        createdByName:
          user?.firstName && user?.lastName
            ? `${user.firstName} ${user.lastName}`
            : user?.email,
      }),
      toasts: {
        created: "Your scope template has been created successfully.",
        updated: "Your scope template has been updated successfully.",
        deleted: "Your scope template has been deleted successfully.",
      },
      errorToasts: {
        create: "Failed to create template. Please try again.",
        update: "Failed to update template. Please try again.",
        delete: "Failed to delete template. Please try again.",
      },
    }),
    [user],
  );

  return <TemplateListPage config={config} />;
}

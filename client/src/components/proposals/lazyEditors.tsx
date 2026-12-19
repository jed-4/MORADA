import { lazy, Suspense, type ComponentProps, type ComponentType } from 'react';

/*
 * The parts of the builder only someone editing needs.
 *
 * Nobody reading a sent proposal opens a section editor, and these pull in the
 * PDF generator's fonts and text styles, so they arrive when first shown. A
 * draft fetches them quietly once it is on screen (preloadProposalEditors), so
 * opening a section does not wait either.
 *
 * RichTextEditor is deliberately not here. The app's main bundle has it
 * already, so there is nothing to save.
 */

function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  // lazy() cannot see through a generic P; the props are P either way.
  const Inner = lazy(async () => ({ default: await load() })) as unknown as ComponentType<P>;
  return function OnDemand(props: P) {
    return (
      <Suspense fallback={<div className="h-20 animate-pulse rounded-md bg-muted/50" data-testid="editor-loading" />}>
        <Inner {...props} />
      </Suspense>
    );
  };
}

const sectionEditor = () => import('./SectionEditor');

export const AllowanceColumnsEditor = onDemand(async () => (await sectionEditor()).AllowanceColumnsEditor);
export const EstimateEditor = onDemand(async () => (await sectionEditor()).EstimateEditor);
export const TermsTemplatePicker = onDemand(async () => (await sectionEditor()).TermsTemplatePicker);
export const TextStyleEditor = onDemand(async () => (await sectionEditor()).TextStyleEditor);
export const ImportedPdfEditor = onDemand(async () => (await import('./ImportedPdfEditor')).ImportedPdfEditor);
export const CoverTemplatePicker = onDemand(async () => (await import('./CoverTemplatePicker')).CoverTemplatePicker);

/** Render only while it is open: the dialog is fetched the first time. */
export const AddSectionDialog = (() => {
  const Inner = lazy(async () => ({ default: (await import('./AddSectionDialog')).AddSectionDialog }));
  return function AddSectionDialogOnDemand(props: ComponentProps<typeof Inner>) {
    return props.open ? <Suspense fallback={null}><Inner {...props} /></Suspense> : null;
  };
})();

export function preloadProposalEditors(): void {
  for (const load of [sectionEditor, () => import('./AddSectionDialog')]) {
    load().catch(() => {});
  }
}

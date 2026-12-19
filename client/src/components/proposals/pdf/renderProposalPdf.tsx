import type { ComponentProps } from 'react';
import { pdf } from '@react-pdf/renderer';
import { ProposalDocument } from './ProposalDocument';
import { importedSectionsInOrder, mergeImportedPages } from './mergeImportedPages';
import { buildProposalPlaceholderContext } from './proposalContext';
import { substitutePlaceholders } from './placeholders';

/**
 * The one place a proposal PDF is made.
 *
 * Always import()ed, never imported: it brings in the PDF generator (390KB),
 * which a sent proposal, shown from its stored file, has no use for.
 */

type DocumentProps = ComponentProps<typeof ProposalDocument>;

export interface RenderedProposalPdf {
  blob: Blob;
  /** Imported files that could not be loaded; the rest of the document is fine. */
  failures: string[];
  /** The imported pages could not be added at all. */
  mergeFailed: boolean;
}

export async function renderProposalPdf(props: DocumentProps): Promise<RenderedProposalPdf> {
  const blob = await pdf(<ProposalDocument {...props} />).toBlob();

  /* Imported pages are spliced in here, at the single point the proposal
     PDF comes into existence — the preview, the download and the copy
     that is emailed to the client all read this same blob, so none of
     them can end up with a different document. */
  const imports = importedSectionsInOrder(props.sections);
  if (imports.length === 0) return { blob, failures: [], mergeFailed: false };
  try {
    /* The text boxes a builder drags onto an imported cover resolve
       here, against the same context the document itself used — so a
       stamped price and the summary two pages later are the same
       number by construction, not by coincidence. */
    const stampCtx = buildProposalPlaceholderContext({
      proposal: props.proposal,
      sections: props.sections,
      project: props.project,
      client: props.client,
      companyName: props.companyName,
      companyPhone: props.companyPhone,
      estimatesData: props.estimatesData as never,
    });
    const { bytes, failures } = await mergeImportedPages(
      await blob.arrayBuffer(),
      imports,
      { substitute: (text) => substitutePlaceholders(text, stampCtx) },
    );
    return { blob: new Blob([bytes], { type: 'application/pdf' }), failures, mergeFailed: false };
  } catch (err) {
    // A merge failure must not cost the builder their preview.
    console.error('Failed to merge imported PDF pages:', err);
    return { blob, failures: [], mergeFailed: true };
  }
}

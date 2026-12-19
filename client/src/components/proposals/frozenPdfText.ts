/**
 * The words of a stored proposal PDF, in printing order.
 *
 * pdf.js is loaded on demand: only the estimate's Client tab needs this, and
 * only when it mirrors a proposal whose file is stored.
 */
import { useQuery } from '@tanstack/react-query';
import { ensurePdfWorker } from '@/lib/pdfWorker';
import { loadFrozenPdf } from './frozenPdf';

async function readPdfText(href: string): Promise<string[]> {
  const [data] = await Promise.all([loadFrozenPdf(href).then((b) => b.arrayBuffer()), ensurePdfWorker()]);
  const { pdfjs } = await import('react-pdf');
  const task = pdfjs.getDocument({ data });
  try {
    const pdf = await task.promise;
    const pages = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, i) => {
        const content = await (await pdf.getPage(i + 1)).getTextContent();
        return content.items.map((item) => ('str' in item ? item.str : ''));
      }),
    );
    return pages.flat();
  } finally {
    void task.destroy();
  }
}

/** Null until read, and for good if it cannot be. The file never changes, so it is read once. */
export function useFrozenPdfText(href: string | null): { runs: string[] | null; loading: boolean } {
  const { data, isLoading } = useQuery<string[]>({
    queryKey: ['frozen-pdf-text', href],
    queryFn: () => readPdfText(href!),
    enabled: !!href,
    staleTime: Infinity,
    retry: false,
  });
  return { runs: data ?? null, loading: !!href && isLoading };
}

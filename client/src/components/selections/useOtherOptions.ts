import { useState } from "react";

/**
 * "Show other options": once something has been picked, the options that
 * weren't can be put away. Shown until the selection is approved, hidden after.
 * Display only: it never changes what a client may see.
 */
export function useOtherOptions<T>(options: T[], isPicked: (option: T) => boolean, approved: boolean) {
  // A choice made before approval doesn't outlive it, so approving hides them.
  const [choice, setChoice] = useState<{ approved: boolean; show: boolean } | null>(null);
  const picked = options.filter(isPicked);
  const otherCount = picked.length > 0 ? options.length - picked.length : 0;
  const show = choice?.approved === approved ? choice.show : !approved;
  return {
    visible: otherCount > 0 && !show ? picked : options,
    otherCount,
    show,
    toggle: () => setChoice({ approved, show: !show }),
    label: `${show ? "Hide" : "Show"} ${otherCount} other option${otherCount === 1 ? "" : "s"}`,
  };
}

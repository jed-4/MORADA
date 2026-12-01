import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import { metrics } from '../../theme';

/**
 * A row whose right end stays clear of the iPhone Duo's corner icons.
 *
 * The Duo has no status bar across the top: the camera, clock and Wi-Fi are
 * stacked down the top-right corner, and iOS reports that strip as a RIGHT
 * safe-area inset (84pt, folded and unfolded; top is 0). A header that only
 * honours insets.top puts Done and ••• underneath them, where they can't be
 * tapped (Jed, Dec 1).
 *
 * Use it in place of the View around any row near the top of a screen, sheet
 * or pane that has something to tap on its right. It is a plain View on every
 * other device.
 *
 * Position-aware: the row measures ITSELF, so a left pane, a centred sheet, or
 * a row below the icons keeps its full width. The measuring provider is an
 * empty sibling, never a wrapper. A wrapper would hand its own insets (top: 0)
 * to everything inside, e.g. a Modal opened from a header button.
 */
export function CornerSafe({ style, children, ...rest }: ViewProps & { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const { right } = useSafeAreaInsets();
  const flat = StyleSheet.flatten(style) ?? {};
  const own = Number(flat.paddingRight ?? flat.paddingEnd ?? flat.paddingHorizontal ?? flat.padding) || 0;
  // Until measured, assume the row is under the icons: most are.
  const [overlap, setOverlap] = useState<number | null>(null);
  const clear = right > 0 ? overlap ?? Math.max(0, right - metrics.cornerIcons.edge) : 0;
  return (
    <View {...rest} style={[style, clear > own ? { paddingRight: clear, paddingEnd: clear } : null]}>
      {children}
      {right > 0 ? (
        <SafeAreaProvider key="corner-measure" pointerEvents="none" style={styles.measure}>
          <Measure onChange={setOverlap} />
        </SafeAreaProvider>
      ) : null}
    </View>
  );
}

/** Reads this row's own overlap with the right inset, if it is beside the icons. */
function Measure({ onChange }: { onChange: (overlap: number) => void }) {
  const { right } = useSafeAreaInsets();
  const { y } = useSafeAreaFrame();
  const overlap = y < metrics.cornerIcons.bottom ? right : 0;
  useEffect(() => onChange(overlap), [overlap, onChange]);
  return null;
}

const styles = StyleSheet.create({
  // `flex: 0` undoes the provider's own flex: 1.
  measure: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, flex: 0 },
});

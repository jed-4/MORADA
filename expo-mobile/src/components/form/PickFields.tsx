import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { apiFetch } from '../../services/api';
import { metrics, radii, size, space, type, useColors } from '../../theme';
import { FieldLabel, ModalSheet, TextButton, TextField } from '../kit';
import { haptic } from '../../lib/haptics';

// Supplier + cost code pickers shared by the crew's money forms (Site PO,
// Receipt): the same look, lists and rules in both.

export interface PickCostCode {
  id: string;
  code?: string | null;
  title?: string | null;
  isActive?: boolean;
  isArchived?: boolean;
}

export interface PickSupplier {
  id: string;
  name: string;
  contactType?: string | null;
}

export const costCodeLabel = (cc: PickCostCode) => [cc.code, cc.title].filter(Boolean).join(' — ') || 'Cost code';

/** Suppliers + trades (A–Z) and the live cost codes, loaded once per project. */
export function usePickLists(projectId: string) {
  const [suppliers, setSuppliers] = useState<PickSupplier[]>([]);
  const [costCodes, setCostCodes] = useState<PickCostCode[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const reload = useCallback(() => {
    setLoadFailed(false);
    apiFetch<PickSupplier[]>('/api/contacts')
      .then(data => setSuppliers(
        (data || [])
          .filter(s => s.contactType === 'supplier' || s.contactType === 'trade')
          .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
      ))
      .catch(() => setLoadFailed(true));
    apiFetch<PickCostCode[]>(`/api/projects/${projectId}/cost-codes`)
      .then(data => setCostCodes((data || []).filter(cc => cc.isActive !== false && !cc.isArchived)))
      .catch(() => setLoadFailed(true));
  }, [projectId]);
  useEffect(reload, [reload]);
  return { suppliers, costCodes, loadFailed, reload };
}

/** One searchable pick list in a sheet. */
export function PickSheet<T extends { id: string }>({
  visible, onClose, title, items, label, selectedId, onPick, emptyText, header,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  items: T[];
  label: (item: T) => string;
  selectedId: string;
  onPick: (item: T) => void;
  emptyText: string;
  header?: ReactNode;
}) {
  const c = useColors();
  const [search, setSearch] = useState('');
  useEffect(() => { if (visible) setSearch(''); }, [visible]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? items.filter(i => label(i).toLowerCase().includes(q)) : items;
  }, [items, search, label]);
  return (
    <ModalSheet visible={visible} onRequestClose={onClose} title={title} doneLabel="Close" onDone={onClose} fill>
      <View style={styles.searchWrap}>
        <TextField value={search} onChangeText={setSearch} placeholder="Search" autoCorrect={false} returnKeyType="search" />
      </View>
      <FlatList
        data={filtered}
        keyExtractor={i => i.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header ? <View style={styles.sheetHeader}>{header}</View> : undefined}
        renderItem={({ item }) => {
          const active = item.id === selectedId;
          return (
            <Pressable
              onPress={() => { haptic.select(); onPick(item); }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [
                styles.pickRow,
                { borderBottomColor: c.border, backgroundColor: active ? c.tint : c.surface, opacity: pressed ? metrics.pressedOpacity : 1 },
              ]}
            >
              <Text numberOfLines={2} style={[type.rowTitle, { flex: 1, color: c.text }]}>{label(item)}</Text>
              {active ? <Check size={size.icon.row} color={c.accent} strokeWidth={metrics.iconStrokeActive} /> : null}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <Text style={[type.body, styles.empty, { color: c.muted }]}>{items.length ? 'Nothing matches.' : emptyText}</Text>
        }
      />
    </ModalSheet>
  );
}

/** The tappable box a picker opens from. */
export function PickerField({ value, placeholder, onPress, a11y }: { value?: string; placeholder: string; onPress: () => void; a11y: string }) {
  const c = useColors();
  return (
    <Pressable
      onPress={() => { haptic.light(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({ pressed }) => [
        styles.picker,
        { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? metrics.pressedOpacity : 1 },
      ]}
    >
      <Text numberOfLines={1} style={[type.rowTitle, { flex: 1, color: value ? c.text : c.faint }]}>{value || placeholder}</Text>
      <ChevronDown size={size.icon.row} color={c.muted} strokeWidth={metrics.iconStroke} />
    </Pressable>
  );
}

/**
 * Supplier: picked from the list, or typed when the shop isn't in it yet
 * (typedName !== null). The office can add the contact later.
 */
export function SupplierField({
  suppliers, supplierId, typedName, onPick, onType, required,
}: {
  suppliers: PickSupplier[];
  supplierId: string;
  typedName: string | null;
  onPick: (id: string) => void;
  onType: (name: string | null) => void;
  required?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const supplier = suppliers.find(s => s.id === supplierId);
  return (
    <View style={styles.field}>
      <FieldLabel>{required ? 'Supplier *' : 'Supplier (optional)'}</FieldLabel>
      {typedName === null ? (
        <PickerField
          value={supplier?.name}
          placeholder="Choose a supplier…"
          onPress={() => setOpen(true)}
          a11y={supplier ? `Supplier: ${supplier.name}. Change` : 'Choose a supplier'}
        />
      ) : (
        <>
          <TextField
            value={typedName}
            onChangeText={onType}
            placeholder="Supplier name"
            autoCapitalize="words"
            autoFocus
            textContentType="organizationName"
          />
          <TextButton label="Pick from the list instead" onPress={() => { onType(null); setOpen(true); }} />
        </>
      )}
      <PickSheet
        visible={open}
        onClose={() => setOpen(false)}
        title="Supplier"
        items={suppliers}
        label={s => s.name || 'Unnamed'}
        selectedId={supplierId}
        onPick={s => { onPick(s.id); onType(null); setOpen(false); }}
        emptyText="No suppliers yet."
        header={
          <TextButton
            label="Not in the list? Type the name"
            onPress={() => { onPick(''); onType(''); setOpen(false); }}
          />
        }
      />
    </View>
  );
}

export function CostCodeField({
  costCodes, costCodeId, onPick,
}: {
  costCodes: PickCostCode[];
  costCodeId: string;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const costCode = costCodes.find(cc => cc.id === costCodeId);
  return (
    <View style={styles.field}>
      <FieldLabel>Cost code *</FieldLabel>
      <PickerField
        value={costCode ? costCodeLabel(costCode) : undefined}
        placeholder="Choose a cost code…"
        onPress={() => setOpen(true)}
        a11y={costCode ? `Cost code: ${costCodeLabel(costCode)}. Change` : 'Choose a cost code'}
      />
      <PickSheet
        visible={open}
        onClose={() => setOpen(false)}
        title="Cost code"
        items={costCodes}
        label={costCodeLabel}
        selectedId={costCodeId}
        onPick={cc => { onPick(cc.id); setOpen(false); }}
        emptyText="No cost codes yet."
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.inline },
  picker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metrics.inlineGap,
    borderWidth: size.border,
    borderRadius: radii.lg,
    minHeight: metrics.form.inputHeight,
    paddingHorizontal: metrics.form.inputPadX,
  },
  searchWrap: { paddingHorizontal: metrics.sheet.padX, paddingBottom: space.groupHeaderToCard },
  sheetHeader: { paddingHorizontal: metrics.sheet.padX, paddingBottom: space.groupHeaderToCard },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metrics.inlineGap,
    minHeight: metrics.form.inputHeight,
    paddingHorizontal: metrics.sheet.padX,
    borderBottomWidth: size.border,
  },
  empty: { textAlign: 'center', padding: space.screenX },
});

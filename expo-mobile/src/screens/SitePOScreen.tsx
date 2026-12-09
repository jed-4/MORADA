import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Check, ChevronDown, Copy } from 'lucide-react-native';
import { usePreventRemove } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { apiFetch, apiRequest, isPermanentError } from '../services/api';
import { metrics, radii, size, space, type, useColors } from '../theme';
import { Card, FieldHint, FieldLabel, ModalSheet, PrimaryButton, PropertyRow, SecondaryButton, TextField } from '../components/kit';
import { BottomActionBar } from '../components/form/BottomActionBar';
import { readableFrame } from '../components/ui/ReadableColumn';
import { confirmDiscard, useDirtyGuard } from '../lib/useDirtyGuard';
import { leaveToList } from '../navigation/back';
import { haptic } from '../lib/haptics';

// Site PO from the phone: for the crew at a trade counter that wants a PO
// number before handing over the goods. Same rules as the web "New Site PO"
// dialog (PurchaseOrders.tsx) and the server (POST /api/purchase-orders with
// poType 'site'): project, cost code, amount inc GST and description required,
// supplier optional. The server numbers it, sets it to draft and lets a team
// member with no PO permission raise it on a project they have access to.
//
// Online only, on purpose: the whole point is the number, and only the server
// can give one. No signal → say so; nothing is queued.

interface CostCode {
  id: string;
  name: string;
  code?: string | null;
}

interface CreatedPO {
  id: string;
  poNumber: string;
}

const costCodeLabel = (cc: CostCode) => (cc.code ? `${cc.code} — ${cc.name}` : cc.name);

export default function SitePOScreen({ route, navigation }: any) {
  const { projectId, projectName } = route.params as { projectId: string; projectName: string };
  const c = useColors();
  const headerHeight = useHeaderHeight();

  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [costCodeId, setCostCodeId] = useState('');
  const [costCodes, setCostCodes] = useState<CostCode[]>([]);
  const [costCodesFailed, setCostCodesFailed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedPO | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const descriptionRef = useRef<any>(null);
  // Once the server has made the PO, a second tap must never make another.
  const createdRef = useRef<CreatedPO | null>(null);

  const loadCostCodes = () => {
    setCostCodesFailed(false);
    apiFetch<CostCode[]>(`/api/projects/${projectId}/cost-codes`)
      .then(data => setCostCodes(data || []))
      .catch(() => setCostCodesFailed(true));
  };
  useEffect(loadCostCodes, [projectId]);

  const dirty = useDirtyGuard({ amount, description, supplierName, costCodeId });
  useEffect(() => {
    if (leaving) leaveToList(navigation, 'ProjectsList');
  }, [leaving, navigation]);
  usePreventRemove(dirty.isDirty && !created && !leaving, ({ data }) => {
    confirmDiscard(
      () => navigation.dispatch(data.action),
      "This PO hasn't been raised. Leave without it?",
      'Discard this PO?',
    );
  });

  const selected = costCodes.find(cc => cc.id === costCodeId);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return costCodes;
    return costCodes.filter(cc => costCodeLabel(cc).toLowerCase().includes(q));
  }, [costCodes, search]);

  const amountNum = parseFloat(amount.replace(',', '.'));
  const totalCents = Number.isFinite(amountNum) ? Math.round(amountNum * 100) : NaN;

  const handleSubmit = async () => {
    if (createdRef.current) return;
    if (!amount.trim() || !Number.isFinite(totalCents) || totalCents <= 0) {
      Alert.alert('Amount needed', 'Enter the amount inc. GST, more than zero.');
      return;
    }
    if (!description.trim()) {
      Alert.alert('Description needed', 'Say what you are buying and what it is for.');
      return;
    }
    if (!costCodeId) {
      Alert.alert('Cost code needed', 'Pick the cost code this goes against.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest('/api/purchase-orders', 'POST', {
        projectId,
        poType: 'site',
        costCodeId,
        total: totalCents,
        description: description.trim(),
        supplierName: supplierName.trim() || undefined,
        status: 'draft',
        requiresApproval: false,
      });
      const po = (await res.json()) as CreatedPO;
      createdRef.current = po;
      setCreated(po);
      haptic.success();
    } catch (err: any) {
      haptic.error();
      if (isPermanentError(err)) {
        Alert.alert("Couldn't raise the PO", err?.message || 'Morada said no. Please try again.');
      } else {
        Alert.alert(
          'No connection',
          'A PO number needs signal. Check your connection and try again.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Try Again', onPress: () => { handleSubmit(); } },
          ],
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const copyNumber = async () => {
    if (!created) return;
    await Clipboard.setStringAsync(created.poNumber);
    haptic.select();
    setCopied(true);
  };

  // ── Raised: the number, big, for the counter ────────────────────────────
  if (created) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={[styles.scroll, readableFrame]}>
        <Card>
          <View style={styles.doneHead}>
            <Text style={[type.meta, { color: c.muted }]}>PO number</Text>
            <Text selectable style={[type.display, { color: c.text }]} accessibilityLabel={`PO number ${created.poNumber}`}>
              {created.poNumber}
            </Text>
            <Text style={[type.caption, { color: c.muted }]}>Give this number to the supplier.</Text>
          </View>
        </Card>
        <Card variant="list">
          <PropertyRow label="Project" value={projectName} />
          <PropertyRow label="Amount" value={`$${(totalCents / 100).toFixed(2)} inc GST`} />
          <PropertyRow label="Cost code" value={selected ? costCodeLabel(selected) : ''} />
          {supplierName.trim() ? <PropertyRow label="Supplier" value={supplierName.trim()} /> : null}
          <PropertyRow label="For" value={description.trim()} />
        </Card>
        <View style={styles.doneButtons}>
          <SecondaryButton label={copied ? 'Copied' : 'Copy PO number'} icon={copied ? Check : Copy} onPress={copyNumber} />
          <PrimaryButton label="Done" onPress={() => setLeaving(true)} />
        </View>
      </ScrollView>
    );
  }

  // ── Form ────────────────────────────────────────────────────────────────
  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView contentContainerStyle={[styles.scroll, readableFrame]} keyboardShouldPersistTaps="handled">
        <View style={styles.field}>
          <FieldLabel>Amount (inc. GST) *</FieldLabel>
          <TextField
            value={amount}
            onChangeText={setAmount}
            placeholder="0.00"
            keyboardType="decimal-pad"
            returnKeyType="next"
            autoCorrect={false}
            onSubmitEditing={() => descriptionRef.current?.focus()}
            style={type.pageTitle}
            accessibilityLabel="Amount including GST, in dollars"
          />
          <FieldHint>Best guess is fine. The bill will set the real figure.</FieldHint>
        </View>

        <View style={styles.field}>
          <FieldLabel>What's it for? *</FieldLabel>
          <TextField
            ref={descriptionRef}
            value={description}
            onChangeText={setDescription}
            placeholder="e.g. Framing nails and joist hangers, level 1 deck"
            multilineBox
            autoCapitalize="sentences"
          />
        </View>

        <View style={styles.field}>
          <FieldLabel>Cost code *</FieldLabel>
          <Pressable
            onPress={() => { haptic.light(); setSearch(''); setPickerOpen(true); }}
            accessibilityRole="button"
            accessibilityLabel={selected ? `Cost code: ${costCodeLabel(selected)}. Change` : 'Choose a cost code'}
            style={({ pressed }) => [
              styles.picker,
              { backgroundColor: c.surface, borderColor: c.border, opacity: pressed ? metrics.pressedOpacity : 1 },
            ]}
          >
            <Text numberOfLines={1} style={[type.rowTitle, { flex: 1, color: selected ? c.text : c.faint }]}>
              {selected ? costCodeLabel(selected) : 'Choose a cost code…'}
            </Text>
            <ChevronDown size={size.icon.row} color={c.muted} strokeWidth={metrics.iconStroke} />
          </Pressable>
          {costCodesFailed ? (
            <Pressable onPress={loadCostCodes} accessibilityRole="button">
              <FieldHint tone="danger">Couldn't load cost codes. Tap to try again.</FieldHint>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.field}>
          <FieldLabel>Supplier (optional)</FieldLabel>
          <TextField
            value={supplierName}
            onChangeText={setSupplierName}
            placeholder="e.g. Bowens Kiama"
            autoCapitalize="words"
            returnKeyType="done"
            textContentType="organizationName"
          />
        </View>
      </ScrollView>

      <BottomActionBar label="Get PO number" busyLabel="Raising PO…" onPress={handleSubmit} busy={submitting} />

      <ModalSheet
        visible={pickerOpen}
        onRequestClose={() => setPickerOpen(false)}
        title="Cost code"
        doneLabel="Close"
        onDone={() => setPickerOpen(false)}
        fill
      >
        <View style={styles.searchWrap}>
          <TextField value={search} onChangeText={setSearch} placeholder="Search cost codes" autoCorrect={false} returnKeyType="search" />
        </View>
        <FlatList
          data={filtered}
          keyExtractor={cc => cc.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            const active = item.id === costCodeId;
            return (
              <Pressable
                onPress={() => { haptic.select(); setCostCodeId(item.id); setPickerOpen(false); }}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.pickRow,
                  { borderBottomColor: c.border, backgroundColor: active ? c.tint : c.surface, opacity: pressed ? metrics.pressedOpacity : 1 },
                ]}
              >
                <Text numberOfLines={2} style={[type.rowTitle, { flex: 1, color: c.text }]}>{costCodeLabel(item)}</Text>
                {active ? <Check size={size.icon.row} color={c.accent} strokeWidth={metrics.iconStrokeActive} /> : null}
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <Text style={[type.body, styles.empty, { color: c.muted }]}>
              {costCodes.length ? 'No cost codes match.' : 'No cost codes yet.'}
            </Text>
          }
        />
      </ModalSheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: space.screenX, gap: metrics.sheet.gap },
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
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: metrics.inlineGap,
    minHeight: metrics.form.inputHeight,
    paddingHorizontal: metrics.sheet.padX,
    borderBottomWidth: size.border,
  },
  empty: { textAlign: 'center', padding: space.screenX },
  doneHead: { alignItems: 'center', gap: space.inline },
  doneButtons: { flexDirection: 'row', gap: metrics.inlineGap },
});

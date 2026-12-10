import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Check, ChevronDown, Copy, ImageIcon, X } from 'lucide-react-native';
import { usePreventRemove } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { apiFetch, apiRequest, isPermanentError, uploadFileFromUri } from '../services/api';
import { metrics, radii, size, space, type, useColors } from '../theme';
import {
  Card, FieldHint, FieldLabel, ModalSheet, PrimaryButton, PropertyRow, SecondaryButton, TextButton, TextField,
} from '../components/kit';
import { BottomActionBar } from '../components/form/BottomActionBar';
import { readableFrame } from '../components/ui/ReadableColumn';
import { confirmDiscard, useDirtyGuard } from '../lib/useDirtyGuard';
import { leaveToList } from '../navigation/back';
import { haptic } from '../lib/haptics';

// Site PO from the phone, for the crew at a trade counter. Supplier, cost
// code, amount inc GST and what it's for; a photo of the docket or quote is
// optional. The server (POST /api/purchase-orders, poType 'site') numbers it,
// issues it as Sent with one line (description + cost code + amount) and lets
// a team member with no PO permission raise it on a project they're on.
//
// Online only, on purpose: the point is the number, and only the server can
// give one. No signal → say so; nothing is queued.

interface CostCode {
  id: string;
  code?: string | null;
  title?: string | null;
  isActive?: boolean;
  isArchived?: boolean;
}

interface Supplier {
  id: string;
  name: string;
  contactType?: string | null;
}

interface CreatedPO {
  id: string;
  poNumber: string;
}

const costCodeLabel = (cc: CostCode) => [cc.code, cc.title].filter(Boolean).join(' — ') || 'Cost code';

/** One searchable pick list in a sheet (suppliers, cost codes). */
function PickSheet<T extends { id: string }>({
  visible, onClose, title, items, label, selectedId, onPick, emptyText, footer,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  items: T[];
  label: (item: T) => string;
  selectedId: string;
  onPick: (item: T) => void;
  emptyText: string;
  footer?: React.ReactNode;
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
        ListHeaderComponent={footer ? <View style={styles.sheetFooter}>{footer}</View> : undefined}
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
function PickerField({ value, placeholder, onPress, a11y }: { value?: string; placeholder: string; onPress: () => void; a11y: string }) {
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

export default function SitePOScreen({ route, navigation }: any) {
  const { projectId, projectName } = route.params as { projectId: string; projectName: string };
  const c = useColors();
  const headerHeight = useHeaderHeight();

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierId, setSupplierId] = useState('');
  // Typed when the shop isn't in the list yet (the office can add it later).
  const [typedSupplier, setTypedSupplier] = useState<string | null>(null);
  const [costCodes, setCostCodes] = useState<CostCode[]>([]);
  const [costCodeId, setCostCodeId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sheet, setSheet] = useState<'supplier' | 'costCode' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedPO | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const descriptionRef = useRef<any>(null);
  // Once the server has made the PO, a second tap must never make another.
  const createdRef = useRef<CreatedPO | null>(null);

  const loadLists = () => {
    setLoadFailed(false);
    apiFetch<Supplier[]>('/api/contacts')
      .then(data => setSuppliers(
        (data || [])
          .filter(s => s.contactType === 'supplier' || s.contactType === 'trade')
          .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
      ))
      .catch(() => setLoadFailed(true));
    apiFetch<CostCode[]>(`/api/projects/${projectId}/cost-codes`)
      .then(data => setCostCodes((data || []).filter(cc => cc.isActive !== false && !cc.isArchived)))
      .catch(() => setLoadFailed(true));
  };
  useEffect(loadLists, [projectId]);

  const dirty = useDirtyGuard({ supplierId, typedSupplier, costCodeId, amount, description, photoUri });
  useEffect(() => {
    if (leaving) leaveToList(navigation, 'ProjectsList');
  }, [leaving, navigation]);
  usePreventRemove(dirty.isDirty && !created && !leaving, ({ data }) => {
    confirmDiscard(
      () => navigation.dispatch(data.action),
      "This PO hasn't been created. Leave without it?",
      'Discard this PO?',
    );
  });

  const supplier = suppliers.find(s => s.id === supplierId);
  const supplierLabel = supplier?.name ?? (typedSupplier?.trim() || '');
  const costCode = costCodes.find(cc => cc.id === costCodeId);

  const amountNum = parseFloat(amount.replace(',', '.'));
  const totalCents = Number.isFinite(amountNum) ? Math.round(amountNum * 100) : NaN;

  const takePhoto = async (from: 'camera' | 'library') => {
    try {
      const perm = from === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Permission needed', from === 'camera' ? 'Camera access is needed to take a photo.' : 'Photo library access is needed.');
        return;
      }
      const result = from === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (!result.canceled && result.assets[0]) setPhotoUri(result.assets[0].uri);
    } catch (e) {
      console.warn('Site PO photo failed:', e);
      Alert.alert('Camera unavailable', 'Could not open the camera.');
    }
  };

  // The photo goes on after the PO exists: losing it must never cost the number.
  const attachPhoto = async (poId: string, uri: string) => {
    try {
      const fileName = `site-po-${Date.now()}.jpg`;
      const { objectPath } = await uploadFileFromUri(uri, fileName, 'image/jpeg');
      await apiRequest(`/api/purchase-orders/${poId}/attachments`, 'POST', {
        fileName, fileUrl: objectPath, fileType: 'image/jpeg',
      });
    } catch (e) {
      console.warn('Site PO photo attach failed:', e);
      setPhotoFailed(true);
    }
  };

  const handleSubmit = async () => {
    if (createdRef.current) return;
    if (!supplierLabel) {
      Alert.alert('Supplier needed', 'Pick the supplier, or type its name if it isn\'t in the list.');
      return;
    }
    if (!costCodeId) {
      Alert.alert('Cost code needed', 'Pick the cost code this goes against.');
      return;
    }
    if (!amount.trim() || !Number.isFinite(totalCents) || totalCents <= 0) {
      Alert.alert('Amount needed', 'Enter the amount inc. GST, more than zero.');
      return;
    }
    if (!description.trim()) {
      Alert.alert('Description needed', 'Say what you are buying and what it is for.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest('/api/purchase-orders', 'POST', {
        projectId,
        poType: 'site',
        supplierId: supplier ? supplier.id : undefined,
        supplierName: supplierLabel,
        costCodeId,
        total: totalCents,
        description: description.trim(),
        requiresApproval: false,
      });
      const po = (await res.json()) as CreatedPO;
      createdRef.current = po;
      if (photoUri) await attachPhoto(po.id, photoUri);
      setCreated(po);
      haptic.success();
    } catch (err: any) {
      haptic.error();
      if (isPermanentError(err)) {
        Alert.alert("Couldn't create the PO", err?.message || 'Morada said no. Please try again.');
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

  // ── Created: the number, big, for the counter ───────────────────────────
  if (created) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={[styles.scroll, readableFrame]}>
        <Card>
          <View style={styles.doneHead}>
            <Text style={[type.meta, { color: c.muted }]}>PO number</Text>
            <Text selectable style={[type.display, { color: c.text }]} accessibilityLabel={`PO number ${created.poNumber}`}>
              {created.poNumber}
            </Text>
            <Text style={[type.rowTitleStrong, { color: c.text, textAlign: 'center' }]}>{projectName}</Text>
            {costCode ? <Text style={[type.body, { color: c.muted, textAlign: 'center' }]}>{costCodeLabel(costCode)}</Text> : null}
            <Text style={[type.caption, { color: c.muted, textAlign: 'center' }]}>
              Ask the supplier to put this PO number on the invoice.
            </Text>
          </View>
        </Card>
        <Card variant="list">
          <PropertyRow label="Supplier" value={supplierLabel} />
          <PropertyRow label="Amount" value={`$${(totalCents / 100).toFixed(2)} inc GST`} />
          <PropertyRow label="For" value={description.trim()} />
        </Card>
        {photoFailed ? (
          <FieldHint tone="warning">The photo didn't attach. The PO is fine; add the photo on the web if you need it.</FieldHint>
        ) : null}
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
          <FieldLabel>Supplier *</FieldLabel>
          {typedSupplier === null ? (
            <PickerField
              value={supplier?.name}
              placeholder="Choose a supplier…"
              onPress={() => setSheet('supplier')}
              a11y={supplier ? `Supplier: ${supplier.name}. Change` : 'Choose a supplier'}
            />
          ) : (
            <>
              <TextField
                value={typedSupplier}
                onChangeText={setTypedSupplier}
                placeholder="Supplier name"
                autoCapitalize="words"
                autoFocus
                textContentType="organizationName"
              />
              <TextButton label="Pick from the list instead" onPress={() => { setTypedSupplier(null); setSheet('supplier'); }} />
            </>
          )}
        </View>

        <View style={styles.field}>
          <FieldLabel>Cost code *</FieldLabel>
          <PickerField
            value={costCode ? costCodeLabel(costCode) : undefined}
            placeholder="Choose a cost code…"
            onPress={() => setSheet('costCode')}
            a11y={costCode ? `Cost code: ${costCodeLabel(costCode)}. Change` : 'Choose a cost code'}
          />
        </View>
        {loadFailed ? (
          <Pressable onPress={loadLists} accessibilityRole="button">
            <FieldHint tone="danger">Couldn't load suppliers or cost codes. Tap to try again.</FieldHint>
          </Pressable>
        ) : null}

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
          <FieldLabel>Description *</FieldLabel>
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
          <FieldLabel>Photo (optional)</FieldLabel>
          {photoUri ? (
            <View style={[styles.photoWrap, { borderColor: c.border }]}>
              <Image source={{ uri: photoUri }} style={styles.photo} resizeMode="cover" accessibilityLabel="Photo for this PO" />
              <Pressable
                onPress={() => { haptic.light(); setPhotoUri(null); }}
                accessibilityRole="button"
                accessibilityLabel="Remove photo"
                hitSlop={metrics.hitSlop}
                style={[styles.photoRemove, { backgroundColor: c.surface, borderColor: c.border }]}
              >
                <X size={size.icon.row} color={c.text} strokeWidth={metrics.iconStrokeActive} />
              </Pressable>
            </View>
          ) : (
            <View style={styles.doneButtons}>
              <SecondaryButton label="Take photo" icon={Camera} onPress={() => takePhoto('camera')} />
              <SecondaryButton label="Choose" icon={ImageIcon} onPress={() => takePhoto('library')} />
            </View>
          )}
          <FieldHint>The docket, quote or the goods. It's saved with the PO.</FieldHint>
        </View>
      </ScrollView>

      <BottomActionBar label="Create PO" busyLabel={photoUri ? 'Creating PO and saving photo…' : 'Creating PO…'} onPress={handleSubmit} busy={submitting} />

      <PickSheet
        visible={sheet === 'supplier'}
        onClose={() => setSheet(null)}
        title="Supplier"
        items={suppliers}
        label={s => s.name || 'Unnamed'}
        selectedId={supplierId}
        onPick={s => { setSupplierId(s.id); setTypedSupplier(null); setSheet(null); }}
        emptyText="No suppliers yet."
        footer={
          <TextButton
            label="Not in the list? Type the name"
            onPress={() => { setSupplierId(''); setTypedSupplier(''); setSheet(null); }}
          />
        }
      />
      <PickSheet
        visible={sheet === 'costCode'}
        onClose={() => setSheet(null)}
        title="Cost code"
        items={costCodes}
        label={costCodeLabel}
        selectedId={costCodeId}
        onPick={cc => { setCostCodeId(cc.id); setSheet(null); }}
        emptyText="No cost codes yet."
      />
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
  sheetFooter: { paddingHorizontal: metrics.sheet.padX, paddingBottom: space.groupHeaderToCard },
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
  photoWrap: { borderWidth: size.border, borderRadius: radii.lg, overflow: 'hidden', aspectRatio: 4 / 3 },
  photo: { width: '100%', height: '100%' },
  photoRemove: {
    position: 'absolute',
    top: space.inline,
    right: space.inline,
    borderWidth: size.border,
    borderRadius: radii.pill,
    padding: space.inlineSm,
  },
});

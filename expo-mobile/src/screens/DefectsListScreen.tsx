import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';

import { useAuth } from '../contexts/AuthContext';
import { apiFetch, getAuthedImageSource } from '../services/api';
import { addSyncListener } from '../services/offlineQueue';
import { useTheme, fontSize, fontWeight, radius } from '../theme';
import { haptic } from '../lib/haptics';
import { usePermission } from '../lib/usePermission';
import { usePersistedState } from '../lib/usePersistedState';
import { useTwoPaneSelection } from '../lib/twoPane';
import { fromLocalDateStr, dateStrOf } from '../lib/dates';
import { TwoPane } from '../components/ui/TwoPane';
import { SkeletonList } from '../components/ui/Skeleton';
import { PendingUploadsBanner } from '../components/photo';
import { StageChip } from '../components/defects/StageChip';
import { PickerSheet } from '../components/defects/PickerSheet';
import DefectDetailScreen from './DefectDetailScreen';
import {
  EMPTY_FILTERS,
  JOB_STAGES,
  JOB_STAGE_LABEL,
  STAGE_LABEL,
  STAGE_ORDER,
  GROUP_BYS,
  GROUP_BY_LABEL,
  SORTS,
  SORT_LABEL,
  defectRef,
  filterQuery,
  groupDefectsForList,
  responsibleText,
  loadDefectRefs,
  photosByKind,
  readDefectRefs,
  clientVisibilityForced,
  type Defect,
  type DefectFilters,
  type DefectGroupBy,
  type DefectListResponse,
  type DefectRefs,
  type DefectSort,
  type DefectStage,
  type JobStage,
  type StageCounts,
} from '../lib/defects';
import { PageHeader } from '../components/ui/PageHeader';

type Props = {
  navigation: NativeStackNavigationProp<any>;
  route: RouteProp<any>;
};

const SEARCH_DELAY_MS = 300;
/** Grouped by anything but stage, the whole job is loaded (in pages this size, up to MAX_ROWS). */
const GROUPED_PAGE = 200;
const MAX_ROWS = 1000;
type Sheet = 'jobStage' | 'groupBy' | 'sort' | 'room' | 'fixing' | null;

/**
 * A project's defects, grouped by stage, room, who's fixing it, trade type,
 * checker or priority — or, with `mine: true`, every defect I own, raised or
 * watch across my projects (/api/defects/mine). Tap a group header to fold it.
 *
 * Group by, sort and filters are remembered between launches;
 * search goes to the server (`q`). On the Duo unfolded the open defect sits
 * on the right (TwoPane — the list stays mounted across fold/unfold).
 */
export default function DefectsListScreen({ navigation, route }: Props) {
  const { projectId, projectName, mine: mineMode } = (route.params ?? {}) as {
    projectId?: string;
    projectName?: string;
    mine?: boolean;
  };
  const isMine = !!mineMode || !projectId;
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const canAdd = usePermission('projects.defects', 'add');

  const [filters, setFilters] = usePersistedState<DefectFilters>(
    isMine ? 'defects:filters:mine' : 'defects:filters',
    EMPTY_FILTERS,
  );
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState<Defect[]>([]);
  const [counts, setCounts] = useState<StageCounts>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [groupBy, setGroupBy] = usePersistedState<DefectGroupBy>(
    isMine ? 'defects:groupBy:mine' : 'defects:groupBy',
    'stage',
  );
  const [sort, setSort] = usePersistedState<DefectSort>('defects:sort', 'due');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  useEffect(() => setCollapsed(new Set()), [groupBy]);
  const grouped = groupBy !== 'stage';
  // Ignore answers to requests superseded by a newer filter/search.
  const requestId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [query]);

  // Trade is stored as an option key; the pickers' cached list has the names.
  const [refs, setRefs] = useState<DefectRefs | null>(null);
  const tradeNames = useMemo(
    () => Object.fromEntries((refs?.trades ?? []).map((t) => [t.key, t.name])) as Record<string, string>,
    [refs],
  );
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    const apply = (r: DefectRefs | null) => {
      if (alive && r) setRefs(r);
    };
    readDefectRefs(projectId).then(apply);
    // Warm the cache so a walkthrough started underground has its pickers.
    loadDefectRefs(projectId).then(apply);
    return () => {
      alive = false;
    };
  }, [projectId]);

  const basePath = isMine ? '/api/defects/mine' : `/api/projects/${projectId}/defects`;

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'more') => {
      const id = mode === 'more' ? requestId.current : ++requestId.current;
      const qs = filterQuery(isMine ? { ...filters, mine: false } : filters, {
        q: debounced,
        ownerUserId: user?.id,
        cursor: mode === 'more' ? nextCursor : null,
        limit: grouped ? GROUPED_PAGE : undefined,
      });
      try {
        const res = await apiFetch<DefectListResponse>(`${basePath}?${qs}`);
        if (id !== requestId.current) return;
        const rows = res?.items ?? [];
        setItems((prev) => (mode === 'more' ? [...prev, ...rows.filter((r) => !prev.some((p) => p.id === r.id))] : rows));
        if (res?.counts) setCounts(res.counts);
        setNextCursor(res?.nextCursor ?? null);
        setError(null);
      } catch (e: any) {
        if (id !== requestId.current) return;
        setError(e?.status ? e.message : 'No signal — pull down to try again.');
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [basePath, filters, debounced, user?.id, nextCursor, isMine, grouped],
  );

  // Reload when filters or search change.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    loadRef.current('initial');
  }, [basePath, filters, debounced, grouped]);

  // Back from capture/detail → fresh list. A queued defect reaching the
  // server → fresh list too.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      loadRef.current('refresh');
    }, []),
  );
  useEffect(() => addSyncListener(() => loadRef.current('refresh')), []);

  const onRefresh = async () => {
    setRefreshing(true);
    await load('refresh');
    setRefreshing(false);
  };

  const onEndReached = async () => {
    if (!nextCursor || loadingMore || loading) return;
    setLoadingMore(true);
    await load('more');
    setLoadingMore(false);
  };

  // Grouped by room / trade / …: a group is only right with every defect in
  // it, so keep fetching pages until the job is all here.
  const endRef = useRef(onEndReached);
  endRef.current = onEndReached;
  useEffect(() => {
    if (grouped && nextCursor && !loading && !loadingMore && items.length < MAX_ROWS) endRef.current();
  }, [grouped, nextCursor, loading, loadingMore, items.length]);

  const listRoute = isMine ? 'MyDefects' : 'DefectsList';
  const { selectedId, open, close, isWide, paneProps } = useTwoPaneSelection({
    navigation,
    route,
    detailRoute: 'DefectDetail',
    paramsFor: (id) => ({ defectId: id, projectId, listRoute }),
  });

  const allSections = useMemo(
    () => groupDefectsForList(items, groupBy, sort, { locations: refs?.locations ?? [], tradeNames }),
    [items, groupBy, sort, refs, tradeNames],
  );
  const sections = useMemo(
    () => allSections.map((sec) => ({ ...sec, total: sec.data.length, data: collapsed.has(sec.key) ? [] : sec.data })),
    [allSections, collapsed],
  );
  const toggleSection = (key: string) => {
    haptic.select();
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const totalCount = useMemo(
    () => STAGE_ORDER.reduce((sum, s) => sum + (counts[s] ?? 0), 0),
    [counts],
  );

  const toggleStage = (s: DefectStage) => {
    haptic.select();
    setFilters((f) => ({ ...f, stages: f.stages.includes(s) ? f.stages.filter((x) => x !== s) : [...f.stages, s] }));
  };

  const activeFilterCount =
    filters.stages.length +
    (filters.jobStage ? 1 : 0) +
    (filters.mine && !isMine ? 1 : 0) +
    (filters.overdue ? 1 : 0) +
    (filters.locationId ? 1 : 0) +
    (filters.contactId || filters.responsible ? 1 : 0);

  const startWalkthrough = (room?: { id: string; name: string }) => {
    if (!projectId) return;
    haptic.light();
    navigation.navigate('DefectCapture', {
      projectId,
      projectName,
      ...(room ? { startLocationId: room.id, startLocation: room.name } : {}),
    });
  };

  const fixingLabel = filters.contactId
    ? filters.contactName || 'Trade'
    : filters.responsible === 'team'
      ? 'Our team'
      : filters.responsible === 'client'
        ? 'Client'
        : filters.responsible === 'trade'
          ? 'Any trade'
          : filters.responsible === 'none'
            ? 'Not set'
            : 'Fixing it';
  const fixingOptions = useMemo(
    () => [
      { value: 'r:team', label: 'Our team' },
      { value: 'r:trade', label: 'Any trade' },
      ...(refs?.contacts ?? []).map((c) => ({ value: `c:${c.id}`, label: c.label, hint: c.contactType === 'trade' ? undefined : 'Supplier / other' })),
      { value: 'r:client', label: 'Client' },
      { value: 'r:none', label: 'Not set' },
    ],
    [refs],
  );

  const onDetailChanged = useCallback(
    (d: Defect | null) => {
      if (!d) {
        close();
        loadRef.current('refresh');
        return;
      }
      setItems((prev) => prev.map((p) => (p.id === d.id ? { ...p, ...d } : p)));
      // Stage moved → section counts changed.
      loadRef.current('refresh');
    },
    [close],
  );

  const chip = (key: string, label: string, active: boolean, onPress: () => void, count?: number) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: active ? theme.primary : theme.card, borderColor: active ? theme.primary : theme.border },
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.chipText, { color: active ? '#fff' : theme.textSecondary }]}>
        {label}
        {count != null ? ` ${count}` : ''}
      </Text>
    </Pressable>
  );

  const header = (
    <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border, paddingTop: isWide ? 8 : insets.top + 8 }]}>
      {/* Phone: back + title here. Unfolded: in the full-width PageHeader. */}
      {!isWide && (
      <View style={styles.headerTop}>
        <Pressable onPress={() => navigation.goBack()} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={theme.textPrimary} />
        </Pressable>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: theme.textPrimary }]}>{isMine ? 'My defects' : 'Defects'}</Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
            {projectName && !isMine ? `${projectName} · ` : ''}
            {totalCount} {totalCount === 1 ? 'defect' : 'defects'}
            {activeFilterCount ? ` · ${activeFilterCount} filter${activeFilterCount === 1 ? '' : 's'}` : ''}
          </Text>
        </View>
        {activeFilterCount > 0 && (
          <Pressable
            onPress={() => {
              haptic.select();
              setFilters(EMPTY_FILTERS);
            }}
            style={styles.clearBtn}
            accessibilityRole="button"
          >
            <Text style={[styles.clearText, { color: theme.primary }]}>Clear</Text>
          </Pressable>
        )}
      </View>
      )}

      <View style={[styles.search, { backgroundColor: theme.subtle }]}>
        <Ionicons name="search" size={15} color={theme.textMuted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Title, location, trade or D-number"
          placeholderTextColor={theme.textMuted}
          style={[styles.searchInput, { color: theme.textPrimary }]}
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Pressable
          onPress={() => {
            haptic.light();
            setSheet('groupBy');
          }}
          style={[styles.chip, styles.groupChip, { backgroundColor: theme.subtle, borderColor: theme.border }]}
          accessibilityRole="button"
          accessibilityLabel={`Group by ${GROUP_BY_LABEL[groupBy]}`}
        >
          <Ionicons name="layers-outline" size={14} color={theme.textPrimary} />
          <Text style={[styles.chipText, { color: theme.textPrimary }]}>{GROUP_BY_LABEL[groupBy]}</Text>
          <Ionicons name="chevron-down" size={12} color={theme.textMuted} />
        </Pressable>
        <Pressable
          onPress={() => {
            haptic.light();
            setSheet('sort');
          }}
          style={[styles.chip, styles.groupChip, { backgroundColor: theme.subtle, borderColor: theme.border }]}
          accessibilityRole="button"
          accessibilityLabel={`Sort by ${SORT_LABEL[sort]}`}
        >
          <Ionicons name="swap-vertical" size={14} color={theme.textPrimary} />
          <Text style={[styles.chipText, { color: theme.textPrimary }]}>{SORT_LABEL[sort]}</Text>
        </Pressable>
        {STAGE_ORDER.map((s) => chip(s, STAGE_LABEL[s], filters.stages.includes(s), () => toggleStage(s), counts[s] ?? 0))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {!isMine && (refs?.locations.length ?? 0) > 0 && chip('room', filters.locationName || 'Any room', !!filters.locationId, () => {
          haptic.light();
          setSheet('room');
        })}
        {chip('fixing', fixingLabel, !!(filters.contactId || filters.responsible), () => {
          haptic.light();
          setSheet('fixing');
        })}
        {chip('jobStage', filters.jobStage ? JOB_STAGE_LABEL[filters.jobStage] : 'Any job stage', !!filters.jobStage, () => {
          haptic.light();
          setSheet('jobStage');
        })}
        {!isMine && chip('mine', 'Mine', filters.mine, () => {
          haptic.select();
          setFilters((f) => ({ ...f, mine: !f.mine }));
        })}
        {chip('overdue', 'Overdue', filters.overdue, () => {
          haptic.select();
          setFilters((f) => ({ ...f, overdue: !f.overdue }));
        })}
      </ScrollView>

      <PendingUploadsBanner projectId={isMine ? undefined : projectId} types={['create-defect']} noun="defect" />
      {error && items.length > 0 ? (
        <Text style={[styles.errorLine, { color: theme.statusWarning }]}>{error}</Text>
      ) : null}
    </View>
  );

  const renderRow = ({ item }: { item: Defect }) => {
    const selected = isWide && item.id === selectedId;
    const thumb = photosByKind(item.attachments).before[0] ?? photosByKind(item.attachments).after[0];
    const due = dateStrOf(item.dueDate ?? null);
    const overdue = !!item.overdue && item.stage !== 'closed';
    const clientSees = clientVisibilityForced(item) || !!item.clientVisible;
    return (
      <Pressable
        onPress={() => {
          haptic.select();
          open(item.id);
        }}
        style={[
          styles.row,
          { backgroundColor: theme.card, borderColor: selected ? theme.primary : theme.border },
          selected && { borderWidth: 2 },
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${defectRef(item)} ${item.title}${clientSees ? ", visible to client" : ""}`}
      >
        <View style={[styles.thumb, { backgroundColor: theme.subtle }]}>
          {thumb ? (
            <Image source={getAuthedImageSource(thumb.url)} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <Ionicons name="image-outline" size={20} color={theme.textMuted} />
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={[styles.rowRef, { color: theme.textMuted }]} numberOfLines={1}>
            {defectRef(item)}
            {isMine && item.projectName ? ` · ${item.projectName}` : ''}
          </Text>
          <Text style={[styles.rowTitle, { color: theme.textPrimary }]} numberOfLines={2}>
            {item.title}
          </Text>
          <Text style={[styles.rowMeta, { color: theme.textSecondary }]} numberOfLines={1}>
            {[item.location, responsibleText(item) || (item.trade ? tradeNames[item.trade] ?? item.trade : null), item.ownerName].filter(Boolean).join(' · ') || JOB_STAGE_LABEL[item.jobStage]}
          </Text>
          <View style={styles.rowFoot}>
            <StageChip stage={item.stage} small />
            {due ? (
              <Text style={[styles.rowDue, { color: overdue ? theme.statusDanger : theme.textMuted }]}>
                {overdue ? 'Overdue · ' : 'Due '}
                {fromLocalDateStr(due).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}
              </Text>
            ) : null}
            {clientSees ? (
              <Ionicons name="eye-outline" size={14} color={theme.textMuted} style={styles.rowEye} />
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  };

  const list = (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      {header}
      {loading && items.length === 0 ? (
        <SkeletonList count={7} style={styles.skeleton} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(d) => d.id}
          renderItem={renderRow}
          extraData={isWide ? selectedId : null}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + (canAdd && !isMine ? 96 : 32) }]}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderSectionHeader={({ section }) => {
            const isCollapsed = collapsed.has(section.key);
            // Stage groups: the server's total (the list may be one page of it).
            const count = section.stage ? counts[section.stage] ?? section.total : section.total;
            const room = section.locationId && canAdd && !isMine ? { id: section.locationId, name: section.label } : null;
            return (
              <View style={styles.groupHeader}>
                <Pressable
                  onPress={() => toggleSection(section.key)}
                  style={styles.groupToggle}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: !isCollapsed }}
                  accessibilityLabel={`${section.label}, ${count} ${count === 1 ? 'defect' : 'defects'}${section.overdue ? `, ${section.overdue} overdue` : ''}`}
                >
                  <Ionicons name={isCollapsed ? 'chevron-forward' : 'chevron-down'} size={14} color={theme.textMuted} />
                  <Text style={[styles.groupTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                    {section.label}
                  </Text>
                  <View style={[styles.groupRule, { backgroundColor: theme.border }]} />
                  {section.overdue > 0 && (
                    <Text style={[styles.groupCount, { color: theme.statusDanger }]}>{section.overdue} overdue ·</Text>
                  )}
                  <Text style={[styles.groupCount, { color: theme.textMuted }]}>{count}</Text>
                </Pressable>
                {room && (
                  <Pressable
                    onPress={() => startWalkthrough(room)}
                    style={styles.groupAdd}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Add a defect in ${room.name}`}
                  >
                    <Ionicons name="add-circle-outline" size={20} color={theme.primary} />
                  </Pressable>
                )}
              </View>
            );
          }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={styles.more} color={theme.primary} />
            ) : grouped && nextCursor && items.length >= MAX_ROWS ? (
              <Text style={[styles.capNote, { color: theme.textMuted }]}>
                Showing the first {items.length}. Filter to see the rest grouped.
              </Text>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons name={error ? 'cloud-offline-outline' : 'checkmark-done-circle-outline'} size={36} color={theme.textMuted} />
              <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                {error ? "Couldn't load defects" : query || activeFilterCount ? 'Nothing matches' : 'No defects'}
              </Text>
              <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                {error
                  ? error
                  : query || activeFilterCount
                    ? 'Try another search or clear the filters.'
                    : isMine
                      ? "Defects you own, raise or watch show here."
                      : 'Walk the job and photograph anything that needs fixing.'}
              </Text>
            </View>
          }
        />
      )}

      {canAdd && !isMine && (
        <View style={[styles.fabWrap, { bottom: insets.bottom + 16 }]} pointerEvents="box-none">
          <Pressable
            onPress={() => startWalkthrough()}
            style={[styles.fab, { backgroundColor: theme.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Add defects"
          >
            <Ionicons name="camera" size={20} color="#fff" />
            <Text style={styles.fabText}>Add defects</Text>
          </Pressable>
        </View>
      )}

      <PickerSheet
        visible={sheet === 'jobStage'}
        title="Job stage"
        options={JOB_STAGES.map((s) => ({ value: s, label: JOB_STAGE_LABEL[s] }))}
        selected={filters.jobStage}
        allowNone
        noneLabel="Any job stage"
        searchable={false}
        onSelect={(o) => {
          setFilters((f) => ({ ...f, jobStage: (o?.value as JobStage) ?? null }));
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === 'groupBy'}
        title="Group by"
        options={GROUP_BYS.filter((g) => g !== 'location' || !isMine).map((g) => ({ value: g, label: GROUP_BY_LABEL[g] }))}
        selected={groupBy}
        searchable={false}
        onSelect={(o) => {
          if (o) setGroupBy(o.value as DefectGroupBy);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === 'sort'}
        title="Sort within groups"
        options={SORTS.map((x) => ({ value: x, label: SORT_LABEL[x] }))}
        selected={sort}
        searchable={false}
        onSelect={(o) => {
          if (o) setSort(o.value as DefectSort);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === 'room'}
        title="Room"
        options={(refs?.locations ?? []).map((l) => ({ value: l.id, label: l.path || l.name }))}
        selected={filters.locationId ?? null}
        allowNone
        noneLabel="Any room"
        onSelect={(o) => {
          setFilters((f) => ({ ...f, locationId: o?.value ?? null, locationName: o?.label ?? null }));
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <PickerSheet
        visible={sheet === 'fixing'}
        title="Who's fixing it"
        options={fixingOptions}
        selected={filters.contactId ? `c:${filters.contactId}` : filters.responsible ? `r:${filters.responsible}` : null}
        allowNone
        noneLabel="Anyone"
        onSelect={(o) => {
          const v = o?.value ?? '';
          setFilters((f) => ({
            ...f,
            contactId: v.startsWith('c:') ? v.slice(2) : null,
            contactName: v.startsWith('c:') ? o?.label ?? null : null,
            responsible: v.startsWith('r:') ? (v.slice(2) as DefectFilters['responsible']) : null,
          }));
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </View>
  );

  const pane = (
    <TwoPane
      key="pane"
      {...paneProps}
      list={list}
      detail={
        selectedId ? (
          <DefectDetailScreen
            key={selectedId}
            embedded
            navigation={navigation}
            onChanged={onDetailChanged}
            route={{ key: `embedded-${selectedId}`, name: 'DefectDetail', params: { defectId: selectedId, projectId, listRoute } }}
          />
        ) : null
      }
      emptyTitle="Select a defect"
      emptyIcon="construct-outline"
    />
  );

  // Unfolded: one header across both columns, back always top-left. Keyed
  // so the header appearing on unfold never remounts the pane.
  return (
    <View style={styles.screen}>
      {isWide && (
        <PageHeader
          key="header"
          navigation={navigation}
          title={isMine ? 'My defects' : 'Defects'}
          projectName={`${projectName && !isMine ? `${projectName} · ` : ''}${totalCount} ${totalCount === 1 ? 'defect' : 'defects'}${activeFilterCount ? ` · ${activeFilterCount} filter${activeFilterCount === 1 ? '' : 's'}` : ''}`}
          right={
            activeFilterCount > 0 ? (
              <Pressable onPress={() => { haptic.select(); setFilters(EMPTY_FILTERS); }} style={styles.clearBtn} accessibilityRole="button">
                <Text style={[styles.clearText, { color: theme.primary }]}>Clear</Text>
              </Pressable>
            ) : undefined
          }
        />
      )}
      {pane}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  backBtn: { width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: fontSize.lg, fontWeight: fontWeight.bold, letterSpacing: -0.2 },
  subtitle: { fontSize: fontSize.xs, marginTop: 1 },
  clearBtn: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  clearText: { fontSize: fontSize.sm, fontWeight: fontWeight.semibold },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: radius.lg, paddingHorizontal: 10, minHeight: 40 },
  searchInput: { flex: 1, fontSize: fontSize.sm, paddingVertical: 8 },
  chips: { gap: 6, paddingRight: 8 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    borderWidth: 1,
    justifyContent: 'center',
  },
  chipText: { fontSize: fontSize.xs, fontWeight: fontWeight.semibold },
  groupChip: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  capNote: { fontSize: fontSize.xs, textAlign: 'center', marginVertical: 16 },
  errorLine: { fontSize: fontSize.xs },
  skeleton: { padding: 16, gap: 16 },
  listContent: { padding: 14 },
  separator: { height: 8 },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 6, paddingBottom: 2 },
  groupToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  groupAdd: { width: 36, height: 44, alignItems: 'flex-end', justifyContent: 'center' },
  groupTitle: { flexShrink: 1, fontSize: fontSize.xs, fontWeight: fontWeight.bold, letterSpacing: 0.7, textTransform: 'uppercase' },
  groupRule: { flex: 1, height: StyleSheet.hairlineWidth },
  groupCount: { fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  row: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 88,
  },
  thumb: { width: 68, height: 68, borderRadius: radius.lg, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  rowRef: { fontSize: fontSize.table, fontWeight: fontWeight.semibold, fontVariant: ['tabular-nums'] },
  rowTitle: { fontSize: fontSize.bodyLg, fontWeight: fontWeight.semibold },
  rowMeta: { fontSize: fontSize.xs },
  rowFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  rowDue: { fontSize: fontSize.table, fontWeight: fontWeight.medium },
  rowEye: { marginLeft: 'auto' },
  more: { marginVertical: 16 },
  empty: { alignItems: 'center', paddingTop: 60, gap: 8, paddingHorizontal: 40 },
  emptyTitle: { fontSize: fontSize.base, fontWeight: fontWeight.semibold },
  emptyBody: { fontSize: fontSize.bodySm, textAlign: 'center', lineHeight: 19 },
  fabWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 52,
    paddingHorizontal: 22,
    borderRadius: 26,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  fabText: { color: '#fff', fontSize: fontSize.base, fontWeight: fontWeight.semibold },
});

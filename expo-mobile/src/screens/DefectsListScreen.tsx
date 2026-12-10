import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CornerSafe } from '../components/ui/CornerSafe';
import { Camera, CheckCheck, CirclePlus, CloudOff, Eye, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';

import { useAuth } from '../contexts/AuthContext';
import { apiFetch } from '../services/api';
import { addSyncListener } from '../services/offlineQueue';
import { metrics, radii, size, space, tabular, type, useColors } from '../theme';
import { Sheet, type SheetRef } from '../components/ui/Sheet';
import {
  Card, Checkbox, CollapsedGroupList, EmptyState, FAB, FAB_CLEARANCE, FilterChips, GroupHeader, ListRow, PageHeader, PropertyRow, SmartImage,
  StatusDot, type DotStatus,
} from '../components/kit';
import type { CollapsedGroup } from '../components/kit';
import { haptic } from '../lib/haptics';
import { usePermission } from '../lib/usePermission';
import { usePersistedState } from '../lib/usePersistedState';
import { useTwoPaneSelection } from '../lib/twoPane';
import { fromLocalDateStr, dateStrOf } from '../lib/dates';
import { TwoPane } from '../components/ui/TwoPane';
import { SkeletonList } from '../components/ui/Skeleton';
import { PendingUploadsBanner } from '../components/photo';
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
  clientVisibilityForced,
  defectRef,
  filterQuery,
  groupDefectsForList,
  loadDefectRefs,
  photosByKind,
  readDefectRefs,
  responsibleText,
  type Defect,
  type DefectFilters,
  type DefectGroupBy,
  type DefectListResponse,
  type DefectRefs,
  type DefectSort,
  type DefectStage,
  type JobStage,
  type StageCounts, DEFECT_DOT } from '../lib/defects';

type Props = {
  navigation: NativeStackNavigationProp<any>;
  route: RouteProp<any>;
};

const SEARCH_DELAY_MS = 300;
/** Grouped by anything but stage, the whole job is loaded (in pages this size, up to MAX_ROWS). */
const GROUPED_PAGE = 200;
const MAX_ROWS = 1000;
type Picker = 'jobStage' | 'groupBy' | 'sort' | 'room' | 'fixing' | null;

/**
 * A project's defects, grouped by room (default), stage, who's fixing it,
 * trade type, checker or priority — or, with `mine: true`, every defect I
 * own, raised or watch across my projects (/api/defects/mine). Tap a group
 * header to fold it; folded groups drop to the foot.
 *
 * Group by, sort and filters are remembered between launches;
 * search goes to the server (`q`). On the Duo unfolded the open defect sits
 * on the right (TwoPane — the list stays mounted across fold/unfold).
 */
export default function DefectsListScreen({ navigation, route }: Props) {
  const { projectId, projectName, projectColor, mine: mineMode } = (route.params ?? {}) as {
    projectId?: string;
    projectName?: string;
    projectColor?: string | null;
    mine?: boolean;
  };
  const isMine = !!mineMode || !projectId;
  const c = useColors();
  const filtersRef = useRef<SheetRef>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  // Room for a project (the question on a walk: "what's wrong in this room?");
  // stage across projects, where rooms don't line up.
  const [groupBy, setGroupBy] = usePersistedState<DefectGroupBy>(
    isMine ? 'defects:groupBy:mine' : 'defects:groupBy',
    isMine ? 'stage' : 'location',
  );
  const [sort, setSort] = usePersistedState<DefectSort>('defects:sort', 'due');
  const grouped = groupBy !== 'stage';
  // Folded groups, remembered per project and per grouping.
  const [collapsedGroups, setCollapsedGroups] = usePersistedState<string[]>(
    `defects:collapsed:${groupBy}:${isMine ? 'mine' : projectId}`,
    [],
  );
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const canAdd = usePermission('projects.defects', 'add');

  const [filters, setFilters] = usePersistedState<DefectFilters>(
    // v2: the single-select chips; old multi-select saves could leave "All" lit while filtered.
    isMine ? 'defects:filters:mine:v2' : 'defects:filters:v2',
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
  const [picker, setPicker] = useState<Picker>(null);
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


  const totalCount = useMemo(
    () => STAGE_ORDER.reduce((sum, s) => sum + (counts[s] ?? 0), 0),
    [counts],
  );


  // Filters behind the sliders: room, who's fixing it, job stage, mine, overdue.
  const extraFilterCount =
    (filters.locationId ? 1 : 0) +
    (filters.contactId || filters.responsible ? 1 : 0) +
    (filters.jobStage ? 1 : 0) +
    (filters.mine && !isMine ? 1 : 0) +
    (filters.overdue ? 1 : 0);
  const activeFilterCount = filters.stages.length + extraFilterCount;

  const startWalkthrough = (room?: { id: string; name: string }) => {
    if (!projectId) return;
    haptic.light();
    navigation.navigate('DefectCapture', {
      projectId,
      projectName,
      projectColor,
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
            : undefined;
  const fixingOptions = useMemo(
    () => [
      { value: 'r:team', label: 'Our team' },
      { value: 'r:trade', label: 'Any trade' },
      ...(refs?.contacts ?? []).map((t) => ({ value: `c:${t.id}`, label: t.label, hint: t.contactType === 'trade' ? undefined : 'Supplier / other' })),
      { value: 'r:client', label: 'Client' },
      { value: 'r:none', label: 'Not set' },
    ],
    [refs],
  );
  // Picker opened from the filters sheet: let the sheet close first.
  const openPicker = (which: Exclude<Picker, null>) => {
    haptic.light();
    filtersRef.current?.dismiss();
    setTimeout(() => setPicker(which), metrics.sheetSwapMs);
  };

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

  // Grouping and sort rules are shared with the web board (shared/defectGrouping.ts).
  const groups = useMemo(
    () => groupDefectsForList(items, groupBy, sort, { locations: refs?.locations ?? [], tradeNames }),
    [items, groupBy, sort, refs, tradeNames],
  );

  // Single-select status chips: All, then each status that has defects.
  const activeStage: 'all' | DefectStage = filters.stages.length === 1 ? filters.stages[0] : 'all';
  const chips = [
    { key: 'all' as const, label: 'All', count: totalCount },
    ...STAGE_ORDER.filter((s) => (counts[s] ?? 0) > 0 || filters.stages.includes(s)).map((s) => ({
      key: s,
      label: STAGE_LABEL[s],
      count: counts[s] ?? 0,
    })),
  ];
  const pickStage = (key: 'all' | DefectStage) => {
    haptic.select();
    setFilters((f) => ({ ...f, stages: key === 'all' ? [] : [key] }));
  };
  const nothingAtAll = !loading && totalCount === 0 && activeFilterCount === 0 && !debounced && !error;

  const toggleGroup = (key: string) => {
    haptic.select();
    setCollapsedGroups(collapsedGroups.includes(key) ? collapsedGroups.filter((t) => t !== key) : [...collapsedGroups, key]);
  };

  const pageHeader = (
    <PageHeader
      title={isMine ? 'My defects' : 'Defects'}
      project={projectName && !isMine ? { name: projectName, color: projectColor ?? null, id: projectId } : null}
      onBack={() => navigation.goBack()}
      actions={nothingAtAll ? undefined : [
        searchVisible
          ? { icon: X, label: 'Close search', onPress: () => { setQuery(''); setSearchVisible(false); } }
          : { icon: Search, label: 'Search defects', onPress: () => setSearchVisible(true) },
        { icon: SlidersHorizontal, label: 'More filters', onPress: () => filtersRef.current?.present(), active: extraFilterCount > 0 },
      ]}
    />
  );

  const header = (
    <View style={[dl.header, { paddingTop: isWide ? 0 : insets.top + metrics.schedule.top }]}>
      {/* Phone: back + title here. Unfolded: in the full-width header. */}
      {!isWide && pageHeader}

      {searchVisible && (
        <CornerSafe style={[dl.search, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Search size={metrics.projects.searchIcon} color={c.muted} strokeWidth={metrics.iconStroke} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Title, location, trade or D-number"
            placeholderTextColor={c.faint}
            style={[type.body, dl.searchInput, { color: c.text }]}
            autoCorrect={false}
            autoFocus
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
        </CornerSafe>
      )}

      {!nothingAtAll && <FilterChips chips={chips} value={activeStage} onChange={pickStage} />}

      <PendingUploadsBanner projectId={isMine ? undefined : projectId} types={['create-defect']} noun="defect" />
      {error && items.length > 0 ? (
        <Text style={[type.caption, { color: c.status.pendingText }]}>{error}</Text>
      ) : null}
    </View>
  );

  const renderRow = (item: Defect) => {
    const selected = isWide && item.id === selectedId;
    const thumb = photosByKind(item.attachments).before[0] ?? photosByKind(item.attachments).after[0];
    const due = dateStrOf(item.dueDate ?? null);
    const closed = item.stage === 'closed';
    const overdue = !!item.overdue && !closed;
    const dot = DEFECT_DOT[item.stage] ?? DEFECT_DOT.open;
    const trade = responsibleText(item) || (item.trade ? tradeNames[item.trade] ?? item.trade : null);
    const clientSees = clientVisibilityForced(item) || !!item.clientVisible;
    const closedKey = closed && item.closedAt ? dateStrOf(item.closedAt) : '';
    const when = closedKey
      ? `Closed ${shortDate(closedKey)}`
      : !closed && due
        ? `${overdue ? 'Overdue' : 'Due'} ${shortDate(due)}`
        : null;
    const sep = <Text style={{ color: c.faint }}>{' · '}</Text>;
    return (
      <Pressable
        key={item.id}
        onPress={() => {
          haptic.select();
          open(item.id);
        }}
        style={({ pressed }) => [dl.row, selected && { backgroundColor: c.tint }, pressed && { opacity: metrics.pressedOpacity }]}
        accessibilityRole="button"
        accessibilityLabel={`${defectRef(item)} ${item.title}${clientSees ? ', visible to client' : ''}`}
      >
        <SmartImage uri={thumb?.url ?? null} width={size.thumb} height={size.thumb} radius={radii.md} fallbackIcon={Camera} />
        <View style={dl.rowText}>
          <Text style={[type.rowTitle, { color: closed ? c.muted : c.text }]} numberOfLines={2}>
            <Text style={[type.body, tabular, { color: c.muted }]}>{`${defectRef(item)}  `}</Text>
            {item.title}
          </Text>
          <View style={dl.meta}>
            <StatusDot status={dot} />
            <Text style={[type.caption, { color: dot === 'rejected' ? c.danger : dot === 'pending' ? c.status.pendingText : c.muted, flexShrink: 1 }]} numberOfLines={1}>
              {STAGE_LABEL[item.stage] ?? item.stage}
              {isMine && item.projectName ? <>{sep}{item.projectName}</> : null}
              {/* The date matters most, so it comes before trade and survives truncation. */}
              {when ? <>{sep}<Text style={{ color: overdue ? c.danger : c.muted }}>{when}</Text></> : null}
              {trade ? <>{sep}<Text style={{ color: c.muted }}>{trade}</Text></> : null}
            </Text>
            {clientSees ? (
              <Eye size={size.icon.meta} color={c.muted} strokeWidth={metrics.iconStroke} style={dl.rowEye} />
            ) : null}
          </View>
        </View>
      </Pressable>
    );
  };

  // Open groups as sections; collapsed ones move to the foot as plain divider
  // rows (spec §8).
  // Stage groups count from the server (the list may be one page of it).
  const countOf = (g: (typeof groups)[number]) => (g.stage ? counts[g.stage] ?? g.data.length : g.data.length);
  const sections = groups
    .filter((g) => !collapsedGroups.includes(g.key))
    .map((g) => ({
      key: g.key,
      title: g.label,
      count: countOf(g),
      overdue: g.overdue,
      room: g.locationId && canAdd && !isMine ? { id: g.locationId, name: g.label } : null,
      data: [g.data],
    }));
  const foldedGroups: CollapsedGroup[] = groups
    .filter((g) => collapsedGroups.includes(g.key))
    .map((g) => ({ key: g.key, title: g.label, meta: String(countOf(g)), onPress: () => toggleGroup(g.key) }));

  const capped = grouped && !!nextCursor && items.length >= MAX_ROWS;

  const list = (
    <View style={[dl.screen, { backgroundColor: c.bg }]}>
      {loading && items.length === 0 ? (
        <>
          {header}
          <SkeletonList count={7} />
        </>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(_rows, i) => String(i)}
          ListHeaderComponent={header}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: rows }) => <Card variant="list">{rows.map(renderRow)}</Card>}
          renderSectionHeader={({ section }) => (
            <View style={dl.groupHeader}>
              <View style={dl.flex}>
                <GroupHeader
                  title={section.title}
                  meta={[section.count, section.overdue ? `${section.overdue} overdue` : null]}
                  open
                  onToggle={() => toggleGroup(section.key)}
                />
              </View>
              {section.room ? (
                <Pressable
                  onPress={() => startWalkthrough(section.room!)}
                  hitSlop={metrics.hitSlop}
                  style={dl.groupAdd}
                  accessibilityRole="button"
                  accessibilityLabel={`Add a defect in ${section.room.name}`}
                >
                  <CirclePlus size={size.icon.row} color={c.accent} strokeWidth={metrics.iconStroke} />
                </Pressable>
              ) : null}
            </View>
          )}
          SectionSeparatorComponent={() => <View style={dl.sectionGap} />}
          extraData={[isWide ? selectedId : null, collapsedGroups, tradeNames]}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={[dl.listContent, { paddingBottom: (canAdd && !isMine ? FAB_CLEARANCE : 0) + space.screenBottom + insets.bottom }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.accent} />}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            foldedGroups.length || loadingMore || capped ? (
              <>
                {foldedGroups.length ? <View style={sections.length ? dl.foldedTop : undefined}><CollapsedGroupList groups={foldedGroups} /></View> : null}
                {loadingMore ? <ActivityIndicator style={dl.more} color={c.accent} /> : null}
                {capped && !loadingMore ? (
                  <Text style={[type.caption, dl.capNote, { color: c.muted }]}>
                    Showing the first {items.length}. Filter to see the rest grouped.
                  </Text>
                ) : null}
              </>
            ) : undefined
          }
          ListEmptyComponent={
            foldedGroups.length ? undefined : (
            <View style={dl.empty}>
              <EmptyState
                icon={error ? CloudOff : CheckCheck}
                title={error ? "Couldn't load defects" : debounced || activeFilterCount ? 'Nothing matches' : 'No defects'}
                helper={
                  error
                    ? error
                    : debounced || activeFilterCount
                      ? 'Try another search or clear the filters.'
                      : isMine
                        ? 'Defects you own, raise or watch show here.'
                        : 'Walk the job and photograph anything that needs fixing. Each one goes straight to the list.'
                }
              />
            </View>
            )
          }
        />
      )}

      {canAdd && !isMine && <FAB icon={Camera} onPress={() => startWalkthrough()} label="Add defects" />}

      <Sheet ref={filtersRef} title="Filters">
        <View style={dl.sheetBody}>
          <Card variant="list">
            <PropertyRow form label="Group by" value={GROUP_BY_LABEL[groupBy]} onPress={() => openPicker('groupBy')} />
            <PropertyRow form label="Sort" value={SORT_LABEL[sort]} onPress={() => openPicker('sort')} />
          </Card>
          <Card variant="list">
            {!isMine && (refs?.locations.length ?? 0) > 0 ? (
              <PropertyRow form label="Room" value={filters.locationName || undefined} placeholder="Any" onPress={() => openPicker('room')} />
            ) : null}
            <PropertyRow form label="Fixing it" value={fixingLabel} placeholder="Anyone" onPress={() => openPicker('fixing')} />
            <PropertyRow
              form
              label="Job stage"
              value={filters.jobStage ? JOB_STAGE_LABEL[filters.jobStage] : undefined}
              placeholder="Any"
              onPress={() => openPicker('jobStage')}
            />
            {!isMine ? (
              <ListRow
                title="Mine only"
                titleLines={1}
                trailing={<Checkbox checked={filters.mine} />}
                onPress={() => { haptic.select(); setFilters((f) => ({ ...f, mine: !f.mine })); }}
              />
            ) : null}
            <ListRow
              title="Overdue only"
              titleLines={1}
              trailing={<Checkbox checked={filters.overdue} />}
              onPress={() => { haptic.select(); setFilters((f) => ({ ...f, overdue: !f.overdue })); }}
            />
          </Card>
          {activeFilterCount > 0 ? (
            <Pressable
              onPress={() => { haptic.select(); setFilters(EMPTY_FILTERS); filtersRef.current?.dismiss(); }}
              accessibilityRole="button"
              style={dl.clear}
            >
              <Text style={[type.body, { color: c.accent }]}>Clear all filters</Text>
            </Pressable>
          ) : null}
        </View>
      </Sheet>

      <PickerSheet
        visible={picker === 'jobStage'}
        title="Job stage"
        options={JOB_STAGES.map((s) => ({ value: s, label: JOB_STAGE_LABEL[s] }))}
        selected={filters.jobStage}
        allowNone
        noneLabel="Any job stage"
        searchable={false}
        onSelect={(o) => {
          setFilters((f) => ({ ...f, jobStage: (o?.value as JobStage) ?? null }));
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'groupBy'}
        title="Group by"
        options={GROUP_BYS.filter((g) => g !== 'location' || !isMine).map((g) => ({ value: g, label: GROUP_BY_LABEL[g] }))}
        selected={groupBy}
        searchable={false}
        onSelect={(o) => {
          if (o) setGroupBy(o.value as DefectGroupBy);
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'sort'}
        title="Sort within groups"
        options={SORTS.map((x) => ({ value: x, label: SORT_LABEL[x] }))}
        selected={sort}
        searchable={false}
        onSelect={(o) => {
          if (o) setSort(o.value as DefectSort);
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'room'}
        title="Room"
        options={(refs?.locations ?? []).map((l) => ({ value: l.id, label: l.path || l.name }))}
        selected={filters.locationId ?? null}
        allowNone
        noneLabel="Any room"
        onSelect={(o) => {
          setFilters((f) => ({ ...f, locationId: o?.value ?? null, locationName: o?.label ?? null }));
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      <PickerSheet
        visible={picker === 'fixing'}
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
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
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
        <View key="header" style={[dl.wideHeader, { paddingTop: insets.top + metrics.schedule.top, backgroundColor: c.bg }]}>
          {pageHeader}
        </View>
      )}
      {pane}
    </View>
  );
}


function shortDate(dateStr: string): string {
  return fromLocalDateStr(dateStr).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

const dl = StyleSheet.create({
  screen: { flex: 1 },
  wideHeader: { paddingHorizontal: space.screenX, paddingBottom: metrics.scope.gap },
  header: { gap: metrics.scope.gap, paddingBottom: metrics.scope.gap },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.inline,
    minHeight: metrics.projects.searchHeight,
    borderRadius: radii.lg,
    borderWidth: size.border,
    paddingHorizontal: metrics.projects.cardPad,
  },
  searchInput: { flex: 1, paddingVertical: 0 },
  listContent: { paddingHorizontal: space.screenX },
  flex: { flex: 1, minWidth: 0 },
  groupHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space.inline },
  groupAdd: { minHeight: metrics.groupHeader.height, justifyContent: 'center' },
  rowEye: { marginLeft: 'auto' },
  capNote: { textAlign: 'center', paddingVertical: space.section },
  sectionGap: { height: metrics.defects.groupGap / 2 },
  foldedTop: { paddingTop: metrics.defects.groupGap },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.rowGap, paddingVertical: metrics.defects.rowPadY },
  rowText: { flex: 1, minWidth: 0, gap: metrics.defects.rowGap },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.inline },
  more: { paddingVertical: space.section },
  empty: { minHeight: metrics.emptyState.circle * 7 },
  sheetBody: { paddingHorizontal: space.screenX, paddingTop: space.inline, gap: space.rowGap },
  clear: { alignSelf: 'center', paddingVertical: space.inline },
});

const styles = StyleSheet.create({
  screen: { flex: 1 },
});

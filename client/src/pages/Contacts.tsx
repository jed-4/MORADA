import { useState, useMemo, useEffect } from "react";
import { useLocation, useSearch } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  MoradaViewTabs,
  ToolbarButton,
  ToolbarPrimaryButton,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaBulkAction,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Plus,
  Search,
  MoreHorizontal,
  Pencil,
  Archive,
  ArchiveRestore,
  Users,
  X,
  Upload,
  Zap,
  Merge,
  ChevronRight,
  Filter,
  Settings2,
  Tag,
  Clock,
  ArrowDownAZ,
  ExternalLink,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { type Contact } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import AddContactDialog from "@/components/AddContactDialog";
import EditContactDialog from "@/components/EditContactDialog";
import { ImportContactsDialog } from "@/components/contacts/ImportContactsDialog";
import QuickReviewPanel from "@/components/contacts/QuickReviewPanel";
import { MergeContactDialog } from "@/components/contacts/MergeContactDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";

type ContactType = "team" | "trade" | "supplier" | "client";

// One place for each type's label and badge tint. Team, trade and supplier
// borrow the estimate line-type palette (Labour, Subcontractor, Material) so a
// trade reads the same colour here as its lines do on an estimate. Client takes
// coral, which leaves lavender to mean "selected" and nothing else — the old
// supplier badge was bg-primary/20, the same tint as the active type chip.
const CONTACT_TYPES: { value: ContactType; label: string; plural: string; badge: string }[] = [
  { value: "team", label: "Team", plural: "Team", badge: "bg-status-success-bg text-status-success" },
  { value: "trade", label: "Trade", plural: "Trades", badge: "bg-amber-light text-amber" },
  { value: "supplier", label: "Supplier", plural: "Suppliers", badge: "bg-teal/15 text-teal" },
  { value: "client", label: "Client", plural: "Clients", badge: "bg-coral-light text-coral" },
];

const TYPE_META = Object.fromEntries(CONTACT_TYPES.map((t) => [t.value, t])) as Record<ContactType, typeof CONTACT_TYPES[number]>;

const TABLE_STORAGE_KEY = "contacts";


export default function Contacts() {
  const { toast } = useToast();
  const [selectedTab, setSelectedTab] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [selectedContactType, setSelectedContactType] = useState<ContactType | undefined>();
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [contactToEdit, setContactToEdit] = useState<Contact | null>(null);
  const [confirmArchive, setConfirmArchive] = useState<{ id: string; name: string } | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isQuickReviewOpen, setIsQuickReviewOpen] = useState(false);
  const [isMergeDialogOpen, setIsMergeDialogOpen] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState<string | undefined>();
  const [showArchived, setShowArchived] = useState(false);
  const isMobile = useIsMobile();

  const { data: contacts = [], isLoading } = useQuery<Contact[]>({
    queryKey: ["/api/contacts"],
  });

  // /contacts?id=<contactId> opens that contact — used by global search,
  // pinned items, the client access list and "View as client" Exit. Keyed on
  // the URL's search so it also fires when already on this page. The param
  // is then dropped, so closing the dialog sticks.
  const search = useSearch();
  const [, navigate] = useLocation();
  useEffect(() => {
    const id = new URLSearchParams(search).get("id");
    if (!id || contacts.length === 0) return;
    const match = contacts.find((c) => c.id === id);
    if (match) {
      setContactToEdit(match);
      setIsEditDialogOpen(true);
    }
    navigate("/contacts", { replace: true });
  }, [contacts, search, navigate]);

  const archiveMutation = useMutation({
    mutationFn: (contactId: string) =>
      apiRequest(`/api/contacts/${contactId}/archive`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      toast({
        title: "Contact archived",
        description: "Contact has been archived successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Failed to archive contact",
        variant: "destructive",
      });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (contactId: string) =>
      apiRequest(`/api/contacts/${contactId}/restore`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      toast({
        title: "Contact restored",
        description: "Contact has been restored successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Failed to restore contact",
        variant: "destructive",
      });
    },
  });

  const bulkActionMutation = useMutation({
    mutationFn: (data: { ids: string[]; action: string; contactType?: string }) =>
      apiRequest("/api/contacts/bulk-action", "POST", data),
    onSuccess: (result: { success: number; errors: string[] }, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/contacts"] });
      const actionLabels: Record<string, string> = {
        archive: "archived",
        restore: "restored",
        changeType: "updated",
        delete: "deleted",
      };
      toast({
        title: `${result.success} contact${result.success !== 1 ? "s" : ""} ${actionLabels[variables.action] || "updated"}`,
        description: result.errors.length > 0 ? `${result.errors.length} failed` : undefined,
      });
    },
    onError: () => {
      toast({
        title: "Bulk action failed",
        variant: "destructive",
      });
    },
  });

  // Everything except the type chip — so a chip's count is exactly what you get
  // when you click it. Archived contacts are rows in this same list behind the
  // filter toggle, rather than a second hand-rolled table below the first.
  const searchedContacts = useMemo(() => {
    const search = searchTerm.trim().toLowerCase();
    return contacts.filter((contact) => {
      if (!showArchived && contact.isArchived) return false;
      if (!search) return true;
      return (
        contact.name?.toLowerCase().includes(search) ||
        contact.firstName?.toLowerCase().includes(search) ||
        contact.lastName?.toLowerCase().includes(search) ||
        contact.email?.toLowerCase().includes(search) ||
        contact.company?.toLowerCase().includes(search) ||
        contact.phone?.toLowerCase().includes(search) ||
        contact.mobile?.toLowerCase().includes(search)
      );
    });
  }, [contacts, searchTerm, showArchived]);

  const filteredContacts = useMemo(
    () => (selectedTab === "all"
      ? searchedContacts
      : searchedContacts.filter((c) => c.contactType === selectedTab)),
    [searchedContacts, selectedTab],
  );

  const archivedCount = useMemo(() => contacts.filter((c) => c.isArchived).length, [contacts]);

  // Counts follow the search and the archived toggle. They used to count every
  // contact unconditionally, so "All 86" could sit above 74 rows.
  const tabCounts = useMemo(() => ({
    all: searchedContacts.length,
    team: searchedContacts.filter((c) => c.contactType === "team").length,
    trade: searchedContacts.filter((c) => c.contactType === "trade").length,
    supplier: searchedContacts.filter((c) => c.contactType === "supplier").length,
    client: searchedContacts.filter((c) => c.contactType === "client").length,
  }), [searchedContacts]);

  const unreviewedCount = useMemo(() => {
    return contacts.filter(c => !c.isArchived && c.reviewStatus !== "reviewed").length;
  }, [contacts]);

  const getInitials = (contact: Contact) => {
    if (contact.firstName && contact.lastName) {
      return (contact.firstName[0] + contact.lastName[0]).toUpperCase();
    }
    if (contact.firstName) {
      return contact.firstName.substring(0, 2).toUpperCase();
    }
    if (contact.lastName) {
      return contact.lastName.substring(0, 2).toUpperCase();
    }
    if (contact.name) {
      const parts = contact.name.trim().split(" ");
      if (parts.length >= 2) {
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
      }
      return contact.name.substring(0, 2).toUpperCase();
    }
    return "??";
  };

  const handleAddContact = (type?: ContactType) => {
    setSelectedContactType(type);
    setIsAddDialogOpen(true);
  };

  const handleArchive = (contact: Contact) => {
    setConfirmArchive({ id: contact.id, name: contact.name || contact.company || "Unnamed" });
  };

  const handleRestore = (contactId: string) => {
    restoreMutation.mutate(contactId);
  };






  const handleEdit = (contact: Contact) => {
    setContactToEdit(contact);
    setIsEditDialogOpen(true);
  };

  const tabs = [
    { value: "all", label: "All", count: tabCounts.all },
    ...CONTACT_TYPES.map((t) => ({ value: t.value, label: t.plural, count: tabCounts[t.value] })),
  ];

  const contactColumns = useMemo<ColumnDef<Contact, unknown>[]>(() => {
    return [
      {
        id: "name",
        header: "Business Name",
        accessorFn: (c) => c.name || c.company || "",
        cell: ({ row }) => {
          const contact = row.original;
          return (
            <div className="flex items-center gap-2 min-w-0">
              <Avatar
                className="h-6 w-6 flex-shrink-0"
                style={{ backgroundColor: contact.avatarUrl ? undefined : (contact.avatarColor || "#64748b") }}
              >
                {contact.avatarUrl && (
                  <AvatarImage src={contact.avatarUrl} alt={contact.name || "Avatar"} />
                )}
                <AvatarFallback className="text-white text-[10px]" style={{ backgroundColor: "transparent" }}>
                  {getInitials(contact)}
                </AvatarFallback>
              </Avatar>
              <span className="font-medium truncate">
                {contact.name || contact.company || "-"}
              </span>
              {contact.isArchived && (
                <Badge variant="outline" className="text-[10px] h-4 px-1 flex-shrink-0 font-normal text-muted-foreground">
                  Archived
                </Badge>
              )}
            </div>
          );
        },
        size: 280,
        // Absorbs leftover width so the columns reach the right edge and the
        // pinned actions column sits flush, instead of a blank filler column.
        meta: { defaultWidth: 280, flex: true, headerLabel: "Business Name" } satisfies DataTableColumnMeta,
      },
      {
        id: "keyPerson",
        header: "Key Person",
        accessorFn: (c) => [c.firstName, c.lastName].filter(Boolean).join(" "),
        cell: ({ row }) => {
          const contact = row.original;
          const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ");
          return name ? (
            <span className="truncate">{name}</span>
          ) : (
            <Dash />
          );
        },
        size: 160,
        meta: { defaultWidth: 160, headerLabel: "Key Person" } satisfies DataTableColumnMeta,
      },
      {
        id: "role",
        header: "Role",
        accessorFn: (c) => (c.contactType === "team" ? c.role : c.position) || "",
        cell: ({ row }) => {
          const contact = row.original;
          const value = contact.contactType === "team" ? contact.role : contact.position;
          return value ? (
            <span className="truncate">{value}</span>
          ) : (
            <Dash />
          );
        },
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Role" } satisfies DataTableColumnMeta,
      },
      {
        id: "phone",
        header: "Phone",
        accessorFn: (c) => c.mobile || c.phone || "",
        cell: ({ row }) => {
          const contact = row.original;
          const displayPhone = contact.mobile || contact.phone;
          return displayPhone ? (
            <a
              href={`tel:${displayPhone}`}
              className="truncate text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {displayPhone}
            </a>
          ) : (
            <Dash />
          );
        },
        size: 140,
        meta: { defaultWidth: 140, headerLabel: "Phone" } satisfies DataTableColumnMeta,
      },
      {
        id: "email",
        header: "Email",
        accessorFn: (c) => c.email || "",
        cell: ({ row }) => {
          const contact = row.original;
          return contact.email ? (
            <a
              href={`mailto:${contact.email}`}
              className="truncate text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {contact.email}
            </a>
          ) : (
            <Dash />
          );
        },
        size: 200,
        meta: { defaultWidth: 200, headerLabel: "Email" } satisfies DataTableColumnMeta,
      },
      {
        id: "type",
        header: "Type",
        accessorFn: (c) => c.contactType || "",
        cell: ({ row }) => {
          const meta = TYPE_META[row.original.contactType as ContactType];
          if (!meta) return <Dash />;
          return (
            <Badge variant="secondary" className={`text-xs font-normal ${meta.badge}`}>
              {meta.label}
            </Badge>
          );
        },
        size: 110,
        meta: { defaultWidth: 110, headerLabel: "Type" } satisfies DataTableColumnMeta,
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tableColumns = useMemo(
    () => fromColumnDefs(contactColumns).map((c) => (c.id === "type" ? { ...c, groupedBy: "type" } : c)),
    [contactColumns],
  );
  const groups = useMemo<MoradaGroupOption<Contact>[]>(() => [
    {
      id: "type",
      label: "Type",
      icon: Tag,
      key: (c) => c.contactType || "__none__",
      groupLabel: (k) => TYPE_META[k as ContactType]?.plural ?? "No type",
      allKeys: () => [...CONTACT_TYPES.map((t) => t.value), "__none__"],
    },
  ], []);
  const sorts = useMemo<MoradaSortOption<Contact>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => (a.name || a.company || "").localeCompare(b.name || b.company || ""), columnId: "name" },
    { id: "newest", label: "Newest first", icon: Clock, compare: (a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime(), descending: true },
  ], []);
  const state = useMoradaTableState({
    storageKey: TABLE_STORAGE_KEY,
    viewKey: selectedTab,
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: TABLE_STORAGE_KEY,
    legacyConfigKey: "contacts-column-config-v1",
  });

  const ids = (rs: Contact[]) => rs.map((r) => r.id);
  const pickerItem = "w-full flex items-center gap-2 px-2 py-1.5 rounded text-[13px] text-left hover:bg-muted";
  const bulkActions: MoradaBulkAction<Contact>[] = [
    {
      id: "type",
      label: "Change type",
      icon: Tag,
      renderPicker: (rs, close) => (
        <div data-testid="select-bulk-change-type">
          {CONTACT_TYPES.filter((t) => t.value !== "team").map((t) => (
            <button key={t.value} type="button" className={pickerItem}
              onClick={() => { bulkActionMutation.mutate({ ids: ids(rs), action: "changeType", contactType: t.value }); close(); }}>
              Set as {t.label}
            </button>
          ))}
        </div>
      ),
    },
    ...(showArchived ? [{
      id: "restore",
      label: "Restore",
      icon: ArchiveRestore,
      run: (rs: Contact[]) => bulkActionMutation.mutate({ ids: ids(rs.filter((r) => r.isArchived)), action: "restore" }),
    }] : []),
    {
      id: "archive",
      label: "Archive",
      icon: Archive,
      destructive: true,
      run: (rs) => bulkActionMutation.mutate({ ids: ids(rs.filter((r) => !r.isArchived)), action: "archive" }),
    },
  ];

  const addForTab = () => handleAddContact(selectedTab === "all" ? undefined : (selectedTab as ContactType));

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="page-contacts">
      <MoradaPageHeader
        crumbs={[{ label: "Resources" }]}
        title="Contacts"
        count={contacts.length}
        countTitle={`${contacts.length} contacts`}
        subtitle="Your team, trades, suppliers and clients in one list."
      />

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder="Search contacts"
        testIdPrefix="contacts"
        className={isMobile ? undefined : "px-8"}
        left={
          <MoradaViewTabs
            tabs={tabs.map((t) => ({ id: t.value, label: t.label, count: t.count }))}
            active={selectedTab}
            onChange={setSelectedTab}
          />
        }
        filters={
          <ToolbarButton
            icon={Archive}
            label={isMobile ? undefined : "Archived"}
            bordered={isMobile}
            aria-label="Show archived"
            active={showArchived}
            badge={showArchived ? archivedCount : undefined}
            onClick={() => setShowArchived(!showArchived)}
            aria-pressed={showArchived}
            data-testid="checkbox-show-archived"
          />
        }
        actions={
          <>
            {unreviewedCount > 0 && (
              <ToolbarButton
                icon={Zap}
                label={`Review ${unreviewedCount}`}
                onClick={() => setIsQuickReviewOpen(true)}
                className="text-status-warning hover:text-status-warning"
                data-testid="button-quick-review"
              />
            )}
            <ToolbarButton icon={Upload} label="Import" onClick={() => setIsImportDialogOpen(true)} data-testid="menu-import-contacts" />
            <ToolbarButton
              icon={Merge}
              label="Merge duplicates"
              onClick={() => { setMergeSourceId(undefined); setIsMergeDialogOpen(true); }}
              data-testid="menu-merge-contacts"
            />
            <ToolbarPrimaryButton icon={Plus} onClick={addForTab} data-testid="button-add-contact">
              New contact
            </ToolbarPrimaryButton>
          </>
        }
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {isLoading ? (
          <div className="space-y-2" data-testid="loading-contacts">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-6 w-6 rounded-full flex-shrink-0" />
                <Skeleton className="h-3 flex-1 max-w-[240px]" />
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-3 w-40" />
              </div>
            ))}
          </div>
        ) : (
          <MoradaDataTable
            rows={filteredContacts}
            rowKey={(c) => c.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="contacts-table"
            onRowClick={(c) => handleEdit(c)}
            rowMuted={(c) => !!c.isArchived}
            bulkActions={bulkActions}
            hoverActions={(c) => (
              <button type="button" className={HOVER_PILL} onClick={() => handleEdit(c)} data-testid={`button-open-${c.id}`}>
                <ExternalLink className="h-3 w-3" />Open
              </button>
            )}
            rowMenu={(contact) => (
              <>
                <DropdownMenuItem onClick={() => handleEdit(contact)} data-testid={`menu-edit-${contact.id}`}>
                  <Pencil className="h-4 w-4 mr-2" />Edit
                </DropdownMenuItem>
                {!contact.isArchived && (
                  <DropdownMenuItem
                    onClick={() => { setMergeSourceId(contact.id); setIsMergeDialogOpen(true); }}
                    data-testid={`menu-merge-${contact.id}`}
                  >
                    <Merge className="h-4 w-4 mr-2" />Merge into…
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                {contact.isArchived ? (
                  <DropdownMenuItem onClick={() => handleRestore(contact.id)} data-testid={`menu-restore-${contact.id}`}>
                    <ArchiveRestore className="h-4 w-4 mr-2" />Restore
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => handleArchive(contact)} data-testid={`menu-archive-${contact.id}`}>
                    <Archive className="h-4 w-4 mr-2" />Archive
                  </DropdownMenuItem>
                )}
              </>
            )}
            onAdd={(groupKey) => handleAddContact(
              state.groupBy === "type" && groupKey && groupKey in TYPE_META
                ? (groupKey as ContactType)
                : selectedTab === "all" ? undefined : (selectedTab as ContactType),
            )}
            addLabel="New contact"
            mobileCard={{
              icon: (c) => (
                <Avatar className="h-5 w-5" style={{ backgroundColor: c.avatarUrl ? undefined : (c.avatarColor || "#64748b") }}>
                  {c.avatarUrl && <AvatarImage src={c.avatarUrl} alt="" />}
                  <AvatarFallback className="text-white text-[9px]" style={{ backgroundColor: "transparent" }}>{getInitials(c)}</AvatarFallback>
                </Avatar>
              ),
              title: (c) => c.name || c.company || "Unnamed",
              meta: (c) => (
                <span className="truncate">
                  {[TYPE_META[c.contactType as ContactType]?.label, [c.firstName, c.lastName].filter(Boolean).join(" "), c.mobile || c.phone]
                    .filter(Boolean).join(" · ")}
                </span>
              ),
            }}
            emptyState={
              <EmptyState
                icon={Users}
                title={searchTerm ? "No contacts match your search" : "No contacts yet"}
                description={searchTerm ? "Try a different search term" : "Add team members, trades, suppliers and clients"}
              />
            }
          />
        )}
      </div>
      <AddContactDialog
        open={isAddDialogOpen}
        onOpenChange={setIsAddDialogOpen}
        defaultContactType={selectedContactType}
      />

      {contactToEdit && (
        <EditContactDialog
          open={isEditDialogOpen}
          onOpenChange={setIsEditDialogOpen}
          contact={contactToEdit}
        />
      )}

      <ImportContactsDialog
        open={isImportDialogOpen}
        onOpenChange={setIsImportDialogOpen}
      />

      <QuickReviewPanel
        open={isQuickReviewOpen}
        onClose={() => setIsQuickReviewOpen(false)}
        contacts={contacts}
        contactTypeFilter={selectedTab === "all" ? null : (selectedTab as ContactType)}
      />

      <MergeContactDialog
        open={isMergeDialogOpen}
        onOpenChange={setIsMergeDialogOpen}
        contacts={contacts}
        preselectedSourceId={mergeSourceId}
      />
      <ConfirmDialog
        open={!!confirmArchive}
        onOpenChange={(open) => { if (!open) setConfirmArchive(null); }}
        title={`Archive "${confirmArchive?.name ?? ""}"?`}
        description="The contact is hidden from lists but can be restored later."
        confirmLabel="Archive"
        onConfirm={() => { if (confirmArchive) archiveMutation.mutate(confirmArchive.id); setConfirmArchive(null); }}
      />
    </div>
  );
}

import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useProject } from "@/contexts/ProjectContext";
import type { ContractMetrics } from "@shared/projectMetrics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Save, Settings, Palette, Info, Archive, Users, Plus, Trash2, AlertTriangle, DollarSign, MapPin, Calendar, FileText, TrendingUp, LayoutGrid, Check, UserPlus, Search, X, Loader2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getUserDisplayName, getUserInitials } from "@/lib/utils";
import { formatCurrency } from "@/lib/formatters";

const dashboardBackgroundOptions = [
  { id: "default", name: "Default", value: "bg-background", preview: "bg-slate-100 dark:bg-slate-900" },
  { id: "white", name: "White", value: "bg-white dark:bg-slate-950", preview: "bg-white" },
  { id: "slate", name: "Slate", value: "bg-muted dark:bg-slate-900", preview: "bg-slate-100" },
  { id: "zinc", name: "Zinc", value: "bg-zinc-50 dark:bg-zinc-900", preview: "bg-zinc-100" },
  { id: "stone", name: "Stone", value: "bg-stone-50 dark:bg-stone-900", preview: "bg-stone-100" },
  { id: "gradient-blue", name: "Blue Gradient", value: "bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-blue-950 dark:to-indigo-950", preview: "bg-gradient-to-br from-blue-100 to-indigo-200" },
  { id: "gradient-purple", name: "Purple Gradient", value: "bg-gradient-to-br from-purple-50 to-pink-100 dark:from-purple-950 dark:to-pink-950", preview: "bg-gradient-to-br from-purple-100 to-pink-200" },
  { id: "gradient-green", name: "Green Gradient", value: "bg-gradient-to-br from-green-50 to-emerald-100 dark:from-green-950 dark:to-emerald-950", preview: "bg-gradient-to-br from-green-100 to-emerald-200" },
  { id: "gradient-warm", name: "Warm Gradient", value: "bg-gradient-to-br from-orange-50 to-amber-100 dark:from-orange-950 dark:to-amber-950", preview: "bg-gradient-to-br from-orange-100 to-amber-200" },
  { id: "dots", name: "Subtle Dots", value: "bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] dark:bg-[radial-gradient(#374151_1px,transparent_1px)] [background-size:16px_16px] bg-muted dark:bg-slate-900", preview: "bg-border" },
  { id: "grid", name: "Grid", value: "bg-[linear-gradient(to_right,#f0f0f0_1px,transparent_1px),linear-gradient(to_bottom,#f0f0f0_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#333_1px,transparent_1px),linear-gradient(to_bottom,#333_1px,transparent_1px)] [background-size:24px_24px] bg-white dark:bg-slate-950", preview: "bg-border" },
];
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Project, PROJECT_TYPES, ProjectType, PROJECT_ICONS, FieldOption, Estimate, FieldCategoryWithOptions, Contact, Company } from "@shared/schema";
import { ProjectIcon } from "@/components/ProjectIcon";
import { MORADA_PALETTE_HEXES } from "@/lib/colors";
import AddContactDialog from "@/components/AddContactDialog";
import { SiteLocationEditor } from "@/components/maps/SiteLocationEditor";
import { AddressInput } from "@/components/maps/AddressInput";
import { geocodeAndSaveProject, putSiteLocation, MAPS_CONFIG_KEY, type MapsConfig, type ResolvedAddress } from "@/lib/googleMaps";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import * as LucideIcons from "lucide-react";

export default function ProjectSettings() {
  const { currentProject, setCurrentProject } = useProject();
  const [, setLocation] = useLocation();
  const {
    data: contractMetrics,
    isLoading: contractMetricsLoading,
    isError: contractMetricsError,
  } = useQuery<ContractMetrics>({
    queryKey: ['/api/projects', currentProject?.id, 'contract-metrics'],
    queryFn: () => fetch(`/api/projects/${currentProject!.id}/contract-metrics`, { credentials: 'include' }).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch contract metrics (${r.status})`);
      return r.json();
    }),
    enabled: !!currentProject?.id,
  });
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [isAddingProjectType, setIsAddingProjectType] = useState(false);
  const [newProjectType, setNewProjectType] = useState("");
  const [customProjectTypes, setCustomProjectTypes] = useState<string[]>([]);
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [dashboardBackgroundId, setDashboardBackgroundId] = useState("default");
  
  // Form state for editing project details
  const [formData, setFormData] = useState({
    name: currentProject?.name || "",
    description: currentProject?.description || "",
    jobNumber: currentProject?.jobNumber || "",
    projectType: currentProject?.projectType || "",
    clientId: currentProject?.clientId || null,
    location: currentProject?.location || "",
    projectArea: (currentProject as any)?.projectArea != null ? String((currentProject as any).projectArea) : "",
    projectStatus: currentProject?.projectStatus || null,
    projectSubStatus: currentProject?.projectSubStatus || null,
    clientBudget: currentProject?.clientBudget || null,
    proposedStartDate: currentProject?.proposedStartDate || null,
    proposedEndDate: currentProject?.proposedEndDate || null,
    practicalCompletionDate: currentProject?.practicalCompletionDate || null,
    selectedEstimateId: currentProject?.selectedEstimateId || null,
    color: currentProject?.color || "#A890D4",
    icon: currentProject?.icon || "Building2",
    isActive: currentProject?.isActive ?? true,
    invoicingMethod: currentProject?.invoicingMethod || "progress_payments",
  });

  // Fetch clients for dropdown (from contacts table with contactType="client")
  const { data: allContacts = [] } = useQuery<Contact[]>({
    queryKey: ['/api/contacts'],
  });
  
  // Filter to only show client-type contacts
  const clients = allContacts.filter(contact => contact.contactType === 'client');
  
  // Fetch company name for display
  const { data: company } = useQuery<Company>({
    queryKey: ['/api/companies', currentProject?.companyId],
    enabled: !!currentProject?.companyId,
  });

  // Fetch field categories for project status (hierarchical)
  const { data: fieldCategories = [] } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ['/api/field-categories'],
  });
  
  const projectStatusCategory = fieldCategories.find(cat => cat.key === 'project.status');
  const allFieldOptions = projectStatusCategory?.options || [];

  // Fetch estimates for the current project
  const { data: estimates = [] } = useQuery<Estimate[]>({
    queryKey: ['/api/estimates', currentProject?.id],
    enabled: !!currentProject?.id,
    queryFn: async () => {
      if (!currentProject?.id) return [];
      const result = await apiRequest(`/api/estimates?projectId=${currentProject.id}`, 'GET') as Estimate[];
      return result || [];
    },
  });

  // Business schedule project settings (for milestone/contract dates)
  const { data: bspProjects = [] } = useQuery<any[]>({
    queryKey: ["/api/business-schedule/projects"],
    enabled: !!currentProject?.id,
  });
  const bspProject = (bspProjects as any[]).find((p: any) => p.id === currentProject?.id);

  const { data: projectScheduleItems = [] } = useQuery<any[]>({
    queryKey: ["/api/business-schedule/projects", currentProject?.id, "schedule-items"],
    queryFn: async () => {
      if (!currentProject?.id) return [];
      const res = await fetch(`/api/business-schedule/projects/${currentProject.id}/schedule-items`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: !!currentProject?.id,
  });

  const updateBspMutation = useMutation({
    mutationFn: async (data: Record<string, any>) => {
      if (!currentProject?.id) throw new Error("No project");
      return apiRequest(`/api/business-schedule/projects/${currentProject.id}`, "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/business-schedule/projects"] });
    },
  });

  const { data: teamMembers = [], isLoading: teamLoading } = useQuery<any[]>({
    queryKey: ['/api/projects', currentProject?.id, 'team'],
    queryFn: async () => {
      const response = await fetch(`/api/projects/${currentProject?.id}/team`, { credentials: 'include' });
      if (!response.ok) throw new Error("Failed to fetch team");
      return response.json();
    },
    enabled: !!currentProject?.id,
  });

  const { data: allCompanyUsers = [] } = useQuery<any[]>({
    queryKey: ['/api/users'],
  });

  const [teamSearchQuery, setTeamSearchQuery] = useState("");
  const [isTeamPopoverOpen, setIsTeamPopoverOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);

  const activeCompanyUsers = allCompanyUsers.filter((u: any) => u.isActive !== false);
  const teamMemberIds = teamMembers.map((m: any) => String(m.id));

  const filteredUsersForTeam = activeCompanyUsers.filter((u: any) => {
    if (!teamSearchQuery) return true;
    const search = teamSearchQuery.toLowerCase();
    const name = `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase();
    return name.includes(search) || u.email?.toLowerCase().includes(search);
  });

  const addTeamMemberMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiRequest(`/api/projects/${currentProject?.id}/team/${userId}`, "POST", { accessLevel: "edit" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/projects', currentProject?.id, 'team'] });
      toast({ title: "Team member added" });
    },
    onError: () => {
      toast({ title: "Failed to add team member", variant: "destructive" });
    },
  });

  const removeTeamMemberMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await apiRequest(`/api/projects/${currentProject?.id}/team/${userId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/projects', currentProject?.id, 'team'] });
      toast({ title: "Team member removed" });
    },
    onError: () => {
      toast({ title: "Failed to remove team member", variant: "destructive" });
    },
  });

  const handleToggleTeamMember = (userId: string) => {
    if (teamMemberIds.includes(userId)) {
      removeTeamMemberMutation.mutate(userId);
    } else {
      addTeamMemberMutation.mutate(userId);
    }
  };

  // Filter high-level (phase) and detailed (status) options
  const phaseOptions = useMemo(() => 
    allFieldOptions.filter(opt => !opt.parentId),
    [allFieldOptions]
  );

  const statusOptions = useMemo(() => 
    allFieldOptions.filter(opt => opt.parentId),
    [allFieldOptions]
  );

  // Get the phase for a given status
  const getPhaseForStatus = (statusKey: string | null) => {
    if (!statusKey) return null;
    const status = allFieldOptions.find(opt => opt.key === statusKey);
    if (!status?.parentId) return null;
    const phase = allFieldOptions.find(opt => opt.id === status.parentId);
    return phase?.key || null;
  };

  // Load custom project types from localStorage
  useEffect(() => {
    const saved = localStorage.getItem('customProjectTypes');
    if (saved) {
      try {
        setCustomProjectTypes(JSON.parse(saved));
      } catch (error) {
        console.error('Failed to parse custom project types:', error);
      }
    }
  }, []);

  // Update form when current project changes
  useEffect(() => {
    if (currentProject) {
      setFormData({
        name: currentProject.name,
        description: currentProject.description || "",
        jobNumber: currentProject.jobNumber || "",
        projectType: currentProject.projectType || "",
        clientId: currentProject.clientId || null,
        location: currentProject.location || "",
        projectArea: (currentProject as any).projectArea != null ? String((currentProject as any).projectArea) : "",
        projectStatus: currentProject.projectStatus || null,
        projectSubStatus: currentProject.projectSubStatus || null,
        clientBudget: currentProject.clientBudget || null,
        proposedStartDate: currentProject.proposedStartDate || null,
        proposedEndDate: currentProject.proposedEndDate || null,
        practicalCompletionDate: currentProject.practicalCompletionDate || null,
        selectedEstimateId: currentProject.selectedEstimateId || null,
        color: currentProject.color || "#A890D4",
        icon: currentProject.icon || "Building2",
        isActive: currentProject.isActive,
        invoicingMethod: currentProject.invoicingMethod || "progress_payments",
      });
    }
  }, [currentProject]);

  // Load dashboard background from localStorage
  useEffect(() => {
    if (currentProject?.id) {
      const savedBg = localStorage.getItem(`dashboard-bg-${currentProject.id}`);
      if (savedBg && dashboardBackgroundOptions.find(b => b.id === savedBg)) {
        setDashboardBackgroundId(savedBg);
      } else {
        setDashboardBackgroundId("default");
      }
    }
  }, [currentProject?.id]);

  // Save dashboard background to localStorage
  const saveDashboardBackground = (bgId: string) => {
    if (!currentProject?.id) return;
    setDashboardBackgroundId(bgId);
    localStorage.setItem(`dashboard-bg-${currentProject.id}`, bgId);
    toast({
      title: "Background Updated",
      description: "Dashboard background has been saved.",
    });
  };

  // The suggestion last picked in the address box — it already carries the
  // coordinates, so saving it needs no second lookup.
  const pickedAddress = useRef<ResolvedAddress | null>(null);

  // Update project mutation
  const updateProjectMutation = useMutation({
    mutationFn: async (data: Partial<Project>) => {
      if (!currentProject) throw new Error("No project selected");
      return await apiRequest(`/api/projects/${currentProject.id}`, 'PATCH', data) as Project;
    },
    onSuccess: (updatedProject: Project) => {
      // New or changed address → look it up and drop the site point there.
      // The server keeps a manually placed pin / on-site point regardless.
      const addressChanged = (updatedProject.location || "").trim() !== (currentProject?.location || "").trim();
      const mapsKey = queryClient.getQueryData<MapsConfig>(MAPS_CONFIG_KEY)?.apiKey;
      const picked = pickedAddress.current;
      pickedAddress.current = null;
      const needsPoint = !!updatedProject.location?.trim() && (addressChanged || updatedProject.siteLatitude == null);
      if (needsPoint && picked && picked.lat != null && picked.lng != null && picked.address.trim() === updatedProject.location!.trim()) {
        putSiteLocation(updatedProject.id, { latitude: picked.lat, longitude: picked.lng, source: "geocoded" }).catch((e) =>
          console.warn("[site-location] saving the picked address's point failed", e),
        );
      } else if (mapsKey && needsPoint) {
        geocodeAndSaveProject(mapsKey, updatedProject.id, updatedProject.location!).catch((e) =>
          console.warn("[site-location] geocode after address save failed", e),
        );
      }
      setCurrentProject(updatedProject);
      queryClient.invalidateQueries({ queryKey: ['/api/projects'] });
      queryClient.invalidateQueries({ queryKey: ['/api/projects', currentProject?.id] });
      setIsEditing(false);
      toast({
        title: "Project Updated",
        description: "Project settings have been saved successfully.",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update project settings.",
        variant: "destructive",
      });
    },
  });

  const handleSave = () => {
    const area = formData.projectArea === "" ? null : Number(formData.projectArea);
    updateProjectMutation.mutate({ ...formData, projectArea: area != null && Number.isFinite(area) && area > 0 ? area : null } as any);
  };

  const handleCancel = () => {
    if (currentProject) {
      setFormData({
        name: currentProject.name,
        description: currentProject.description || "",
        jobNumber: currentProject.jobNumber || "",
        projectType: currentProject.projectType || "",
        clientId: currentProject.clientId || null,
        location: currentProject.location || "",
        projectArea: (currentProject as any).projectArea != null ? String((currentProject as any).projectArea) : "",
        projectStatus: currentProject.projectStatus || null,
        projectSubStatus: currentProject.projectSubStatus || null,
        clientBudget: currentProject.clientBudget || null,
        proposedStartDate: currentProject.proposedStartDate || null,
        proposedEndDate: currentProject.proposedEndDate || null,
        practicalCompletionDate: currentProject.practicalCompletionDate || null,
        selectedEstimateId: currentProject.selectedEstimateId || null,
        color: currentProject.color || "#A890D4",
        icon: currentProject.icon || "Building2",
        isActive: currentProject.isActive,
        invoicingMethod: currentProject.invoicingMethod || "progress_payments",
      });
    }
    setIsEditing(false);
  };

  const handleContactCreated = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/contacts'] });
  };

  const handleAddProjectType = () => {
    if (newProjectType.trim() && !allProjectTypes.includes(newProjectType.trim())) {
      const updated = [...customProjectTypes, newProjectType.trim()];
      setCustomProjectTypes(updated);
      localStorage.setItem('customProjectTypes', JSON.stringify(updated));
      setFormData({ ...formData, projectType: newProjectType.trim() });
      setNewProjectType("");
      setIsAddingProjectType(false);
      toast({
        title: "Project Type Added",
        description: `"${newProjectType.trim()}" has been added to your project types.`,
      });
    }
  };

  // Combine built-in and custom project types
  const allProjectTypes = [...PROJECT_TYPES, ...customProjectTypes];

  if (!currentProject) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="pt-6">
            <div className="text-center text-muted-foreground">
              <Settings className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <h3 className="text-lg font-medium mb-2">No Project Selected</h3>
              <p>Please select a project to view and edit its settings.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const colorOptions = MORADA_PALETTE_HEXES;

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Settings className="h-6 w-6" />
            Project Settings
          </h1>
          <p className="text-muted-foreground">
            Manage settings and configuration for "{currentProject.name}"
          </p>
        </div>
        
        {!isEditing ? (
          <Button onClick={() => setIsEditing(true)} data-testid="button-edit-project">
            <Settings className="h-4 w-4 mr-2" />
            Edit Project
          </Button>
        ) : (
          <div className="flex gap-2">
            <Button 
              variant="outline" 
              onClick={handleCancel}
              data-testid="button-cancel-edit"
            >
              Cancel
            </Button>
            <Button 
              onClick={handleSave}
              disabled={updateProjectMutation.isPending}
              data-testid="button-save-project"
            >
              {updateProjectMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              {updateProjectMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        )}
      </div>

      {/* Project Details */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5" />
            Project Details
          </CardTitle>
          <CardDescription>
            Basic project information and client details
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="project-name">Project Name *</Label>
              {isEditing ? (
                <Input
                  id="project-name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  data-testid="input-project-name"
                />
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-project-name">
                  {currentProject.name}
                </div>
              )}
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="job-number">Job number</Label>
              {isEditing ? (
                <Input
                  id="job-number"
                  value={formData.jobNumber}
                  onChange={(e) => setFormData({ ...formData, jobNumber: e.target.value })}
                  placeholder="e.g., 2024-001, SMITH-EXT"
                  data-testid="input-job-number"
                />
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-job-number">
                  {currentProject.jobNumber || "Not set. Documents can't be numbered without one."}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="project-type">Project Type</Label>
              {isEditing ? (
                <Select
                  value={formData.projectType || ""}
                  onValueChange={(value) => {
                    if (value === "__add_new__") {
                      setIsAddingProjectType(true);
                    } else {
                      setFormData({ ...formData, projectType: value });
                    }
                  }}
                >
                  <SelectTrigger data-testid="select-project-type">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    {allProjectTypes.map((type) => (
                      <SelectItem key={type} value={type}>
                        {type}
                      </SelectItem>
                    ))}
                    <SelectItem value="__add_new__" className="text-primary font-medium">
                      <div className="flex items-center gap-2">
                        <Plus className="h-4 w-4" />
                        Add New Type...
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-project-type">
                  {currentProject.projectType || "Not set"}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="client">Client</Label>
              {isEditing ? (
                <Select
                  value={formData.clientId || ""}
                  onValueChange={(value) => {
                    if (value === "__create_new__") {
                      setIsAddContactOpen(true);
                    } else {
                      setFormData({ ...formData, clientId: value });
                    }
                  }}
                >
                  <SelectTrigger data-testid="select-client">
                    <SelectValue placeholder="Select client" />
                  </SelectTrigger>
                  <SelectContent>
                    {clients.map((client) => (
                      <SelectItem key={client.id} value={client.id}>
                        {client.name}{client.company ? ` (${client.company})` : ''}
                      </SelectItem>
                    ))}
                    <SelectItem value="__create_new__" className="text-primary font-medium">
                      <div className="flex items-center gap-2">
                        <Plus className="h-4 w-4" />
                        Create New Client...
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-client">
                  {currentProject.clientId 
                    ? clients.find(c => c.id === currentProject.clientId)?.name || "Unknown client"
                    : "Not set"}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="address"><MapPin className="h-3 w-3 inline mr-1" />Address</Label>
            {isEditing ? (
              <AddressInput
                id="address"
                value={formData.location}
                onChange={(v) => setFormData((f) => ({ ...f, location: v }))}
                onPick={(r) => { pickedAddress.current = r; }}
                placeholder="123 Main St, Sydney NSW 2000"
                data-testid="input-address"
              />
            ) : (
              <div className="p-2 bg-muted rounded-md" data-testid="text-address">
                {currentProject.location || "Not set"}
              </div>
            )}
          </div>

          {/* Saves on its own (PUT /site-location), independent of Edit/Save. */}
          <SiteLocationEditor
            projectId={currentProject.id}
            address={currentProject.location}
            color={currentProject.color}
          />

          <div className="space-y-2">
            <Label htmlFor="project-area">Floor area (m²)</Label>
            {isEditing ? (
              <Input
                id="project-area"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={formData.projectArea}
                onChange={(e) => setFormData({ ...formData, projectArea: e.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1") })}
                placeholder="e.g. 245"
                data-testid="input-project-area"
              />
            ) : (
              <div className="p-2 bg-muted rounded-md" data-testid="text-project-area">
                {(currentProject as any).projectArea ? `${(currentProject as any).projectArea} m²` : "Not set"}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">Used for price and cost per m² in the project figures.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description</Label>
            {isEditing ? (
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Project description..."
                rows={3}
                data-testid="input-description"
              />
            ) : (
              <div className="p-2 bg-muted rounded-md min-h-[80px]" data-testid="text-description">
                {currentProject.description || "No description"}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Project Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5" />
            Project Status
          </CardTitle>
          <CardDescription>
            Track project lifecycle and progress stage
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="project-sub-status">Status</Label>
              {isEditing ? (
                <Select
                  value={formData.projectSubStatus || ""}
                  onValueChange={(value) => {
                    // Auto-set phase based on selected status
                    const phaseKey = getPhaseForStatus(value);
                    setFormData({ ...formData, projectSubStatus: value, projectStatus: phaseKey });
                  }}
                >
                  <SelectTrigger data-testid="select-project-status">
                    <SelectValue placeholder="Select status" />
                  </SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((status) => (
                      <SelectItem key={status.id} value={status.key}>
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full" style={{ backgroundColor: status.color || '#gray' }} />
                          {status.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-project-status">
                  {allFieldOptions.find(s => s.key === currentProject.projectSubStatus)?.name || "Not set"}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="project-phase">Phase (auto-set)</Label>
              <div className="p-2 bg-muted rounded-md text-muted-foreground" data-testid="text-project-phase">
                {formData.projectStatus 
                  ? phaseOptions.find(s => s.key === formData.projectStatus)?.name || "Not set"
                  : "Not set"}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Project Numbers */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            Project Numbers
          </CardTitle>
          <CardDescription>
            Contract values for this project, from the contract estimate and approved variations
          </CardDescription>
        </CardHeader>
        <CardContent>
          {contractMetricsLoading ? (
            <div className="text-sm text-muted-foreground" data-testid="text-project-numbers-loading">
              Loading contract numbers…
            </div>
          ) : contractMetricsError || !contractMetrics ? (
            <div className="text-sm text-destructive" data-testid="text-project-numbers-error">
              Failed to load contract numbers. Try refreshing the page.
            </div>
          ) : !(contractMetrics as any).contractEstimateId && !(currentProject as any).contractedAt ? (
            <div className="text-sm text-muted-foreground" data-testid="text-project-numbers-empty">
              No contract yet. Finalise an estimate as the contract to see contract numbers.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Metric</TableHead>
                  <TableHead className="text-right">Ex GST</TableHead>
                  <TableHead className="text-right">Inc GST</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow data-testid="row-contract-original">
                  <TableCell className="font-medium">Contract Price</TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="text-contract-ex-gst">
                    {formatCurrency(contractMetrics.originalContractPriceExGstCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="text-contract-inc-gst">
                    {formatCurrency(contractMetrics.originalContractPriceIncGstCents)}
                  </TableCell>
                </TableRow>
                <TableRow data-testid="row-contract-variations">
                  <TableCell className="font-medium">Approved Variations</TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="text-variations-ex-gst">
                    {formatCurrency(contractMetrics.approvedVariationsExGstCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="text-variations-inc-gst">
                    {formatCurrency(contractMetrics.approvedVariationsIncGstCents)}
                  </TableCell>
                </TableRow>
                <TableRow data-testid="row-contract-revised">
                  <TableCell className="font-semibold">Revised Contract</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold" data-testid="text-revised-ex-gst">
                    {formatCurrency(contractMetrics.revisedContractPriceExGstCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold" data-testid="text-revised-inc-gst">
                    {formatCurrency(contractMetrics.revisedContractPriceIncGstCents)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Timeline & Budget */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Timeline & Budget
          </CardTitle>
          <CardDescription>
            Project schedule and client budget information
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="proposed-start">Proposed Start Date</Label>
              {isEditing ? (
                <Input
                  id="proposed-start"
                  type="date"
                  value={formData.proposedStartDate || ""}
                  onChange={(e) => setFormData({ ...formData, proposedStartDate: e.target.value })}
                  data-testid="input-proposed-start"
                />
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-proposed-start">
                  {currentProject.proposedStartDate 
                    ? new Date(currentProject.proposedStartDate).toLocaleDateString()
                    : "Not set"}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="proposed-end">Proposed End Date</Label>
              {isEditing ? (
                <Input
                  id="proposed-end"
                  type="date"
                  value={formData.proposedEndDate || ""}
                  onChange={(e) => setFormData({ ...formData, proposedEndDate: e.target.value })}
                  data-testid="input-proposed-end"
                />
              ) : (
                <div className="p-2 bg-muted rounded-md" data-testid="text-proposed-end">
                  {currentProject.proposedEndDate 
                    ? new Date(currentProject.proposedEndDate).toLocaleDateString()
                    : "Not set"}
                </div>
              )}
            </div>
          </div>

          {/*
            Practical completion is the date the rest of the business hangs off —
            HBCF open-job exposure stops there, and the warranty and defects
            liability periods start there — so it is set here rather than being
            inferred from the programme, which keeps predicting an end after the
            job is finished.
          */}
          <div className="space-y-2">
            <Label htmlFor="practical-completion">Practical Completion</Label>
            {isEditing ? (
              <Input
                id="practical-completion"
                type="date"
                value={formData.practicalCompletionDate || ""}
                onChange={(e) => setFormData({ ...formData, practicalCompletionDate: e.target.value || null })}
                data-testid="input-practical-completion"
              />
            ) : (
              <div className="p-2 bg-muted rounded-md" data-testid="text-practical-completion">
                {currentProject.practicalCompletionDate
                  ? new Date(currentProject.practicalCompletionDate).toLocaleDateString()
                  : "Not reached"}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Leave empty until the job is actually complete. Ends the job's HBCF
              open-job exposure and starts the warranty period.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="client-budget">Client Budget</Label>
            {isEditing ? (
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                <Input
                  id="client-budget"
                  type="number"
                  className="pl-7"
                  value={formData.clientBudget ? formData.clientBudget / 100 : ""}
                  onChange={(e) => setFormData({ ...formData, clientBudget: e.target.value ? Math.round(parseFloat(e.target.value) * 100) : null })}
                  placeholder="0.00"
                  step="0.01"
                  data-testid="input-client-budget"
                />
              </div>
            ) : (
              <div className="p-2 bg-muted rounded-md" data-testid="text-client-budget">
                {currentProject.clientBudget 
                  ? `$${(currentProject.clientBudget / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : "Not set"}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Schedule Milestones */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Schedule Milestones
          </CardTitle>
          <CardDescription>
            Contract dates and schedule item milestones shown as vertical lines on the Gantt
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Contract Dates */}
          <div>
            <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">Contract Dates</div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-sm">Contract Start</Label>
                <div className="flex gap-1.5">
                  <Input
                    type="date"
                    className="h-9 text-sm"
                    value={bspProject?.contractStartDate ? new Date(bspProject.contractStartDate).toISOString().split("T")[0] : ""}
                    onChange={(e) => updateBspMutation.mutate({ contractStartDate: e.target.value || null })}
                  />
                  {bspProject?.contractStartDate && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={() => updateBspMutation.mutate({ contractStartDate: null })}
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-sm">Contract End</Label>
                <div className="flex gap-1.5">
                  <Input
                    type="date"
                    className="h-9 text-sm"
                    value={bspProject?.contractEndDate ? new Date(bspProject.contractEndDate).toISOString().split("T")[0] : ""}
                    onChange={(e) => updateBspMutation.mutate({ contractEndDate: e.target.value || null })}
                  />
                  {bspProject?.contractEndDate && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={() => updateBspMutation.mutate({ contractEndDate: null })}
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Schedule Item Milestones */}
          <div>
            <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Schedule Item Milestones</div>
            <p className="text-xs text-muted-foreground mb-3">
              Select schedule items to mark the build start and end. Useful when pre-construction or planning items exist before the actual build begins.
            </p>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-sm">Build Start Item</Label>
                <div className="flex gap-1.5">
                  <Select
                    value={bspProject?.milestoneStartItemId || "_none"}
                    onValueChange={(v) => updateBspMutation.mutate({ milestoneStartItemId: v === "_none" ? null : v })}
                  >
                    <SelectTrigger className="h-9 text-sm">
                      <SelectValue placeholder="Select item..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_none">None</SelectItem>
                      {(projectScheduleItems as any[]).filter((item: any) => item.startDate).map((item: any) => (
                        <SelectItem key={item.id} value={item.id}>
                          <span className="truncate">{item.name}</span>
                          <span className="ml-1 text-muted-foreground text-data">
                            {new Date(item.startDate).toLocaleDateString()}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {bspProject?.milestoneStartItemId && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={() => updateBspMutation.mutate({ milestoneStartItemId: null })}
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-sm">Build End Item</Label>
                <div className="flex gap-1.5">
                  <Select
                    value={bspProject?.milestoneEndItemId || "_none"}
                    onValueChange={(v) => updateBspMutation.mutate({ milestoneEndItemId: v === "_none" ? null : v })}
                  >
                    <SelectTrigger className="h-9 text-sm">
                      <SelectValue placeholder="Select item..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_none">None</SelectItem>
                      {(projectScheduleItems as any[]).filter((item: any) => item.endDate).map((item: any) => (
                        <SelectItem key={item.id} value={item.id}>
                          <span className="truncate">{item.name}</span>
                          <span className="ml-1 text-muted-foreground text-data">
                            {new Date(item.endDate).toLocaleDateString()}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {bspProject?.milestoneEndItemId && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 shrink-0"
                      onClick={() => updateBspMutation.mutate({ milestoneEndItemId: null })}
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Contract */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5" />
            Contract
          </CardTitle>
          <CardDescription>
            Contract details and estimate selection
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="contract-cost">Contract Price (from approved estimate)</Label>
              <div className="p-2 bg-muted rounded-md flex items-center justify-between gap-2" data-testid="text-contract-cost">
                <div className="flex flex-col">
                  {!currentProject.selectedEstimateId ? (
                    <span>No contract estimate selected</span>
                  ) : contractMetrics ? (
                    <>
                      <span className="font-medium tabular-nums">
                        {`$${(contractMetrics.originalContractPriceIncGstCents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} <span className="text-xs font-normal text-muted-foreground">inc GST</span>
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {`$${(contractMetrics.originalContractPriceExGstCents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ex GST`}
                      </span>
                    </>
                  ) : (
                    <span>—</span>
                  )}
                </div>
                {currentProject.selectedEstimateId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => setLocation(`/projects/${currentProject.id}/estimates/${currentProject.selectedEstimateId}`)}
                    data-testid="link-view-contract-estimate"
                  >
                    View contract estimate
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="selected-estimate">Selected Estimate</Label>
              {/* Read-only. The contract estimate is set from the Estimates page
                  via Approve / Mark as Contract, never changed directly here —
                  the project API also ignores selectedEstimateId on update. */}
              <div className="p-2 bg-muted rounded-md" data-testid="text-selected-estimate">
                {currentProject.selectedEstimateId && estimates.find(e => e.id === currentProject.selectedEstimateId)
                  ? estimates.find(e => e.id === currentProject.selectedEstimateId)?.name || "Unknown estimate"
                  : "Not set"}
              </div>
              <p className="text-xs text-muted-foreground">
                Set this by approving an estimate on the Estimates page.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Invoicing Method */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            Invoicing Method
          </CardTitle>
          <CardDescription>
            Choose how you want to invoice for this project
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-4">
            {isEditing ? (
              <RadioGroup
                value={formData.invoicingMethod}
                onValueChange={(value) => setFormData({ ...formData, invoicingMethod: value })}
                className="space-y-4"
              >
                <div className="flex items-start space-x-3">
                  <RadioGroupItem 
                    value="progress_payments" 
                    id="progress_payments"
                    data-testid="radio-progress-payments"
                  />
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="progress_payments" className="font-medium cursor-pointer">
                      Progress Payments
                    </Label>
                    <p className="text-sm text-muted-foreground">
                      Invoice based on contract price, variations, and allowances
                    </p>
                  </div>
                </div>
                <div className="flex items-start space-x-3">
                  <RadioGroupItem 
                    value="cost_plus" 
                    id="cost_plus"
                    data-testid="radio-cost-plus"
                  />
                  <div className="flex-1 space-y-1">
                    <Label htmlFor="cost_plus" className="font-medium cursor-pointer">
                      Cost Plus
                    </Label>
                    <p className="text-sm text-muted-foreground">
                      Invoice based on actual costs (bills, timesheets) plus builder's margin
                    </p>
                  </div>
                </div>
              </RadioGroup>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" data-testid="badge-invoicing-method">
                    {currentProject.invoicingMethod === "progress_payments" ? "Progress Payments" : "Cost Plus"}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground" data-testid="text-invoicing-description">
                  {currentProject.invoicingMethod === "progress_payments"
                    ? "Invoice based on contract price, variations, and allowances"
                    : "Invoice based on actual costs (bills, timesheets) plus builder's margin"}
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Project Appearance */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Palette className="h-5 w-5" />
            Appearance
          </CardTitle>
          <CardDescription>
            Customize the visual appearance of this project
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Project Color</Label>
            {isEditing ? (
              <div className="flex flex-wrap gap-2">
                {colorOptions.map((color) => (
                  <button
                    key={color}
                    className={`w-8 h-8 rounded-md border-2 ${
                      formData.color === color ? 'border-foreground' : 'border-border'
                    }`}
                    style={{ backgroundColor: color }}
                    onClick={() => setFormData({ ...formData, color })}
                    data-testid={`button-color-${color}`}
                  />
                ))}
                <Input
                  type="color"
                  value={formData.color}
                  onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                  className="w-16 h-8 p-1"
                  data-testid="input-custom-color"
                />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div
                  className="w-6 h-6 rounded-md border border-border"
                  style={{ backgroundColor: currentProject.color || "hsl(var(--primary))" }}
                  data-testid="color-preview"
                />
                <span className="text-sm font-mono" data-testid="text-project-color">
                  {currentProject.color || "#A890D4"}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <Label>Project Icon</Label>
            {isEditing ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3 p-3 bg-muted rounded-md">
                  <ProjectIcon icon={formData.icon} color={formData.color} className="w-8 h-8" />
                  <div className="text-sm">
                    <div className="font-medium">Preview</div>
                    <div className="text-muted-foreground">
                      {PROJECT_ICONS.find(i => i.name === formData.icon)?.label || "Icon"}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-6 gap-2">
                  {PROJECT_ICONS.map((iconOption) => {
                    const IconComponent = (LucideIcons as any)[iconOption.name];
                    return (
                      <button
                        key={iconOption.name}
                        className={`p-3 rounded-md border-2 hover-elevate active-elevate-2 ${
                          formData.icon === iconOption.name ? 'border-foreground' : 'border-border'
                        }`}
                        onClick={() => setFormData({ ...formData, icon: iconOption.name })}
                        title={iconOption.label}
                        data-testid={`button-icon-${iconOption.name}`}
                      >
                        {IconComponent && (
                          <IconComponent 
                            className="w-6 h-6 mx-auto" 
                            style={{ color: formData.color }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3 p-3 bg-muted rounded-md">
                <ProjectIcon 
                  icon={currentProject.icon} 
                  color={currentProject.color} 
                  className="w-6 h-6" 
                />
                <span className="text-sm" data-testid="text-project-icon">
                  {PROJECT_ICONS.find(i => i.name === currentProject.icon)?.label || "Building"}
                </span>
              </div>
            )}
          </div>

          <Separator className="my-4" />

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <LayoutGrid className="h-4 w-4" />
              <Label>Dashboard Background</Label>
            </div>
            <p className="text-sm text-muted-foreground mb-3">
              Customize the background style for this project's dashboard
            </p>
            {isEditing ? (
              <div className="grid grid-cols-4 gap-2">
                {dashboardBackgroundOptions.map((bg) => (
                  <button
                    key={bg.id}
                    className={`relative p-2 rounded-md border-2 hover-elevate active-elevate-2 transition-all ${
                      dashboardBackgroundId === bg.id 
                        ? 'border-primary ring-1 ring-primary/20' 
                        : 'border-border'
                    }`}
                    onClick={() => saveDashboardBackground(bg.id)}
                    data-testid={`button-bg-${bg.id}`}
                  >
                    <div 
                      className={`h-10 rounded ${bg.preview} border border-border/50`}
                    />
                    <span className="text-xs mt-1 block text-center truncate">{bg.name}</span>
                    {dashboardBackgroundId === bg.id && (
                      <div className="absolute top-1 right-1 bg-primary text-primary-foreground rounded-full p-0.5">
                        <Check className="h-2.5 w-2.5" />
                      </div>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              (() => {
                const currentBg = dashboardBackgroundOptions.find(b => b.id === dashboardBackgroundId) || dashboardBackgroundOptions[0];
                return (
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-12 h-8 rounded ${currentBg.preview} border border-border`}
                      data-testid="dashboard-bg-preview"
                    />
                    <span className="text-sm" data-testid="text-dashboard-background">
                      {currentBg.name}
                    </span>
                  </div>
                );
              })()
            )}
          </div>
        </CardContent>
      </Card>

      {/* Project Status */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Archive className="h-5 w-5" />
            Project Status
          </CardTitle>
          <CardDescription>
            Manage project status and type settings
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <Label>Active Status</Label>
              <p className="text-sm text-muted-foreground">
                Whether this project is currently active and visible
              </p>
            </div>
            {isEditing ? (
              <Switch
                checked={formData.isActive}
                onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
                data-testid="switch-is-active"
              />
            ) : (
              <Badge variant={currentProject.isActive ? "default" : "secondary"} data-testid="badge-is-active">
                {currentProject.isActive ? "Active" : "Inactive"}
              </Badge>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Project Details */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Project Details
          </CardTitle>
          <CardDescription>
            Additional project information and metadata
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Created Date</Label>
              <div className="p-2 bg-muted rounded-md text-sm" data-testid="text-created-date">
                {new Date(currentProject.createdAt).toLocaleDateString()}
              </div>
            </div>
            
            <div className="space-y-2">
              <Label>Last Updated</Label>
              <div className="p-2 bg-muted rounded-md text-sm" data-testid="text-updated-date">
                {new Date(currentProject.updatedAt).toLocaleDateString()}
              </div>
            </div>
          </div>

          {currentProject.companyId && (
            <div className="space-y-2">
              <Label>Company</Label>
              <div className="p-2 bg-muted rounded-md text-sm" data-testid="text-company-name">
                {company?.name || company?.nickname || currentProject.companyId}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Team Members */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Team Members
              </CardTitle>
              <CardDescription>
                Users assigned to this project ({teamMembers.length})
              </CardDescription>
            </div>
            <Popover open={isTeamPopoverOpen} onOpenChange={setIsTeamPopoverOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <UserPlus className="h-4 w-4 mr-1.5" />
                  Add Members
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-80 p-0" align="end">
                <div className="p-3 border-b">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search users..."
                      value={teamSearchQuery}
                      onChange={(e) => setTeamSearchQuery(e.target.value)}
                      className="pl-8 h-8 text-sm"
                    />
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto p-1">
                  {filteredUsersForTeam.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">
                      No users found
                    </p>
                  ) : (
                    filteredUsersForTeam.map((user: any) => {
                      const isAssigned = teamMemberIds.includes(String(user.id));
                      return (
                        <label
                          key={user.id}
                          className="flex items-center gap-2.5 px-2.5 py-2 rounded-md cursor-pointer hover-elevate"
                        >
                          <Checkbox
                            checked={isAssigned}
                            onCheckedChange={() => handleToggleTeamMember(String(user.id))}
                            disabled={addTeamMemberMutation.isPending || removeTeamMemberMutation.isPending}
                          />
                          <Avatar className="h-6 w-6">
                            <AvatarFallback className="text-data bg-primary/10 text-primary">
                              {getUserInitials(user)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium truncate">
                              {getUserDisplayName(user)}
                            </div>
                            <div className="text-xs text-muted-foreground truncate">
                              {user.role?.name || "No Role"}
                            </div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </CardHeader>
        <CardContent>
          {teamLoading ? (
            <p className="text-sm text-muted-foreground text-center py-8">Loading team members...</p>
          ) : teamMembers.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              No team members assigned to this project yet
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teamMembers.map((member: any) => (
                  <TableRow key={member.id}>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <Avatar className="h-7 w-7">
                          <AvatarFallback className="text-xs bg-primary/10 text-primary">
                            {getUserInitials(member)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{getUserDisplayName(member)}</div>
                          <div className="text-xs text-muted-foreground truncate">{member.email}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">
                        {member.role?.name || "No Role"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => {
                          setConfirmAction({
                            title: `Remove ${getUserDisplayName(member)} from this project?`,
                            description: "They will no longer have access to this project.",
                            confirmLabel: "Remove",
                            destructive: true,
                            run: () => removeTeamMemberMutation.mutate(String(member.id)),
                          });
                        }}
                        disabled={removeTeamMemberMutation.isPending}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Xero Integration */}
      <XeroProjectMapping project={currentProject} />

      {/* Danger Zone */}
      <Card className="border-destructive">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            Danger Zone
          </CardTitle>
          <CardDescription>
            Irreversible actions that affect this project
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-4 border rounded-md">
            <div className="space-y-1">
              <Label className="text-base font-semibold">Archive Project</Label>
              <p className="text-sm text-muted-foreground">
                Archive this project to hide it from lists. You can restore it later.
              </p>
            </div>
            <ArchiveProjectButton project={currentProject} />
          </div>

          <div className="flex items-center justify-between p-4 border border-destructive rounded-md">
            <div className="space-y-1">
              <Label className="text-base font-semibold text-destructive">Delete Project</Label>
              <p className="text-sm text-muted-foreground">
                Permanently delete this project and all its data. This cannot be undone.
              </p>
            </div>
            <DeleteProjectButton project={currentProject} />
          </div>
        </CardContent>
      </Card>

      {/* Add New Project Type Dialog */}
      <Dialog open={isAddingProjectType} onOpenChange={setIsAddingProjectType}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add New Project Type</DialogTitle>
            <DialogDescription>
              Create a custom project type that you can use for this and future projects.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-project-type">Project Type Name</Label>
              <Input
                id="new-project-type"
                value={newProjectType}
                onChange={(e) => setNewProjectType(e.target.value)}
                placeholder="e.g., Pool Installation, Deck Construction"
                data-testid="input-new-project-type"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setIsAddingProjectType(false);
                setNewProjectType("");
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleAddProjectType}
              disabled={!newProjectType.trim() || allProjectTypes.includes(newProjectType.trim())}
              data-testid="button-add-project-type"
            >
              Add Type
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Contact Dialog */}
      <AddContactDialog 
        open={isAddContactOpen}
        onOpenChange={(open) => {
          setIsAddContactOpen(open);
          if (!open) {
            handleContactCreated();
          }
        }}
        defaultContactType="client"
      />

      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => {
          if (!o) setConfirmAction(null);
        }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => {
          confirmAction?.run();
          setConfirmAction(null);
        }}
      />
    </div>
  );
}

// Archive Project Button Component
function ArchiveProjectButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const { setCurrentProject } = useProject();
  const [, navigate] = useLocation();

  const archiveMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/projects/${project.id}`, 'PATCH', {
        isArchived: true
      });
    },
    onSuccess: () => {
      // Clear the current project immediately
      setCurrentProject(null);
      setOpen(false);
      
      // Navigate to dashboard immediately
      navigate('/');
      
      // Then invalidate and show toast
      queryClient.invalidateQueries({ queryKey: ['/api/projects'] });
      toast({
        title: "Project Archived",
        description: `${project.name} has been archived.`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to archive project.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" data-testid="button-archive-project">
          <Archive className="h-4 w-4 mr-2" />
          Archive
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive Project?</DialogTitle>
          <DialogDescription>
            This will hide "{project.name}" from your project lists and sidebar. You can restore it later from the Archived Projects page.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => archiveMutation.mutate()}
            disabled={archiveMutation.isPending}
            data-testid="button-confirm-archive"
          >
            {archiveMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Archiving...</>) : "Archive Project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Delete Project Button Component
function XeroProjectMapping({ project }: { project: Project }) {
  const { toast } = useToast();
  const [selectedOptionId, setSelectedOptionId] = useState<string>(
    (project as any).xeroTrackingOptionId || ""
  );

  const { data: xeroStatus } = useQuery<any>({
    queryKey: ["/api/xero/status"],
  });

  const { data: xeroTrackingCategories } = useQuery<any[]>({
    queryKey: ["/api/xero/tracking-categories"],
    enabled: !!xeroStatus?.connected,
  });

  useEffect(() => {
    setSelectedOptionId((project as any).xeroTrackingOptionId || "");
  }, [project]);

  const tc2Id = xeroStatus?.trackingCategory2Id;
  const tc2Category = xeroTrackingCategories?.find(
    (tc: any) => tc.trackingCategoryId === tc2Id
  );
  const trackingOptions = tc2Category?.options || [];

  const saveMapping = useMutation({
    mutationFn: async () => {
      const effectiveId = selectedOptionId === "__none__" ? "" : selectedOptionId;
      const selectedOption = trackingOptions.find(
        (opt: any) => opt.trackingOptionId === effectiveId
      );
      return await apiRequest(`/api/projects/${project.id}`, "PATCH", {
        xeroTrackingOptionId: effectiveId || null,
        xeroTrackingOptionName: selectedOption?.name || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", project.id] });
      toast({ title: "Xero mapping saved" });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to save Xero mapping",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  if (!xeroStatus?.connected || !tc2Id) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Settings className="h-5 w-5" />
          Xero Integration
        </CardTitle>
        <CardDescription>
          Map this project to a tracking option in Xero
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label>Xero Tracking Option (TC2 - Jobs)</Label>
          <Select
            value={selectedOptionId}
            onValueChange={setSelectedOptionId}
          >
            <SelectTrigger>
              <SelectValue placeholder="Not linked" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Not linked</SelectItem>
              {trackingOptions.map((opt: any) => (
                <SelectItem key={opt.trackingOptionId} value={opt.trackingOptionId}>
                  {opt.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Link this project to an existing Xero tracking option. If unlinked, Morada will match by project name when pushing; if nothing matches, bills push without job tracking and show a warning.
          </p>
        </div>
        <Button
          onClick={() => saveMapping.mutate()}
          disabled={saveMapping.isPending}
        >
          {saveMapping.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save Xero Mapping"}
        </Button>
      </CardContent>
    </Card>
  );
}

function DeleteProjectButton({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const { toast } = useToast();
  const { setCurrentProject } = useProject();
  const [, navigate] = useLocation();

  const deleteMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest(`/api/projects/${project.id}`, 'DELETE');
    },
    onSuccess: () => {
      // Clear the current project immediately
      setCurrentProject(null);
      setOpen(false);
      
      // Navigate to dashboard immediately
      navigate('/');
      
      // Then invalidate and show toast
      queryClient.invalidateQueries({ queryKey: ['/api/projects'] });
      toast({
        title: "Project Deleted",
        description: `${project.name} has been permanently deleted.`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete project.",
        variant: "destructive",
      });
    },
  });

  const isConfirmValid = confirmText === project.name;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="destructive" data-testid="button-delete-project">
          <Trash2 className="h-4 w-4 mr-2" />
          Delete
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Project?</DialogTitle>
          <DialogDescription>
            This will permanently delete "{project.name}" and all its data including tasks, notes, estimates, bills, and more. This action cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="confirm-delete">
              Type <span className="font-semibold">{project.name}</span> to confirm
            </Label>
            <Input
              id="confirm-delete"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={project.name}
              data-testid="input-confirm-delete"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => {
            setOpen(false);
            setConfirmText("");
          }}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => deleteMutation.mutate()}
            disabled={!isConfirmValid || deleteMutation.isPending}
            data-testid="button-confirm-delete"
          >
            {deleteMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Deleting...</>) : "Delete Project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
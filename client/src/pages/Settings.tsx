import { MORADA_PALETTE_HEXES } from '@/lib/colors';
import { LibraryPropertiesManager } from "@/components/library/LibraryProperties";
import { BookOpen, Calculator } from "lucide-react";
import { VariationRemindersSettings } from "@/components/variations/VariationRemindersSettings";
import { NotificationSettings } from "@/components/NotificationSettings";
import { ArrivingOnSiteSettings } from "@/components/settings/ArrivingOnSiteSettings";
import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LineItemTable } from "@/components/LineItemTable";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { BillingSection } from "@/components/billing/BillingSection";
import { PageHeader } from "@/components/PageHeader";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  Building2,
  Settings as SettingsIcon,
  Users,
  Briefcase,
  Plug,
  Globe,
  FileText,
  Shield,
  Calendar,
  Database,
  Mail,
  Layout,
  User,
  Phone,
  MapPin,
  Upload,
  Save,
  X,
  Sliders,
  Plus,
  Edit,
  Trash2,
  StickyNote,
  CheckSquare,
  Type,
  List,
  GripVertical,
  Bell,
  HardDrive,
  ExternalLink,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Receipt,
  FileCheck,
  ClipboardList,
  Folder,
  MoreHorizontal,
  Clock,
  Copy,
  CreditCard,
  Link,
  Loader2,
} from "lucide-react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import {
  CSS,
} from '@dnd-kit/utilities';
import { z } from "zod";
import type { CompanySettings, CustomFieldDef, InsertCustomFieldDef, FieldCategoryWithOptions, FieldOption } from "@shared/schema";
import { insertCustomFieldDefSchema } from "@shared/schema";
import { FALLBACK_SALES_TAX_RATES } from "@shared/xeroSalesTax";
import { BudgetSettingsSection } from "@/components/settings/BudgetSettingsSection";

// Company Settings categories - organized to match sidebar and BuildPro workflow
const SETTINGS_CATEGORIES = [
  // General section
  {
    id: "branding",
    label: "General",
    icon: Building2,
    description: "Company information, logo, and branding",
    group: "general"
  },
  {
    id: "system-configuration", 
    label: "System Configuration",
    icon: SettingsIcon,
    description: "Date formats, language, and system preferences",
    group: "general",
    navigateTo: "/system-configuration"
  },
  {
    id: "roles-permissions",
    label: "Roles & Permissions", 
    icon: Shield,
    description: "User roles and permission management",
    group: "general",
    navigateTo: "/roles-permissions"
  },
  {
    // Your own notification settings, not the company's — but this is where
    // people come looking for settings, and the only other way in was a gear
    // tucked inside the notification bell.
    id: "my-notifications",
    label: "My Notifications",
    icon: Bell,
    description: "Choose which notifications you get, and which also email you",
    group: "general",
    opensNotificationSettings: true,
  },
  // Field Settings section - matches sidebar order
  {
    id: "field-settings",
    label: "Field Settings",
    icon: Sliders,
    description: "Manage project statuses, task options, and custom fields",
    group: "fields",
    navigateTo: "/field-settings"
  },
  // Timesheet section
  {
    id: "timesheet-settings",
    label: "Timesheet Settings",
    icon: Clock,
    description: "Clock-in reminders, rounding, and default break durations",
    group: "general"
  },
  {
    id: "arriving-on-site",
    label: "Arriving on Site",
    icon: MapPin,
    description: "Phone prompts to clock in when someone arrives at a job site",
    group: "general"
  },
  // Schedule section
  {
    id: "schedule-settings",
    label: "Schedule Settings",
    icon: Calendar,
    description: "Working days, hours, holidays, and calendar defaults",
    group: "schedule"
  },
  {
    id: "budget",
    label: "Budget",
    icon: Calculator,
    description: "Labour cost roles and rates for the project Forecast",
    group: "defaults"
  },
  // Default Values section
  {
    id: "default-values",
    label: "Default Values",
    icon: Database,
    description: "Markup percentages, payment terms, tax rates, and units",
    group: "defaults"
  },
  // Templates section
  {
    id: "terms-conditions",
    label: "Terms & Conditions",
    icon: FileText,
    description: "Contract templates for invoices, quotes, and documents",
    group: "templates"
  },
  {
    id: "layout-templates",
    label: "Layout Templates",
    icon: Layout,
    description: "PDF and email templates for proposals and reports",
    group: "templates"
  },
  {
    id: "library",
    label: "Library",
    icon: BookOpen,
    description: "Properties you can give Library documents",
    group: "templates"
  },
  {
    id: "variation-reminders",
    label: "Variation Reminders",
    icon: Bell,
    description: "Chase clients who haven't signed a variation",
    group: "templates"
  },
  {
    id: "email-messages",
    label: "Email Templates",
    icon: Mail,
    description: "Customize email templates and messaging",
    group: "templates"
  },
  // Integrations section
  {
    id: "integrations",
    label: "Integrations",
    icon: Plug,
    description: "Connect Google Drive, Xero, and other services",
    group: "integrations"
  },
  // Documents section
  {
    id: "license-insurance",
    label: "License & Insurance",
    icon: FileText,
    description: "Upload and manage business documents",
    group: "documents"
  },
  // Activity section
  {
    id: "activity",
    label: "Activity Feed",
    icon: Bell,
    description: "Control which items appear in the activity feed",
    group: "activity"
  },
  // Billing section
  {
    id: "billing",
    label: "Plan & Billing",
    icon: CreditCard,
    description: "View your plan, usage, and manage your subscription",
    group: "billing"
  },
  // Maintenance section
  {
    id: "maintenance",
    label: "Data Maintenance",
    icon: Database,
    description: "Fix data issues and run maintenance tasks",
    group: "maintenance"
  }
];

// Company info form schema
const companyInfoSchema = z.object({
  companyName: z.string().min(1, "Company name is required"),
  nickname: z.string().optional(),
  email: z.string().email("Invalid email address").optional().or(z.literal("")),
  phone: z.string().optional(),
  website: z.string().url("Invalid website URL").optional().or(z.literal("")),
  address: z.string().optional(),
  taxRate: z.coerce.number().min(0).max(100).default(10),
  defaultBuilderMarginPercent: z.coerce.number().min(0).max(100).default(0),
  // Blank = no default (null), so new variations start blank as before.
  defaultVariationMarkupPercent: z.preprocess(
    (v) => (v === "" || v === undefined || v === null || Number.isNaN(v) ? null : Number(v)),
    z.number().min(0).max(100).nullable(),
  ),
  weekStartDay: z.coerce.number().min(0).max(1).default(1),
  standardWorkStart: z.string().optional(),
  standardWorkEnd: z.string().optional(),
  timesheetReminderEnabled: z.boolean().default(true),
  timesheetReminderThresholdHours: z.coerce.number().min(1).max(24).default(10),
  timesheetAutoRound: z.boolean().default(false),
  timesheetDefaultBreak: z.coerce.number().min(0).max(4).default(0),
  brandColor: z.string().optional(),
  brandSecondaryColor: z.string().optional(),
  facebook: z.string().optional(),
  linkedin: z.string().optional(), 
  twitter: z.string().optional(),
  instagram: z.string().optional(),
  googleMyBusiness: z.string().optional(),
  yelp: z.string().optional()
});

export default function Settings() {
  const [, navigate] = useLocation();
  const urlParams = new URLSearchParams(window.location.search);
  const tabParam = urlParams.get("tab");
  const [activeSection, setActiveSection] = useState(tabParam || "branding");
  const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [documentStyle, setDocumentStyle] = useState<"style1" | "style2">("style1");
  const { toast } = useToast();

  // ── Company logo ────────────────────────────────────────────────────────
  // The card below used to be a mockup: a `disabled` button, no file input and
  // static "Drag and drop" text. Everything here is the missing half.
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoDragging, setLogoDragging] = useState(false);

  const LOGO_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  const LOGO_MAX_BYTES = 2 * 1024 * 1024;

  const uploadLogo = async (file: File) => {
    // Checked here as well as on the server so the common mistakes get an
    // instant answer rather than a round trip.
    if (!LOGO_TYPES.includes(file.type)) {
      toast({
        title: "Unsupported file",
        description: "Use a JPEG, PNG, GIF or WebP image.",
        variant: "destructive",
      });
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      toast({
        title: "File too large",
        description: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 2 MB.`,
        variant: "destructive",
      });
      return;
    }

    setLogoUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      // Not apiRequest: it sets a JSON content-type, and multipart needs the
      // browser to set its own boundary.
      const res = await fetch("/api/company-settings/logo", {
        method: "POST",
        body,
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Upload failed");
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Logo updated", description: "It will appear on your documents and client emails." });
    } catch (error: any) {
      toast({ title: "Upload failed", description: error.message, variant: "destructive" });
    } finally {
      setLogoUploading(false);
    }
  };

  const removeLogo = async () => {
    setLogoUploading(true);
    try {
      await apiRequest("/api/company-settings/logo", "DELETE");
      await queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Logo removed" });
    } catch (error: any) {
      toast({ title: "Could not remove the logo", description: error.message, variant: "destructive" });
    } finally {
      setLogoUploading(false);
    }
  };

  const { user } = useAuth();

  // Company info form
  const companyForm = useForm<z.infer<typeof companyInfoSchema>>({
    resolver: zodResolver(companyInfoSchema),
    defaultValues: {
      companyName: "",
      email: "",
      phone: "",
      website: "",
      address: "",
      taxRate: 10,
      defaultBuilderMarginPercent: 0,
      defaultVariationMarkupPercent: null,
      weekStartDay: 1,
      standardWorkStart: "07:00",
      standardWorkEnd: "15:30",
      timesheetReminderEnabled: true,
      timesheetReminderThresholdHours: 10,
      timesheetAutoRound: false,
      timesheetDefaultBreak: 0,
      brandColor: "#A890D4",
      brandSecondaryColor: "",
      facebook: "",
      linkedin: "",
      twitter: "",
      instagram: "",
      googleMyBusiness: "",
      yelp: ""
    },
  });

  // Fetch company settings data
  const { data: companySettings, isLoading } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  // Fetch user's company data for nickname (Display Name shown in header)
  const { data: userCompany } = useQuery<{ id: string; name: string; nickname: string | null }>({
    queryKey: ["/api/companies", user?.companyId],
    enabled: !!user?.companyId,
  });

  // Sync documentStyle from server
  useEffect(() => {
    if (companySettings && (companySettings as any).documentStyle) {
      setDocumentStyle((companySettings as any).documentStyle as "style1" | "style2");
    }
  }, [companySettings]);

  // Update form when company settings data is loaded
  // Prioritize company's nickname for Display Name (what shows in header)
  useEffect(() => {
    if (companySettings) {
      companyForm.reset({
        companyName: companySettings.companyName || "",
        nickname: userCompany?.nickname || companySettings.nickname || "",
        email: companySettings.email || "",
        phone: companySettings.phone || "",
        website: companySettings.website || "",
        address: companySettings.address || "",
        taxRate: companySettings.taxRate ? parseFloat(companySettings.taxRate as string) : 10,
        defaultBuilderMarginPercent: (companySettings as any).defaultBuilderMarginPercent ?? 0,
        defaultVariationMarkupPercent: (companySettings as any).defaultVariationMarkupPercent ?? null,
        weekStartDay: companySettings.weekStartDay ?? 1,
        standardWorkStart: companySettings.standardWorkStart || "07:00",
        standardWorkEnd: companySettings.standardWorkEnd || "15:30",
        timesheetReminderEnabled: companySettings.timesheetReminderEnabled ?? true,
        timesheetReminderThresholdHours: companySettings.timesheetReminderThresholdHours ? parseFloat(companySettings.timesheetReminderThresholdHours as string) : 10,
        timesheetAutoRound: companySettings.timesheetAutoRound ?? false,
        timesheetDefaultBreak: companySettings.timesheetDefaultBreak ? parseFloat(companySettings.timesheetDefaultBreak as string) : 0,
        brandColor: companySettings.brandColor || "#A890D4",
        brandSecondaryColor: companySettings.brandSecondaryColor || "",
        facebook: companySettings.facebook || "",
        linkedin: companySettings.linkedin || "",
        twitter: companySettings.twitter || "",
        instagram: companySettings.instagram || "",
        googleMyBusiness: companySettings.googleMyBusiness || "",
        yelp: companySettings.yelp || "",
      });
    }
  }, [companySettings, userCompany, companyForm]);

  // Company info mutation 
  const updateCompanyMutation = useMutation({
    mutationFn: async (data: z.infer<typeof companyInfoSchema>) => {
      // Save to company_settings for other settings (tax rate, work hours, etc.)
      const response = await apiRequest("/api/company-settings", "PATCH", data);
      
      // Also save nickname (Display Name) to the user's company record for header display
      if (user?.companyId && data.nickname !== undefined) {
        await apiRequest(`/api/companies/${user.companyId}`, "PATCH", { 
          nickname: data.nickname 
        });
      }
      
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      // Also invalidate company data so header updates
      if (user?.companyId) {
        queryClient.invalidateQueries({ queryKey: ["/api/companies", user.companyId] });
      }
      toast({ title: "Company settings updated successfully" });
      setIsEditing(false);
    },
    onError: (error) => {
      toast({ 
        title: "Failed to update company settings", 
        description: error.message,
        variant: "destructive" 
      });
    },
  });

  const onSubmitCompanyInfo = (data: z.infer<typeof companyInfoSchema>) => {
    updateCompanyMutation.mutate(data);
  };

  const handleEditCompanyInfo = () => {
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    companyForm.reset();
  };

  const activeCategory = SETTINGS_CATEGORIES.find(cat => cat.id === activeSection);

  // Integrations Section Component
  const IntegrationsSection = () => {
    const [showSecret, setShowSecret] = useState(false);
    const [clientId, setClientId] = useState("");
    const [clientSecret, setClientSecret] = useState("");
    const { toast } = useToast();

    // Fetch Google Drive status
    const { data: driveStatus, isLoading: isDriveLoading, refetch: refetchDriveStatus } = useQuery<{
      connected: boolean;
      credentialsConfigured: boolean;
      email: string | null;
      tokenExpiry: Date | null;
      isExpired: boolean;
      connectedAt: Date | null;
      connectedBy: string | null;
      rootFolderId: string | null;
    }>({
      queryKey: ["/api/google-drive/status"],
    });

    // Save credentials mutation
    const saveCredentialsMutation = useMutation({
      mutationFn: async (data: { clientId: string; clientSecret: string }) => {
        const response = await apiRequest("/api/google-drive/credentials", "POST", data);
        return response;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/google-drive/status"] });
        toast({ title: "Google Drive credentials saved successfully" });
        setClientId("");
        setClientSecret("");
      },
      onError: (error: any) => {
        toast({
          title: "Failed to save credentials",
          description: error.message,
          variant: "destructive",
        });
      },
    });

    // Connect to Google Drive mutation
    const connectDriveMutation = useMutation({
      mutationFn: async () => {
        const response = await apiRequest("/api/google-drive/auth-url", "GET");
        return response;
      },
      onSuccess: (data) => {
        if (data.authUrl) {
          window.location.href = data.authUrl;
        }
      },
      onError: (error: any) => {
        toast({
          title: "Failed to connect Google Drive",
          description: error.message,
          variant: "destructive",
        });
      },
    });

    // Disconnect Google Drive mutation
    const disconnectDriveMutation = useMutation({
      mutationFn: async () => {
        const response = await apiRequest("/api/google-drive/disconnect", "POST");
        return response;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/google-drive/status"] });
        toast({ title: "Google Drive disconnected successfully" });
      },
      onError: (error: any) => {
        toast({
          title: "Failed to disconnect Google Drive",
          description: error.message,
          variant: "destructive",
        });
      },
    });

    const handleSaveCredentials = () => {
      if (!clientId.trim() || !clientSecret.trim()) {
        toast({
          title: "Missing fields",
          description: "Please enter both Client ID and Client Secret",
          variant: "destructive",
        });
        return;
      }
      saveCredentialsMutation.mutate({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
    };

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold">Integrations</h2>
          <p className="text-sm text-muted-foreground">
            Connect external services to enhance your workflow
          </p>
        </div>

        {/* Google Drive Integration */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="p-2 bg-status-info-bg rounded-lg">
                <HardDrive className="h-6 w-6 text-status-info" />
              </div>
              <div className="flex-1">
                <CardTitle className="flex items-center gap-2">
                  Google Drive
                  {driveStatus?.connected && (
                    <Badge variant="secondary" className="bg-status-success-bg text-status-success">
                      <CheckCircle2 className="h-3 w-3 mr-1" />
                      Connected
                    </Badge>
                  )}
                  {driveStatus?.credentialsConfigured && !driveStatus?.connected && (
                    <Badge variant="secondary" className="bg-status-warning-bg text-status-warning">
                      <AlertCircle className="h-3 w-3 mr-1" />
                      Credentials Set
                    </Badge>
                  )}
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-1">
                  Store and manage project files directly in your Google Drive
                </p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* OAuth Credentials Configuration */}
            {!driveStatus?.connected && (
              <div className="border rounded-lg p-4 bg-muted/30">
                <h4 className="font-medium mb-2 flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  {driveStatus?.credentialsConfigured ? "Custom OAuth Credentials (Optional)" : "Step 1: Configure OAuth Credentials (Optional)"}
                </h4>
                <p className="text-sm text-muted-foreground mb-4">
                  {driveStatus?.credentialsConfigured 
                    ? "Your custom credentials are configured. You can update them below or connect using these credentials."
                    : "Optionally provide your own Google Cloud OAuth 2.0 credentials for complete control over your Drive integration. If not configured, Morada's shared credentials will be used."
                  }
                  {" "}
                  <a 
                    href="https://console.cloud.google.com/apis/credentials" 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="text-primary hover:underline inline-flex items-center gap-1"
                  >
                    Google Cloud Console
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </p>
                
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="drive-client-id">Client ID</Label>
                    <Input
                      id="drive-client-id"
                      placeholder="123456789.apps.googleusercontent.com"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      data-testid="input-drive-client-id"
                    />
                  </div>
                  <div>
                    <Label htmlFor="drive-client-secret">Client Secret</Label>
                    <div className="relative">
                      <Input
                        id="drive-client-secret"
                        type={showSecret ? "text" : "password"}
                        placeholder="GOCSPX-..."
                        value={clientSecret}
                        onChange={(e) => setClientSecret(e.target.value)}
                        className="pr-10"
                        data-testid="input-drive-client-secret"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-0 top-0 h-full px-3"
                        onClick={() => setShowSecret(!showSecret)}
                      >
                        {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                  </div>
                  
                  <div className="bg-muted/50 p-3 rounded-md">
                    <h5 className="text-sm font-medium mb-2">Setup Instructions:</h5>
                    <ol className="text-sm text-muted-foreground space-y-1 list-decimal list-inside">
                      <li>Go to Google Cloud Console and create a new project (or select existing)</li>
                      <li>Enable the Google Drive API</li>
                      <li>Create OAuth 2.0 credentials (Web application type)</li>
                      <li>Add authorized redirect URI: <code className="bg-background px-1 rounded">{window.location.origin}/api/google-drive/callback</code></li>
                      <li>Copy the Client ID and Client Secret here</li>
                    </ol>
                  </div>
                  
                  <Button
                    onClick={handleSaveCredentials}
                    disabled={saveCredentialsMutation.isPending || !clientId.trim() || !clientSecret.trim()}
                    data-testid="button-save-drive-credentials"
                  >
                    {saveCredentialsMutation.isPending ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4 mr-2" />
                        Save Credentials
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Connection Status and Actions */}
            {!driveStatus?.connected && (
              <div className="border rounded-lg p-4 bg-muted/30">
                <h4 className="font-medium mb-2 flex items-center gap-2">
                  <Plug className="h-4 w-4" />
                  {driveStatus?.credentialsConfigured ? "Step 2: Connect Google Drive" : "Connect Google Drive"}
                </h4>
                <p className="text-sm text-muted-foreground mb-4">
                  {driveStatus?.credentialsConfigured 
                    ? "Your custom credentials are saved. Click below to authorize access to your Google Drive."
                    : "Click below to connect to Google Drive using Morada's shared credentials."
                  }
                </p>
                <Button
                  onClick={() => connectDriveMutation.mutate()}
                  disabled={connectDriveMutation.isPending}
                  data-testid="button-connect-drive"
                >
                  {connectDriveMutation.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                      Connecting...
                    </>
                  ) : (
                    <>
                      <HardDrive className="h-4 w-4 mr-2" />
                      Connect Google Drive
                    </>
                  )}
                </Button>
              </div>
            )}

            {/* Connected State */}
            {driveStatus?.connected && (
              <div className="space-y-4">
                <div className="flex items-center justify-between p-4 border rounded-lg">
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-status-success-bg rounded-full">
                      <CheckCircle2 className="h-5 w-5 text-status-success" />
                    </div>
                    <div>
                      <p className="font-medium">Connected to Google Drive</p>
                      <p className="text-sm text-muted-foreground">
                        {driveStatus.email}
                      </p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => disconnectDriveMutation.mutate()}
                    disabled={disconnectDriveMutation.isPending}
                    data-testid="button-disconnect-drive"
                  >
                    {disconnectDriveMutation.isPending ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Disconnecting...
                      </>
                    ) : (
                      "Disconnect"
                    )}
                  </Button>
                </div>

                {/* Update Credentials Option */}
                <div className="border rounded-lg p-4 bg-muted/30">
                  <h4 className="font-medium mb-2">Update OAuth Credentials</h4>
                  <p className="text-sm text-muted-foreground mb-4">
                    If you need to change your Google Cloud credentials, disconnect first, then reconfigure.
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Xero Integration */}
        <XeroIntegrationCard />

        {/* Bill Inbox Integration */}
        <BillInboxCard />
      </div>
    );
  };

  const BillInboxCard = () => {
    const { toast } = useToast();

    const { data: status, isLoading, refetch } = useQuery<{
      connected: boolean;
      pollingEnabled: boolean;
      email: string | null;
      lastPolledAt: string | null;
      connectedAt: string | null;
      defaultUserId: string | null;
    }>({
      queryKey: ["/api/bill-inbox/status"],
    });

    const connectMutation = useMutation({
      mutationFn: async () => {
        const res = await apiRequest("/api/bill-inbox/auth-url", "GET");
        return res;
      },
      onSuccess: (data) => {
        if (data.authUrl) window.location.href = data.authUrl;
      },
      onError: (err: any) => {
        toast({ title: "Failed to connect", description: err.message, variant: "destructive" });
      },
    });

    const disconnectMutation = useMutation({
      mutationFn: () => apiRequest("/api/bill-inbox/disconnect", "POST"),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/bill-inbox/status"] });
        toast({ title: "Bill inbox disconnected" });
      },
      onError: (err: any) => {
        toast({ title: "Failed to disconnect", description: err.message, variant: "destructive" });
      },
    });

    const toggleMutation = useMutation({
      mutationFn: (enabled: boolean) => apiRequest("/api/bill-inbox/toggle-polling", "POST", { enabled }),
      onSuccess: (_, enabled) => {
        queryClient.invalidateQueries({ queryKey: ["/api/bill-inbox/status"] });
        toast({ title: enabled ? "Polling enabled" : "Polling paused" });
      },
      onError: (err: any) => {
        toast({ title: "Failed to update", description: err.message, variant: "destructive" });
      },
    });

    const pollNowMutation = useMutation({
      mutationFn: () => apiRequest("/api/bill-inbox/poll-now", "POST"),
      onSuccess: (data: any) => {
        queryClient.invalidateQueries({ queryKey: ["/api/bill-inbox/status"] });
        toast({
          title: `Poll complete`,
          description: data.processed > 0
            ? `${data.processed} new bill(s) created from your inbox`
            : "No new invoices found in inbox",
        });
      },
      onError: (err: any) => {
        toast({ title: "Poll failed", description: err.message, variant: "destructive" });
      },
    });

    useEffect(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("bill_inbox_success")) {
        toast({ title: "Bill inbox connected", description: "Morada will now check this inbox every 5 minutes for new invoices." });
        refetch();
        window.history.replaceState({}, "", window.location.pathname + "?tab=integrations");
      }
      if (params.get("bill_inbox_error")) {
        toast({
          title: "Failed to connect bill inbox",
          description: decodeURIComponent(params.get("bill_inbox_error") || ""),
          variant: "destructive",
        });
        window.history.replaceState({}, "", window.location.pathname + "?tab=integrations");
      }
    }, []);

    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-light rounded-lg">
              <Receipt className="h-6 w-6 text-amber" />
            </div>
            <div className="flex-1">
              <CardTitle className="flex items-center gap-2 flex-wrap">
                Bill Inbox
                {status?.connected && status?.pollingEnabled && (
                  <Badge variant="secondary" className="bg-status-success-bg text-status-success">
                    <CheckCircle2 className="h-3 w-3 mr-1" />
                    Active
                  </Badge>
                )}
                {status?.connected && !status?.pollingEnabled && (
                  <Badge variant="secondary" className="bg-status-warning-bg text-status-warning">
                    Paused
                  </Badge>
                )}
              </CardTitle>
              <p className="text-sm text-muted-foreground mt-1">
                Forward supplier invoices to a Gmail address — Morada polls it every 5 minutes and creates draft bills automatically
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {!status?.connected && (
            <div className="space-y-3">
              <div className="border rounded-lg p-4 bg-muted/30 space-y-2">
                <h4 className="font-medium text-sm">How it works</h4>
                <ol className="text-sm text-muted-foreground space-y-1 list-decimal list-inside">
                  <li>Connect a Gmail account below (e.g. <code className="bg-background px-1 rounded">bills@gmail.com</code>)</li>
                  <li>Give that address to your suppliers to forward invoices to</li>
                  <li>Morada checks the inbox every 5 minutes and runs the AI Bill Reader on any PDF or image attachments</li>
                  <li>New bills appear in your Bills list as drafts, ready to review</li>
                </ol>
              </div>
              <Button
                onClick={() => connectMutation.mutate()}
                disabled={connectMutation.isPending || isLoading}
              >
                {connectMutation.isPending ? (
                  <><RefreshCw className="h-4 w-4 mr-2 animate-spin" />Connecting...</>
                ) : (
                  <><Mail className="h-4 w-4 mr-2" />Connect Gmail Inbox</>
                )}
              </Button>
            </div>
          )}

          {status?.connected && (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 border rounded-lg">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-status-success-bg rounded-full">
                    <CheckCircle2 className="h-5 w-5 text-status-success" />
                  </div>
                  <div>
                    <p className="font-medium">{status.email}</p>
                    <p className="text-sm text-muted-foreground">
                      {status.lastPolledAt
                        ? `Last checked: ${new Date(status.lastPolledAt).toLocaleString()}`
                        : "Not yet polled"}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  onClick={() => disconnectMutation.mutate()}
                  disabled={disconnectMutation.isPending}
                >
                  {disconnectMutation.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : "Disconnect"}
                </Button>
              </div>

              <div className="flex items-center justify-between p-3 border rounded-lg">
                <div>
                  <p className="text-sm font-medium">Auto-polling</p>
                  <p className="text-xs text-muted-foreground">Check inbox every 5 minutes</p>
                </div>
                <Switch
                  checked={status.pollingEnabled}
                  onCheckedChange={(v) => toggleMutation.mutate(v)}
                  disabled={toggleMutation.isPending}
                />
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => pollNowMutation.mutate()}
                  disabled={pollNowMutation.isPending}
                >
                  {pollNowMutation.isPending ? (
                    <><RefreshCw className="h-4 w-4 mr-2 animate-spin" />Checking inbox...</>
                  ) : (
                    <><RefreshCw className="h-4 w-4 mr-2" />Check inbox now</>
                  )}
                </Button>
                <p className="text-xs text-muted-foreground">Manually trigger a poll</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  const XeroIntegrationCard = () => {
    const { toast } = useToast();
    const [tc1Id, setTc1Id] = useState<string>("");
    const [tc2Id, setTc2Id] = useState<string>("");

    const { data: xeroStatus, isLoading: isXeroLoading } = useQuery<{
      connected: boolean;
      tenantName?: string;
      connectedAt?: string;
      trackingCategory1Id?: string;
      trackingCategory1Name?: string;
      trackingCategory2Id?: string;
      trackingCategory2Name?: string;
    }>({
      queryKey: ["/api/xero/status"],
    });

    const { data: xeroTrackingCategories } = useQuery<Array<{
      trackingCategoryId: string;
      name: string;
      status: string;
      options: Array<{ trackingOptionId: string; name: string; status: string }>;
    }>>({
      queryKey: ["/api/xero/tracking-categories"],
      enabled: !!xeroStatus?.connected,
    });

    useEffect(() => {
      if (xeroStatus?.trackingCategory1Id) setTc1Id(xeroStatus.trackingCategory1Id);
      if (xeroStatus?.trackingCategory2Id) setTc2Id(xeroStatus.trackingCategory2Id);
    }, [xeroStatus]);

    // Default account fallbacks. These used to live under Terms & Conditions,
    // which is why nobody could find them — they belong with the connection
    // whose pushes fail without them.
    const { data: companySettings } = useQuery<{
      clientInvoiceDefaultXeroAccount?: string | null;
      clientInvoiceDefaultXeroTaxType?: string | null;
      billDefaultXeroAccount?: string | null;
    }>({
      queryKey: ["/api/company-settings"],
    });

    const { data: xeroAccounts = [] } = useQuery<Array<{ code: string; name: string; type: string; accountId: string }>>({
      queryKey: ["/api/xero/accounts"],
      enabled: !!xeroStatus?.connected,
    });

    // Revenue/Sales accounts for the client-invoice default (bills post to expense accounts).
    const { data: xeroRevenueAccounts = [] } = useQuery<Array<{ code: string; name: string; type: string; accountId: string }>>({
      queryKey: ["/api/xero/accounts?kind=revenue"],
      enabled: !!xeroStatus?.connected,
    });

    const saveDefaultAccountMutation = useMutation({
      mutationFn: async (accountCode: string | null) => {
        return await apiRequest("/api/company-settings", "PATCH", { clientInvoiceDefaultXeroAccount: accountCode });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
        toast({ title: "Default account saved" });
      },
      onError: () => {
        toast({ title: "Failed to save default account", variant: "destructive" });
      },
    });

    // The Xero sales rate new client-invoice lines start on. Null = GST on Income.
    const { data: xeroSalesTaxRates = [] } = useQuery<Array<{ taxType: string; name: string }>>({
      queryKey: ["/api/xero/tax-rates"],
      enabled: !!xeroStatus?.connected,
    });

    const saveDefaultTaxTypeMutation = useMutation({
      mutationFn: async (taxType: string | null) => {
        return await apiRequest("/api/company-settings", "PATCH", { clientInvoiceDefaultXeroTaxType: taxType });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
        toast({ title: "Default tax rate saved" });
      },
      onError: () => {
        toast({ title: "Failed to save default tax rate", variant: "destructive" });
      },
    });

    const saveBillDefaultAccountMutation = useMutation({
      mutationFn: async (accountCode: string | null) => {
        return await apiRequest("/api/company-settings", "PATCH", { billDefaultXeroAccount: accountCode });
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
        toast({ title: "Default bill account saved" });
      },
      onError: () => {
        toast({ title: "Failed to save default bill account", variant: "destructive" });
      },
    });

    const connectXeroMutation = useMutation({
      mutationFn: async () => {
        return await apiRequest("/api/xero/connect", "GET");
      },
      onSuccess: (data) => {
        if (data.authUrl) {
          window.location.href = data.authUrl;
        }
      },
      onError: (error: any) => {
        toast({
          title: "Failed to connect Xero",
          description: error.message,
          variant: "destructive",
        });
      },
    });

    const disconnectXeroMutation = useMutation({
      mutationFn: async () => {
        return await apiRequest("/api/xero/disconnect", "POST");
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/xero/status"] });
        toast({ title: "Xero disconnected successfully" });
      },
      onError: (error: any) => {
        toast({
          title: "Failed to disconnect Xero",
          description: error.message,
          variant: "destructive",
        });
      },
    });

    const saveTrackingSettingsMutation = useMutation({
      mutationFn: async (data: { trackingCategory1Id: string; trackingCategory1Name: string; trackingCategory2Id: string; trackingCategory2Name: string }) => {
        const response = await apiRequest("/api/xero/settings", "PATCH", data);
        return response;
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/xero/status"] });
        toast({ title: "Tracking category settings saved" });
      },
      onError: (error: any) => {
        toast({ title: "Failed to save settings", description: error.message, variant: "destructive" });
      },
    });

    const handleSaveTrackingSettings = () => {
      const tc1 = xeroTrackingCategories?.find(tc => tc.trackingCategoryId === tc1Id);
      const tc2 = xeroTrackingCategories?.find(tc => tc.trackingCategoryId === tc2Id);
      saveTrackingSettingsMutation.mutate({
        trackingCategory1Id: tc1Id,
        trackingCategory1Name: tc1?.name || "",
        trackingCategory2Id: tc2Id,
        trackingCategory2Name: tc2?.name || "",
      });
    };

    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-status-info-bg rounded-lg">
              <FileText className="h-6 w-6 text-status-info" />
            </div>
            <div className="flex-1">
              <CardTitle className="flex items-center gap-2">
                Xero
                {xeroStatus?.connected && (
                  <Badge variant="secondary" className="bg-status-success-bg text-status-success">
                    <CheckCircle2 className="h-3 w-3 mr-1" />
                    Connected
                  </Badge>
                )}
              </CardTitle>
              <p className="text-sm text-muted-foreground mt-1">
                Sync bills and invoices with your Xero accounting software
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {isXeroLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Checking connection...
            </div>
          ) : xeroStatus?.connected ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 border rounded-lg">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-status-success-bg rounded-full">
                    <CheckCircle2 className="h-5 w-5 text-status-success" />
                  </div>
                  <div>
                    <p className="font-medium">Connected to Xero</p>
                    <p className="text-sm text-muted-foreground">
                      Organisation: {xeroStatus.tenantName || "Unknown"}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  onClick={() => disconnectXeroMutation.mutate()}
                  disabled={disconnectXeroMutation.isPending}
                >
                  {disconnectXeroMutation.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                      Disconnecting...
                    </>
                  ) : (
                    "Disconnect"
                  )}
                </Button>
              </div>

              <div className="border rounded-lg p-4 space-y-4">
                <h4 className="font-medium text-sm">Tracking Category Mapping</h4>
                <p className="text-xs text-muted-foreground">
                  Map your Xero tracking categories so cost codes and jobs are tagged on bills.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Cost Codes (TC1)</label>
                    <Select value={tc1Id} onValueChange={setTc1Id}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select tracking category..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {xeroTrackingCategories?.map(tc => (
                          <SelectItem key={tc.trackingCategoryId} value={tc.trackingCategoryId}>
                            {tc.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-data text-muted-foreground">
                      Map each cost code to an option in this category
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Jobs / Projects (TC2)</label>
                    <Select value={tc2Id} onValueChange={setTc2Id}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select tracking category..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {xeroTrackingCategories?.map(tc => (
                          <SelectItem key={tc.trackingCategoryId} value={tc.trackingCategoryId}>
                            {tc.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-data text-muted-foreground">
                      Projects link to an existing option in this category, matched by name
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  onClick={handleSaveTrackingSettings}
                  disabled={saveTrackingSettingsMutation.isPending}
                >
                  {saveTrackingSettingsMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save Mapping"}
                </Button>
              </div>

              <div className="border rounded-lg p-4 space-y-4">
                <h4 className="font-medium text-sm">Default Accounts</h4>
                <p className="text-xs text-muted-foreground">
                  Used when a line has no account of its own. Without a client-invoice
                  default, progress claims and variations have no account to post to and
                  the push is rejected.
                </p>

                {!companySettings?.clientInvoiceDefaultXeroAccount && (
                  <div
                    className="flex items-start gap-2 rounded-md border border-status-warning/40 bg-status-warning-bg p-3"
                    data-testid="alert-no-default-sales-account"
                  >
                    <AlertCircle className="h-4 w-4 text-status-warning mt-0.5 flex-shrink-0" />
                    <p className="text-xs text-status-warning">
                      No sales account set. Client invoices will fail to sync until you choose one below.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Client Invoices (sales)</label>
                    <SearchableSelect
                      value={companySettings?.clientInvoiceDefaultXeroAccount || ""}
                      onValueChange={(val) => saveDefaultAccountMutation.mutate(val || null)}
                      disabled={saveDefaultAccountMutation.isPending}
                      allowClear
                      placeholder="Select account..."
                      searchPlaceholder="Search accounts..."
                      emptyMessage="No sales accounts found."
                      triggerClassName="w-full"
                      data-testid="select-default-xero-account"
                      options={[...xeroRevenueAccounts]
                        .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
                        .map((acc) => ({ value: acc.code, label: `${acc.code} — ${acc.name}` }))}
                    />
                    <p className="text-data text-muted-foreground">
                      Override per line in the invoice's Xero Accounts panel
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Bills (expense)</label>
                    <SearchableSelect
                      value={companySettings?.billDefaultXeroAccount || ""}
                      onValueChange={(val) => saveBillDefaultAccountMutation.mutate(val || null)}
                      disabled={saveBillDefaultAccountMutation.isPending}
                      allowClear
                      placeholder="Select account..."
                      searchPlaceholder="Search accounts..."
                      emptyMessage="No accounts found."
                      triggerClassName="w-full"
                      data-testid="select-bill-default-xero-account"
                      options={[...xeroAccounts]
                        .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
                        .map((acc) => ({ value: acc.code, label: `${acc.code} — ${acc.name}` }))}
                    />
                    <p className="text-data text-muted-foreground">
                      Applies when the line and the supplier both have none
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Client Invoices (tax rate)</label>
                    <SearchableSelect
                      value={companySettings?.clientInvoiceDefaultXeroTaxType || "OUTPUT"}
                      onValueChange={(val) => saveDefaultTaxTypeMutation.mutate(val || null)}
                      disabled={saveDefaultTaxTypeMutation.isPending}
                      placeholder="GST on Income"
                      searchPlaceholder="Search tax rates..."
                      emptyMessage="No tax rates found."
                      triggerClassName="w-full"
                      data-testid="select-default-xero-tax-type"
                      options={(xeroSalesTaxRates.length > 0 ? xeroSalesTaxRates : FALLBACK_SALES_TAX_RATES)
                        .map((r) => ({ value: r.taxType, label: r.name }))}
                    />
                    <p className="text-data text-muted-foreground">
                      What every new invoice line starts on. Override per line
                    </p>
                  </div>
                </div>
              </div>

              <p className="text-sm text-muted-foreground">
                Bills with "Send to Xero" checked will be synced when saved.
              </p>

              <div className="border rounded-lg p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Link className="h-4 w-4 text-muted-foreground" />
                  <h4 className="font-medium text-sm">Webhook URL</h4>
                </div>
                <p className="text-xs text-muted-foreground">
                  Register this URL in your Xero developer app under <strong>Webhooks</strong> to receive real-time payment and status updates automatically.
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-xs bg-muted rounded px-2 py-1.5 font-mono break-all">
                    {`${window.location.origin}/api/xero/webhook`}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/api/xero/webhook`);
                      toast({ title: "Webhook URL copied" });
                    }}
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
                <p className="text-table text-muted-foreground">
                  Set <code className="bg-muted px-1 rounded">XERO_WEBHOOK_KEY</code> in environment settings with the key from the Xero developer portal to enable signature validation.
                </p>
              </div>
            </div>
          ) : (
            <div className="border rounded-lg p-4 bg-muted/30">
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <Plug className="h-4 w-4" />
                Connect Xero
              </h4>
              <p className="text-sm text-muted-foreground mb-4">
                Connect your Xero account to automatically sync bills and invoices.
                You'll be redirected to Xero to authorise access.
              </p>
              <Button
                onClick={() => connectXeroMutation.mutate()}
                disabled={connectXeroMutation.isPending}
              >
                {connectXeroMutation.isPending ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Connecting...
                  </>
                ) : (
                  <>
                    <Plug className="h-4 w-4 mr-2" />
                    Connect Xero
                  </>
                )}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  // Company Info Section Component
  const CompanyInfoSection = () => (
    <div className="space-y-6">
      <Form {...companyForm}>
        <form className="space-y-6">
          {/* Company Information */}
          <Card className="border-2">
            <CardHeader className="pb-4">
              <CardTitle className="text-base font-semibold">Company Details</CardTitle>
              <p className="text-sm text-muted-foreground">Your business name and contact information</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={companyForm.control}
                  name="companyName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Company Name *</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Dundee Building Co Pty Ltd"
                          {...field}
                          disabled={!isEditing}
                          data-testid="company-name-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="nickname"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Display Name</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Dundee Building"
                          {...field}
                          disabled={!isEditing}
                          data-testid="company-nickname-input"
                        />
                      </FormControl>
                      <FormDescription className="text-xs">
                        Short name shown in header (optional)
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Company Email</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="mick@dundeebuilding.com.au"
                          {...field}
                          disabled={!isEditing}
                          data-testid="company-email-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Company Phone Number</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="0400 123 456"
                          {...field}
                          disabled={!isEditing}
                          data-testid="company-phone-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="website"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Company Website</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="https://dundeebuilding.com.au"
                          {...field}
                          disabled={!isEditing}
                          data-testid="company-website-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              
              <FormField
                control={companyForm.control}
                name="address"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Address</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="1 Walkabout Creek Rd, McKinlay NT 0851"
                        {...field}
                        disabled={!isEditing}
                        data-testid="company-address-input"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <FormField
                control={companyForm.control}
                name="taxRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tax Rate</FormLabel>
                    <Select
                      onValueChange={(value) => field.onChange(parseFloat(value))}
                      value={String(field.value ?? 10)}
                      disabled={!isEditing}
                    >
                      <FormControl>
                        <SelectTrigger data-testid="tax-rate-input">
                          <SelectValue placeholder="Select tax rate" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="10">Australian GST (10%)</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={companyForm.control}
                name="defaultBuilderMarginPercent"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Default Builder Margin</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={field.value ?? 0}
                          onChange={(e) => field.onChange(parseFloat(e.target.value))}
                          disabled={!isEditing}
                          className="pr-7"
                          data-testid="default-builder-margin-input"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">%</span>
                      </div>
                    </FormControl>
                    <FormDescription>Seeded onto new estimates as the project markup (builder's margin).</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={companyForm.control}
                name="defaultVariationMarkupPercent"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Default Variation Markup</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          placeholder="None"
                          value={field.value ?? ""}
                          onChange={(e) => field.onChange(e.target.value === "" ? null : parseFloat(e.target.value))}
                          disabled={!isEditing}
                          className="pr-7"
                          data-testid="default-variation-markup-input"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">%</span>
                      </div>
                    </FormControl>
                    <FormDescription>
                      Filled in as the Global Markup on every new variation. Leave blank for none. Existing variations don't change.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={companyForm.control}
                name="weekStartDay"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Week Start Day</FormLabel>
                    <Select
                      onValueChange={(value) => field.onChange(parseInt(value))}
                      value={String(field.value)}
                      disabled={!isEditing}
                    >
                      <FormControl>
                        <SelectTrigger data-testid="week-start-day-select">
                          <SelectValue placeholder="Select week start day" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="1">Monday</SelectItem>
                        <SelectItem value="0">Sunday</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={companyForm.control}
                  name="standardWorkStart"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Standard Work Start Time</FormLabel>
                      <FormControl>
                        <Input
                          type="time"
                          step="900"
                          placeholder="07:00"
                          {...field}
                          disabled={!isEditing}
                          data-testid="standard-work-start-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="standardWorkEnd"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Standard Work End Time</FormLabel>
                      <FormControl>
                        <Input
                          type="time"
                          step="900"
                          placeholder="15:30"
                          {...field}
                          disabled={!isEditing}
                          data-testid="standard-work-end-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </CardContent>
          </Card>

          {/* Company Logo */}
          <Card className="border-2">
            <CardHeader className="pb-4">
              <CardTitle className="text-base font-semibold">Company Logo</CardTitle>
              <p className="text-sm text-muted-foreground">
                Shown on your PDFs, the client portal and the emails you send clients.
                JPEG, PNG, GIF or WebP, up to 2&nbsp;MB. A square or wide image works best.
              </p>
            </CardHeader>
            <CardContent>
              <input
                ref={logoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Reset first: picking the SAME file twice fires no change
                  // event otherwise, so a failed upload could not be retried.
                  e.target.value = "";
                  if (file) uploadLogo(file);
                }}
                data-testid="input-company-logo"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setLogoDragging(true);
                }}
                onDragLeave={() => setLogoDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setLogoDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) uploadLogo(file);
                }}
                className={cn(
                  "flex items-center gap-4 rounded-md border-2 border-dashed p-4 transition-colors",
                  logoDragging ? "border-primary bg-primary/5" : "border-border",
                )}
                data-testid="dropzone-company-logo"
              >
                <div className="w-20 h-20 rounded border bg-card flex items-center justify-center overflow-hidden flex-shrink-0">
                  {companySettings?.logoUrl ? (
                    <img
                      src={companySettings.logoUrl}
                      alt="Company logo"
                      className="max-h-full max-w-full object-contain"
                      data-testid="img-company-logo"
                    />
                  ) : (
                    <Upload className="h-6 w-6 text-muted-foreground" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm text-muted-foreground">
                    {companySettings?.logoUrl
                      ? "Drop a new image here to replace it."
                      : "Drop an image here, or choose a file."}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={logoUploading}
                      onClick={() => logoInputRef.current?.click()}
                      data-testid="button-upload-logo"
                    >
                      {logoUploading ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4 mr-2" />
                      )}
                      {companySettings?.logoUrl ? "Replace logo" : "Upload logo"}
                    </Button>
                    {companySettings?.logoUrl && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={logoUploading}
                        onClick={removeLogo}
                        data-testid="button-remove-logo"
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Brand Colour */}
          <Card className="border-2">
            <CardHeader className="pb-4">
              <CardTitle className="text-base font-semibold">Brand Colour</CardTitle>
              <p className="text-sm text-muted-foreground">
                Your company's primary brand colour. Used for business-level calendar events and throughout the app.
              </p>
            </CardHeader>
            <CardContent>
              <FormField
                control={companyForm.control}
                name="brandColor"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Brand Colour</FormLabel>
                    <div className="flex items-center gap-3">
                      <div
                        className="w-9 h-9 rounded-md border border-border flex-shrink-0"
                        style={{ backgroundColor: field.value || "hsl(var(--primary))" }}
                      />
                      <FormControl>
                        <div className="flex items-center gap-2">
                          <Input
                            type="color"
                            {...field}
                            value={field.value || "#A890D4"}
                            disabled={!isEditing}
                            className="w-9 h-9 p-0.5 cursor-pointer"
                            data-testid="brand-color-picker"
                          />
                          <Input
                            type="text"
                            value={field.value || "#A890D4"}
                            onChange={(e) => field.onChange(e.target.value)}
                            disabled={!isEditing}
                            className="w-28 font-mono text-sm"
                            placeholder="#A890D4"
                            data-testid="brand-color-hex-input"
                          />
                        </div>
                      </FormControl>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* The accent, beside the brand rather than in its own card:
                  they are read together and chosen together. Empty means
                  "use the brand colour", which is why it has no default —
                  a default here is what made every proposal print the same
                  blue regardless of this page. */}
              <FormField
                control={companyForm.control}
                name="brandSecondaryColor"
                render={({ field }) => (
                  <FormItem className="mt-5">
                    <FormLabel>Accent Colour</FormLabel>
                    <p className="text-sm text-muted-foreground mb-2">
                      A second colour for proposal covers — the rule under the masthead, the tint
                      behind the client card. Leave it empty to use the brand colour throughout.
                    </p>
                    <div className="flex items-center gap-3">
                      <div
                        className="w-9 h-9 rounded-md border border-border flex-shrink-0"
                        style={{ backgroundColor: field.value || companyForm.watch("brandColor") || "#A890D4" }}
                      />
                      <FormControl>
                        <div className="flex items-center gap-2">
                          <Input
                            type="color"
                            value={field.value || companyForm.watch("brandColor") || "#A890D4"}
                            onChange={(e) => field.onChange(e.target.value)}
                            disabled={!isEditing}
                            className="w-9 h-9 p-0.5 cursor-pointer"
                            data-testid="brand-secondary-color-picker"
                          />
                          <Input
                            type="text"
                            value={field.value || ""}
                            onChange={(e) => field.onChange(e.target.value)}
                            disabled={!isEditing}
                            className="w-28 font-mono text-sm"
                            placeholder="None"
                            data-testid="brand-secondary-color-hex-input"
                          />
                          {field.value && isEditing && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => field.onChange("")}
                              data-testid="button-clear-brand-secondary-color"
                            >
                              Clear
                            </Button>
                          )}
                        </div>
                      </FormControl>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          {/* Document Style */}
          <Card className="border-2">
            <CardHeader className="pb-4">
              <CardTitle className="text-base font-semibold">Document Style</CardTitle>
              <p className="text-sm text-muted-foreground">
                Choose the style for your PDF documents — invoices, variations, and purchase orders.
              </p>
            </CardHeader>
            <CardContent>
              <div className="flex gap-4">
                {/* Style 1 */}
                <button
                  type="button"
                  onClick={async () => {
                    setDocumentStyle("style1");
                    await apiRequest("/api/company-settings", "PATCH", { documentStyle: "style1" });
                    queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
                    toast({ title: "Document style updated" });
                  }}
                  className={`flex flex-col gap-2 p-3 rounded-md border-2 cursor-pointer transition-colors w-40 ${documentStyle === "style1" ? "border-primary" : "border-border hover:border-muted-foreground"}`}
                >
                  {/* Mini thumbnail style 1 */}
                  <div className="w-full h-24 bg-white border border-border rounded overflow-hidden flex flex-col">
                    <div className="h-7 border-b border-border flex items-center px-2 gap-1.5">
                      <div className="w-5 h-4 rounded bg-muted flex-shrink-0" />
                      <div className="flex flex-col gap-0.5 flex-1">
                        <div className="h-1.5 bg-muted rounded w-12" />
                        <div className="h-1 bg-muted rounded w-8" />
                      </div>
                    </div>
                    <div className="h-5 border-b border-border bg-muted/30 flex items-center px-2 gap-1">
                      <div className="h-1 rounded bg-muted w-8" />
                      <div className="flex-1" />
                      <div className="h-1 rounded bg-muted w-10" />
                    </div>
                    <div className="flex-1 flex flex-col px-2 py-1 gap-0.5">
                      <div className="h-3 bg-muted/50 rounded" />
                      <div className="h-1.5 bg-muted/30 rounded w-full" />
                      <div className="h-1.5 bg-muted/30 rounded w-5/6" />
                      <div className="h-1.5 bg-muted/30 rounded w-4/6" />
                    </div>
                  </div>
                  <div className="text-center">
                    <p className="text-xs font-medium">Classic</p>
                    <p className="text-xs text-muted-foreground">Clean & minimal</p>
                  </div>
                </button>

                {/* Style 2 */}
                <button
                  type="button"
                  onClick={async () => {
                    setDocumentStyle("style2");
                    await apiRequest("/api/company-settings", "PATCH", { documentStyle: "style2" });
                    queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
                    toast({ title: "Document style updated" });
                  }}
                  className={`flex flex-col gap-2 p-3 rounded-md border-2 cursor-pointer transition-colors w-40 ${documentStyle === "style2" ? "border-primary" : "border-border hover:border-muted-foreground"}`}
                >
                  {/* Mini thumbnail style 2 */}
                  <div className="w-full h-24 bg-white border border-border rounded overflow-hidden flex flex-col">
                    <div
                      className="h-7 flex items-center px-2 gap-1.5"
                      style={{ backgroundColor: companySettings?.brandColor || "hsl(var(--primary))" }}
                    >
                      <div className="w-5 h-4 rounded opacity-40 bg-white flex-shrink-0" />
                      <div className="flex flex-col gap-0.5 flex-1">
                        <div className="h-1.5 bg-white/80 rounded w-12" />
                        <div className="h-1 bg-white/50 rounded w-8" />
                      </div>
                    </div>
                    <div
                      className="h-5 border-b flex items-center px-2 gap-1"
                      style={{
                        backgroundColor: (companySettings?.brandColor || "#A890D4") + "14",
                        borderColor: (companySettings?.brandColor || "#A890D4") + "26",
                      }}
                    >
                      <div className="h-1 rounded w-8" style={{ backgroundColor: (companySettings?.brandColor || "#A890D4") + "80" }} />
                      <div className="flex-1" />
                      <div className="h-1 rounded w-10" style={{ backgroundColor: (companySettings?.brandColor || "#A890D4") + "80" }} />
                    </div>
                    <div className="flex-1 flex flex-col px-2 py-1 gap-0.5">
                      <div className="h-3 rounded" style={{ backgroundColor: (companySettings?.brandColor || "#A890D4") + "20" }} />
                      <div className="h-1.5 bg-muted/30 rounded w-full" />
                      <div className="h-1.5 bg-muted/30 rounded w-5/6" />
                    </div>
                  </div>
                  <div className="text-center">
                    <p className="text-xs font-medium">Branded</p>
                    <p className="text-xs text-muted-foreground">Uses brand colour</p>
                  </div>
                </button>
              </div>
            </CardContent>
          </Card>

          {/* Social Media */}
          <Card className="border-2">
            <CardHeader className="pb-4">
              <CardTitle className="text-base font-semibold">Social Media</CardTitle>
              <p className="text-sm text-muted-foreground">Your company's social media profiles</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={companyForm.control}
                  name="facebook"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Facebook</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Facebook profile URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="facebook-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="linkedin"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>LinkedIn</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="LinkedIn profile URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="linkedin-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="twitter"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Twitter</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Twitter profile URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="twitter-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="instagram"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Instagram</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Instagram profile URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="instagram-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="googleMyBusiness"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Google my business</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Google My Business URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="google-business-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                
                <FormField
                  control={companyForm.control}
                  name="yelp"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Yelp</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Yelp business URL"
                          {...field}
                          disabled={!isEditing}
                          data-testid="yelp-input"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </CardContent>
          </Card>
        </form>
      </Form>
    </div>
  );

  // Group categories for sidebar
  const categoryGroups = [
    { key: "general", label: "General" },
    { key: "fields", label: "Configuration" },
    { key: "schedule", label: "Schedule" },
    { key: "defaults", label: "Defaults" },
    { key: "templates", label: "Templates" },
    { key: "integrations", label: "Integrations" },
    { key: "documents", label: "Documents" },
    { key: "activity", label: "Activity" },
    { key: "maintenance", label: "Maintenance" }
  ];

  return (
    <div className="flex h-screen bg-background page-transition" data-testid="settings-page">
      {/* Left Sidebar - Minimalist styling */}
      <div className="w-72 border-r border-border bg-background flex flex-col">
        {/* Header */}
        <div className="h-14 flex items-center px-6 border-b border-border flex-shrink-0">
          <h2 className="text-sm font-semibold tracking-tight">Company Settings</h2>
        </div>
        
        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-3">
          {categoryGroups.map((group) => {
            const groupCategories = SETTINGS_CATEGORIES.filter(cat => cat.group === group.key);
            if (groupCategories.length === 0) return null;
            
            return (
              <div key={group.key} className="mb-4">
                <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {groupCategories.map((category) => {
                    const Icon = category.icon;
                    const isActive = activeSection === category.id;
                    
                    return (
                      <button
                        key={category.id}
                        onClick={() => {
                          if ((category as any).opensNotificationSettings) {
                            setNotificationSettingsOpen(true);
                          } else if (category.navigateTo) {
                            navigate(category.navigateTo);
                          } else {
                            setActiveSection(category.id);
                          }
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2 rounded-md text-left transition-colors ${
                          isActive 
                            ? "bg-primary text-white" 
                            : "text-foreground hover-elevate"
                        }`}
                        data-testid={`settings-nav-${category.id}`}
                      >
                        <Icon className={`h-4 w-4 flex-shrink-0 ${isActive ? 'text-white' : 'text-muted-foreground'}`} />
                        <span className="text-sm font-medium">{category.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex flex-col">
        {/* Content Area */}
        <div className="flex-1 overflow-y-auto">
          <div className="p-6 max-w-5xl">
            {/* Page Header */}
            <div className="flex items-start gap-3 mb-6">
              {activeCategory && <activeCategory.icon className="h-5 w-5 mt-1.5 text-muted-foreground flex-shrink-0" />}
              <PageHeader
                className="mb-0 flex-1"
                title={activeCategory?.label || "Settings"}
                description={activeCategory?.description || "Manage your company settings"}
                actions={activeSection === "branding" ? (
                  isEditing ? (
                    <>
                      <Button variant="outline" size="sm" onClick={handleCancelEdit} data-testid="button-cancel-edit">
                        <X className="h-4 w-4 mr-1" />
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={companyForm.handleSubmit(onSubmitCompanyInfo)}
                        disabled={updateCompanyMutation.isPending}
                        className="bg-primary hover:bg-primary/90"
                        data-testid="button-save-settings"
                      >
                        {updateCompanyMutation.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Save className="h-4 w-4 mr-1" />}
                        {updateCompanyMutation.isPending ? "Saving..." : "Save"}
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      onClick={handleEditCompanyInfo}
                      className="bg-primary hover:bg-primary/90"
                      data-testid="button-edit-settings"
                    >
                      <Edit className="h-4 w-4 mr-1" />
                      Edit
                    </Button>
                  )
                ) : undefined}
              />
            </div>

            {/* Content based on active section */}
            {activeSection === "branding" && <CompanyInfoSection />}
            {activeSection === "timesheet-settings" && <TimesheetSettingsSection />}
            {activeSection === "arriving-on-site" && <ArrivingOnSiteSettings />}
            {activeSection === "field-settings" && <FieldCategoriesSection />}
            {activeSection === "integrations" && <IntegrationsSection />}
            {activeSection === "schedule-settings" && <ScheduleSettingsSection />}
            {activeSection === "default-values" && <DefaultValuesSection />}
            {activeSection === "terms-conditions" && <TermsConditionsSection />}
            {activeSection === "activity" && <ActivitySection />}
            {activeSection === "maintenance" && <MaintenanceSection />}
            {activeSection === "billing" && <BillingSection />}
            {activeSection === "library" && (
              <Card>
                <CardHeader>
                  <CardTitle>Library properties</CardTitle>
                  <CardDescription>Labels you can give SOPs and documents — one choice (like Notion's select) or several (tags). Filter the Library by them.</CardDescription>
                </CardHeader>
                <CardContent><LibraryPropertiesManager /></CardContent>
              </Card>
            )}
            {activeSection === "variation-reminders" && <VariationRemindersSettings />}
            {activeSection === "budget" && <BudgetSettingsSection />}
            
            {/* Coming Soon placeholder for unimplemented sections */}
            {!["branding", "timesheet-settings", "arriving-on-site", "field-settings", "integrations", "schedule-settings", "default-values", "terms-conditions", "activity", "maintenance", "billing", "library", "variation-reminders", "budget"].includes(activeSection) && (
              <Card className="border-2">
                <CardContent className="text-center py-16">
                  <div className="mx-auto w-16 h-16 bg-muted rounded-full flex items-center justify-center mb-4">
                    {activeCategory && <activeCategory.icon className="h-8 w-8 text-muted-foreground" />}
                  </div>
                  <h3 className="text-lg font-semibold mb-2">
                    {activeCategory?.label}
                  </h3>
                  <p className="text-muted-foreground max-w-md mx-auto">
                    This settings section is under development and will be available soon.
                  </p>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </div>

      <NotificationSettings
        open={notificationSettingsOpen}
        onOpenChange={setNotificationSettingsOpen}
      />
    </div>
  );
}

// Schedule Settings Section
function TimesheetSettingsSection() {
  const { toast } = useToast();
  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [thresholdHours, setThresholdHours] = useState("10");
  const [autoRound, setAutoRound] = useState(false);
  const [defaultBreak, setDefaultBreak] = useState("0");
  const [standardStart, setStandardStart] = useState("07:00");
  const [standardEnd, setStandardEnd] = useState("15:30");
  const [dateFormat, setDateFormat] = useState<"short" | "long">("short");

  useEffect(() => {
    if (companySettings) {
      setReminderEnabled(companySettings.timesheetReminderEnabled ?? true);
      setThresholdHours(companySettings.timesheetReminderThresholdHours ? String(parseFloat(companySettings.timesheetReminderThresholdHours as string)) : "10");
      setAutoRound(companySettings.timesheetAutoRound ?? false);
      setDefaultBreak(companySettings.timesheetDefaultBreak ? String(parseFloat(companySettings.timesheetDefaultBreak as string)) : "0");
      setStandardStart(companySettings.standardWorkStart || "07:00");
      setStandardEnd(companySettings.standardWorkEnd || "15:30");
      setDateFormat((companySettings.timesheetDateFormat as "short" | "long") || "short");
    }
  }, [companySettings]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("/api/company-settings", "PATCH", {
        timesheetReminderEnabled: reminderEnabled,
        timesheetReminderThresholdHours: thresholdHours,
        timesheetAutoRound: autoRound,
        timesheetDefaultBreak: defaultBreak,
        standardWorkStart: standardStart,
        standardWorkEnd: standardEnd,
        timesheetDateFormat: dateFormat,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Timesheet settings saved" });
    },
    onError: () => {
      toast({ title: "Failed to save settings", variant: "destructive" });
    },
  });

  return (
    <div className="space-y-6">
      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Date Display Format</CardTitle>
          <p className="text-sm text-muted-foreground">Choose how dates are displayed in timesheets</p>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3 max-w-md">
            <Button
              variant={dateFormat === "long" ? "default" : "outline"}
              className="flex-1"
              onClick={() => setDateFormat("long")}
            >
              Mon 1 Jan
            </Button>
            <Button
              variant={dateFormat === "short" ? "default" : "outline"}
              className="flex-1"
              onClick={() => setDateFormat("short")}
            >
              1/1/26
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Standard Work Hours</CardTitle>
          <p className="text-sm text-muted-foreground">Default start and end times used when creating timesheets</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 max-w-md">
            <div>
              <Label className="text-sm font-medium">Start Time</Label>
              <Input
                type="time"
                step="900"
                value={standardStart}
                onChange={(e) => setStandardStart(e.target.value)}
                data-testid="ts-standard-start"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">End Time</Label>
              <Input
                type="time"
                step="900"
                value={standardEnd}
                onChange={(e) => setStandardEnd(e.target.value)}
                data-testid="ts-standard-end"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Overtime Reminder</CardTitle>
          <p className="text-sm text-muted-foreground">Notify team members when their timesheet has been recording beyond a set number of hours, in case they forgot to clock out</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">Enable overtime reminder</Label>
            <Switch
              checked={reminderEnabled}
              onCheckedChange={setReminderEnabled}
              data-testid="ts-reminder-toggle"
            />
          </div>
          {reminderEnabled && (
            <div className="max-w-xs">
              <Label className="text-sm font-medium">Remind after (hours)</Label>
              <p className="text-table text-muted-foreground mb-1.5">
                Send a notification when a timesheet has been recording for longer than this
              </p>
              <Input
                type="number"
                min="1"
                max="24"
                step="0.5"
                value={thresholdHours}
                onChange={(e) => setThresholdHours(e.target.value)}
                data-testid="ts-reminder-threshold"
              />
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Time Rounding</CardTitle>
          <p className="text-sm text-muted-foreground">Automatically round start and end times to the nearest 15 minutes when approving timesheets</p>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between">
            <Label className="text-sm font-medium">Auto-round on approval</Label>
            <Switch
              checked={autoRound}
              onCheckedChange={setAutoRound}
              data-testid="ts-auto-round-toggle"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Default Break Duration</CardTitle>
          <p className="text-sm text-muted-foreground">Automatically apply this break duration to new timesheets</p>
        </CardHeader>
        <CardContent>
          <div className="max-w-xs">
            <Label className="text-sm font-medium">Break duration (hours)</Label>
            <Input
              type="number"
              min="0"
              max="4"
              step="0.25"
              value={defaultBreak}
              onChange={(e) => setDefaultBreak(e.target.value)}
              data-testid="ts-default-break"
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          data-testid="ts-settings-save"
        >
          {saveMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
          {saveMutation.isPending ? "Saving..." : "Save Timesheet Settings"}
        </Button>
      </div>
    </div>
  );
}

function ScheduleSettingsSection() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [workDays, setWorkDays] = useState({
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: false,
    sunday: false
  });
  const [workHours, setWorkHours] = useState({
    start: "07:00",
    end: "15:30"
  });
  const [defaultTaskDuration, setDefaultTaskDuration] = useState("8");
  const [bufferTime, setBufferTime] = useState("0");
  const [newHolidayName, setNewHolidayName] = useState("");
  const [newHolidayDate, setNewHolidayDate] = useState("");

  const { data: scheduleCompanySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  const updateScheduleSettingsMutation = useMutation({
    mutationFn: async (data: any) => {
      return await apiRequest("/api/company-settings", "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Settings updated" });
    },
  });

  const { data: companyHolidays = [] } = useQuery<any[]>({
    queryKey: [`/api/companies/${user?.companyId}/non-working-days`],
    enabled: !!user?.companyId,
  });

  const addHolidayMutation = useMutation({
    mutationFn: async (data: { date: string; name: string }) => {
      return await apiRequest(`/api/companies/${user?.companyId}/non-working-days`, "POST", { ...data, isRecurring: false });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/companies/${user?.companyId}/non-working-days`] });
      setNewHolidayName("");
      setNewHolidayDate("");
      toast({ title: "Non-working day added" });
    },
  });

  const deleteHolidayMutation = useMutation({
    mutationFn: async (id: string) => {
      return await apiRequest(`/api/non-working-days/${id}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/companies/${user?.companyId}/non-working-days`] });
      toast({ title: "Non-working day removed" });
    },
  });

  const handleSave = () => {
    localStorage.setItem('scheduleSettings', JSON.stringify({ workDays, workHours, defaultTaskDuration, bufferTime }));
    toast({ title: "Schedule settings saved" });
  };

  return (
    <div className="space-y-6">
      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Working Days</CardTitle>
          <p className="text-sm text-muted-foreground">Select which days are working days for your company</p>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            {Object.entries(workDays).map(([day, isActive]) => (
              <Button
                key={day}
                variant={isActive ? "default" : "outline"}
                size="sm"
                onClick={() => setWorkDays({ ...workDays, [day]: !isActive })}
                className={isActive ? "bg-primary hover:bg-primary/90" : ""}
                data-testid={`workday-${day}`}
              >
                {day.charAt(0).toUpperCase() + day.slice(1, 3)}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Working Hours</CardTitle>
          <p className="text-sm text-muted-foreground">Default start and end times for the work day</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 max-w-md">
            <div>
              <Label className="text-sm font-medium">Start Time</Label>
              <Input
                type="time"
                step="900"
                value={workHours.start}
                onChange={(e) => setWorkHours({ ...workHours, start: e.target.value })}
                className="mt-1.5"
                data-testid="input-work-start"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">End Time</Label>
              <Input
                type="time"
                step="900"
                value={workHours.end}
                onChange={(e) => setWorkHours({ ...workHours, end: e.target.value })}
                className="mt-1.5"
                data-testid="input-work-end"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Task Defaults</CardTitle>
          <p className="text-sm text-muted-foreground">Default values for task scheduling</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 max-w-md">
            <div>
              <Label className="text-sm font-medium">Default Task Duration (hours)</Label>
              <Input
                type="number"
                value={defaultTaskDuration}
                onChange={(e) => setDefaultTaskDuration(e.target.value)}
                min="1"
                className="mt-1.5"
                data-testid="input-task-duration"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">Buffer Time (minutes)</Label>
              <Input
                type="number"
                value={bufferTime}
                onChange={(e) => setBufferTime(e.target.value)}
                min="0"
                className="mt-1.5"
                data-testid="input-buffer-time"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Client Visibility</CardTitle>
          <p className="text-sm text-muted-foreground">Default number of weeks ahead that clients can see schedule items. Individual schedules can override this setting.</p>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2 max-w-xs">
            <Input
              type="number"
              min={1}
              max={52}
              placeholder="All (no limit)"
              value={scheduleCompanySettings?.defaultClientVisibilityWeeks ?? ""}
              onChange={(e) => {
                const val = e.target.value === "" ? null : parseInt(e.target.value);
                updateScheduleSettingsMutation.mutate({ defaultClientVisibilityWeeks: val });
              }}
              className="h-8 w-28 text-sm"
            />
            <span className="text-sm text-muted-foreground">weeks ahead</span>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Mobile Workspace — Schedule Items</CardTitle>
          <p className="text-sm text-muted-foreground">
            Controls which level of schedule items appear in the Workspace tab on the mobile app.
          </p>
        </CardHeader>
        <CardContent>
          <div className="max-w-xs">
            <Select
              value={scheduleCompanySettings?.workspaceScheduleView ?? "all"}
              onValueChange={(val) => updateScheduleSettingsMutation.mutate({ workspaceScheduleView: val })}
            >
              <SelectTrigger data-testid="select-workspace-schedule-view">
                <SelectValue placeholder="Select…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All items (parents and sub-items)</SelectItem>
                <SelectItem value="parents">Parent items only</SelectItem>
                <SelectItem value="sub_items">Sub-items only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Non-Working Days</CardTitle>
          <p className="text-sm text-muted-foreground">Company-wide non-working days that apply to all project schedules. Individual schedules can also add their own schedule-specific non-working days.</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Label className="text-sm font-medium">Holiday Name</Label>
              <Input
                value={newHolidayName}
                onChange={(e) => setNewHolidayName(e.target.value)}
                placeholder="e.g. Christmas Day"
                className="mt-1.5"
              />
            </div>
            <div className="w-44">
              <Label className="text-sm font-medium">Date</Label>
              <Input
                type="date"
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
                className="mt-1.5"
              />
            </div>
            <Button
              variant="outline"
              onClick={() => {
                if (!newHolidayName || !newHolidayDate) return;
                addHolidayMutation.mutate({ date: newHolidayDate, name: newHolidayName });
              }}
              disabled={!newHolidayName || !newHolidayDate || addHolidayMutation.isPending}
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Add
            </Button>
          </div>
          {companyHolidays.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">No non-working days configured yet. Add public holidays, company closures, etc.</p>
          ) : (
            <div className="space-y-1 max-h-60 overflow-y-auto">
              {companyHolidays.map((day: any) => (
                <div key={day.id} className="flex items-center justify-between py-1.5 px-2 rounded hover-elevate">
                  <div className="flex items-center gap-3">
                    <Calendar className="w-3.5 h-3.5 text-muted-foreground" />
                    <span className="text-sm font-medium">{day.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(day.date).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteHolidayMutation.mutate(day.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} className="bg-primary hover:bg-primary/90" data-testid="button-save-schedule">
          <Save className="h-4 w-4 mr-2" />
          Save Schedule Settings
        </Button>
      </div>
    </div>
  );
}

// Default Values Section
// Delivery check-in: whether site crew must photograph the docket.
function DeliverySettingsCard() {
  const { toast } = useToast();
  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });
  const required = (companySettings as any)?.deliveryDocketPhotoRequired ?? true;
  const save = useMutation({
    mutationFn: async (value: boolean) => {
      await apiRequest("/api/company-settings", "PATCH", { deliveryDocketPhotoRequired: value });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Delivery settings saved" });
    },
    onError: () => {
      toast({ title: "Failed to save settings", variant: "destructive" });
    },
  });
  return (
    <Card className="border-2">
      <CardHeader className="pb-4">
        <CardTitle className="text-base font-semibold">Deliveries</CardTitle>
        <p className="text-sm text-muted-foreground">Checking in deliveries against a purchase order on site</p>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label className="text-sm font-medium">Require a docket photo</Label>
            <p className="text-table text-muted-foreground">The crew can't check a delivery in without photographing the supplier's docket</p>
          </div>
          <Switch
            checked={required}
            disabled={!companySettings || save.isPending}
            onCheckedChange={(v) => save.mutate(v)}
            data-testid="switch-delivery-docket-photo-required"
          />
        </div>
      </CardContent>
    </Card>
  );
}

function DefaultValuesSection() {
  const { toast } = useToast();
  const [defaults, setDefaults] = useState({
    defaultMarkup: "15",
    defaultPaymentTerms: "14",
    defaultTaxRate: "10",
    defaultUnit: "each",
    currencySymbol: "$",
    currencyPosition: "before"
  });

  // Payment Terms state
  const [showPaymentTermsDialog, setShowPaymentTermsDialog] = useState(false);
  const [editingPaymentTerm, setEditingPaymentTerm] = useState<any>(null);
  const [newPaymentTerm, setNewPaymentTerm] = useState({
    name: "",
    dueValue: 0,
    dueType: "days" as "days" | "of_current_month" | "of_next_month"
  });

  // Fetch payment terms options
  const { data: paymentTermsOptions = [], isLoading: isLoadingPaymentTerms } = useQuery<any[]>({
    queryKey: ['/api/payment-terms-options'],
  });

  // Mutations for payment terms
  const createPaymentTermMutation = useMutation({
    mutationFn: async (data: any) => {
      const response = await apiRequest("/api/payment-terms-options", "POST", data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/payment-terms-options'] });
      toast({ title: "Payment term created" });
      setShowPaymentTermsDialog(false);
      setNewPaymentTerm({ name: "", dueValue: 0, dueType: "days" });
    },
    onError: (error: any) => {
      toast({ title: "Failed to create payment term", description: error.message, variant: "destructive" });
    }
  });

  const updatePaymentTermMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const response = await apiRequest(`/api/payment-terms-options/${id}`, "PATCH", data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/payment-terms-options'] });
      toast({ title: "Payment term updated" });
      setEditingPaymentTerm(null);
    },
    onError: (error: any) => {
      toast({ title: "Failed to update payment term", description: error.message, variant: "destructive" });
    }
  });

  const deletePaymentTermMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest(`/api/payment-terms-options/${id}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/payment-terms-options'] });
      toast({ title: "Payment term deleted" });
    },
    onError: (error: any) => {
      toast({ title: "Failed to delete payment term", description: error.message, variant: "destructive" });
    }
  });

  const setDefaultMutation = useMutation({
    mutationFn: async ({ id, type }: { id: string; type: 'bill' | 'invoice' }) => {
      await apiRequest(`/api/payment-terms-options/${id}/set-default`, "POST", { type });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/payment-terms-options'] });
      toast({ title: "Default updated" });
    },
    onError: (error: any) => {
      toast({ title: "Failed to set default", description: error.message, variant: "destructive" });
    }
  });

  const handleSave = () => {
    localStorage.setItem('defaultValues', JSON.stringify(defaults));
    toast({ title: "Default values saved" });
  };

  const formatDueType = (dueValue: number, dueType: string) => {
    if (dueType === "days") {
      return dueValue === 0 ? "Due on Receipt" : `${dueValue} days`;
    } else if (dueType === "of_current_month") {
      return `${dueValue}${getOrdinalSuffix(dueValue)} of current month`;
    } else if (dueType === "of_next_month") {
      return `${dueValue}${getOrdinalSuffix(dueValue)} of next month`;
    }
    return `${dueValue} ${dueType}`;
  };

  const getOrdinalSuffix = (n: number) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return s[(v - 20) % 10] || s[v] || s[0];
  };

  const unitOptions = ["each", "m", "m²", "m³", "kg", "L", "hours", "days", "lump sum"];

  return (
    <div className="space-y-6">
      <DeliverySettingsCard />
      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Financial Defaults</CardTitle>
          <p className="text-sm text-muted-foreground">Default values for estimates, invoices, and financial calculations</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <Label className="text-sm font-medium">Default Markup (%)</Label>
              <Input
                type="number"
                value={defaults.defaultMarkup}
                onChange={(e) => setDefaults({ ...defaults, defaultMarkup: e.target.value })}
                min="0"
                max="100"
                className="mt-1.5"
                data-testid="input-default-markup"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">Tax Rate</Label>
              <Select
                value={defaults.defaultTaxRate}
                onValueChange={(value) => setDefaults({ ...defaults, defaultTaxRate: value })}
              >
                <SelectTrigger className="mt-1.5" data-testid="input-tax-rate">
                  <SelectValue placeholder="Select tax rate" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="10">Australian GST (10%)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Payment Terms Options */}
      <Card className="border-2">
        <CardHeader className="pb-4 flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-semibold">Payment Terms</CardTitle>
            <p className="text-sm text-muted-foreground">Configure payment terms for bills and invoices</p>
          </div>
          <Button 
            size="sm"
            onClick={() => setShowPaymentTermsDialog(true)}
            data-testid="button-add-payment-term"
          >
            <Plus className="h-4 w-4 mr-2" />
            Add Term
          </Button>
        </CardHeader>
        <CardContent>
          {isLoadingPaymentTerms ? (
            <div className="text-sm text-muted-foreground">Loading...</div>
          ) : paymentTermsOptions.length === 0 ? (
            <div className="text-sm text-muted-foreground py-4 text-center">
              No payment terms configured. Add your first payment term to get started.
            </div>
          ) : (
            <div className="border rounded-lg overflow-hidden">
              <LineItemTable
                size="sm"
                data={paymentTermsOptions as any[]}
                rowKey={(term) => term.id}
                columns={[
                  { key: "name", header: "Name", className: "font-medium", cell: (term) => term.name },
                  { key: "due", header: "Due", className: "text-muted-foreground", cell: (term) => formatDueType(term.dueValue, term.dueType) },
                  {
                    key: "billDefault",
                    header: "Bill Default",
                    align: "center",
                    truncate: false,
                    cell: (term) => (
                      <Switch
                        checked={term.isBillDefault}
                        onCheckedChange={() => setDefaultMutation.mutate({ id: term.id, type: 'bill' })}
                        data-testid={`switch-bill-default-${term.id}`}
                      />
                    ),
                  },
                  {
                    key: "invoiceDefault",
                    header: "Invoice Default",
                    align: "center",
                    truncate: false,
                    cell: (term) => (
                      <Switch
                        checked={term.isInvoiceDefault}
                        onCheckedChange={() => setDefaultMutation.mutate({ id: term.id, type: 'invoice' })}
                        data-testid={`switch-invoice-default-${term.id}`}
                      />
                    ),
                  },
                ]}
                actionsHeader="Actions"
                actions={(term) => (
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setEditingPaymentTerm(term)}
                      data-testid={`button-edit-payment-term-${term.id}`}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deletePaymentTermMutation.mutate(term.id)}
                      data-testid={`button-delete-payment-term-${term.id}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Payment Term Dialog */}
      {showPaymentTermsDialog && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle>Add Payment Term</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label>Name</Label>
                <Input
                  value={newPaymentTerm.name}
                  onChange={(e) => setNewPaymentTerm({ ...newPaymentTerm, name: e.target.value })}
                  placeholder="e.g., Net 30"
                  className="mt-1.5"
                  data-testid="input-new-payment-term-name"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Due Value</Label>
                  <Input
                    type="number"
                    value={newPaymentTerm.dueValue ?? ""}
                    onChange={(e) => setNewPaymentTerm({ ...newPaymentTerm, dueValue: e.target.value === "" ? "" as any : parseInt(e.target.value) })}
                    onBlur={(e) => setNewPaymentTerm({ ...newPaymentTerm, dueValue: parseInt(e.target.value) || 0 })}
                    min="0"
                    className="mt-1.5"
                    data-testid="input-new-payment-term-value"
                  />
                </div>
                <div>
                  <Label>Due Type</Label>
                  <Select
                    value={newPaymentTerm.dueType}
                    onValueChange={(value: any) => setNewPaymentTerm({ ...newPaymentTerm, dueType: value })}
                  >
                    <SelectTrigger className="mt-1.5" data-testid="select-new-payment-term-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="days">Days from invoice</SelectItem>
                      <SelectItem value="of_current_month">Day of current month</SelectItem>
                      <SelectItem value="of_next_month">Day of next month</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={() => setShowPaymentTermsDialog(false)}>Cancel</Button>
                <Button 
                  onClick={() => createPaymentTermMutation.mutate(newPaymentTerm)}
                  disabled={!newPaymentTerm.name || createPaymentTermMutation.isPending}
                  data-testid="button-save-new-payment-term"
                >
                  {createPaymentTermMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Edit Payment Term Dialog */}
      {editingPaymentTerm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle>Edit Payment Term</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label>Name</Label>
                <Input
                  value={editingPaymentTerm.name}
                  onChange={(e) => setEditingPaymentTerm({ ...editingPaymentTerm, name: e.target.value })}
                  className="mt-1.5"
                  data-testid="input-edit-payment-term-name"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Due Value</Label>
                  <Input
                    type="number"
                    value={editingPaymentTerm.dueValue ?? ""}
                    onChange={(e) => setEditingPaymentTerm({ ...editingPaymentTerm, dueValue: e.target.value === "" ? "" as any : parseInt(e.target.value) })}
                    onBlur={(e) => setEditingPaymentTerm({ ...editingPaymentTerm, dueValue: parseInt(e.target.value) || 0 })}
                    min="0"
                    className="mt-1.5"
                    data-testid="input-edit-payment-term-value"
                  />
                </div>
                <div>
                  <Label>Due Type</Label>
                  <Select
                    value={editingPaymentTerm.dueType}
                    onValueChange={(value: any) => setEditingPaymentTerm({ ...editingPaymentTerm, dueType: value })}
                  >
                    <SelectTrigger className="mt-1.5" data-testid="select-edit-payment-term-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="days">Days from invoice</SelectItem>
                      <SelectItem value="of_current_month">Day of current month</SelectItem>
                      <SelectItem value="of_next_month">Day of next month</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-4">
                <Button variant="outline" onClick={() => setEditingPaymentTerm(null)}>Cancel</Button>
                <Button 
                  onClick={() => updatePaymentTermMutation.mutate({ 
                    id: editingPaymentTerm.id, 
                    data: { 
                      name: editingPaymentTerm.name, 
                      dueValue: editingPaymentTerm.dueValue, 
                      dueType: editingPaymentTerm.dueType 
                    } 
                  })}
                  disabled={!editingPaymentTerm.name || updatePaymentTermMutation.isPending}
                  data-testid="button-save-edit-payment-term"
                >
                  {updatePaymentTermMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : "Save"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Units & Currency</CardTitle>
          <p className="text-sm text-muted-foreground">Default units of measure and currency formatting</p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <Label className="text-sm font-medium">Default Unit</Label>
              <Select 
                value={defaults.defaultUnit} 
                onValueChange={(value) => setDefaults({ ...defaults, defaultUnit: value })}
              >
                <SelectTrigger className="mt-1.5" data-testid="select-default-unit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {unitOptions.map(unit => (
                    <SelectItem key={unit} value={unit}>{unit}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-sm font-medium">Currency Symbol</Label>
              <Input
                value={defaults.currencySymbol}
                onChange={(e) => setDefaults({ ...defaults, currencySymbol: e.target.value })}
                className="mt-1.5"
                maxLength={3}
                data-testid="input-currency-symbol"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">Symbol Position</Label>
              <Select 
                value={defaults.currencyPosition} 
                onValueChange={(value) => setDefaults({ ...defaults, currencyPosition: value })}
              >
                <SelectTrigger className="mt-1.5" data-testid="select-currency-position">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="before">Before amount ($100)</SelectItem>
                  <SelectItem value="after">After amount (100$)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} className="bg-primary hover:bg-primary/90" data-testid="button-save-defaults">
          <Save className="h-4 w-4 mr-2" />
          Save Default Values
        </Button>
      </div>
    </div>
  );
}

const DEFAULT_CLIENT_INVOICE_TERMS = "This payment claim is in accordance with your building contract and considers any adjustments to the contract price by variations (as applicable) that have been agreed, signed and accepted.\n\n1. Invoices must be paid within the days stated within the building contract. Failure to pay by the due date may result in a notice of intention to suspend work and, if not resolved, may also result in termination of the contract.\n2. If any financial delays arise, the client must notify the builder immediately.\n3. This invoice is calculated from the contract amount.\n4. If you have any disputes about this invoice, notify the builder immediately.";

// Terms & Conditions Section (Buildern-style)
function TermsConditionsSection() {
  const { toast } = useToast();

  const { data: companySettings } = useQuery<{ termsAndConditions?: string; termsTemplates?: Array<{ id: string; name: string; content: string; defaultFor: string[] }> }>({
    queryKey: ["/api/company-settings"],
  });

  const saveTermsMutation = useMutation({
    mutationFn: async (content: string) => {
      return await apiRequest("/api/company-settings", "PATCH", { termsAndConditions: content });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Terms & Conditions saved" });
    },
    onError: () => {
      toast({ title: "Failed to save", variant: "destructive" });
    },
  });

  const saveTemplatesMutation = useMutation({
    mutationFn: async (updatedTemplates: Array<{ id: string; name: string; content: string; defaultFor: string[] }>) => {
      return await apiRequest("/api/company-settings", "PATCH", { termsTemplates: updatedTemplates });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Template saved" });
    },
    onError: () => {
      toast({ title: "Failed to save templates", variant: "destructive" });
    },
  });

  const clientInvoiceContent = companySettings?.termsAndConditions ?? DEFAULT_CLIENT_INVOICE_TERMS;

  const [templates, setTemplates] = useState<Array<{
    id: string;
    name: string;
    content: string;
    defaultFor: string[];
  }>>([]);

  useEffect(() => {
    if (companySettings?.termsTemplates) {
      setTemplates(companySettings.termsTemplates);
    }
  }, [companySettings?.termsTemplates]);

  const [editingTemplate, setEditingTemplate] = useState<typeof templates[0] | null>(null);
  const [editingClientInvoice, setEditingClientInvoice] = useState(false);
  const [isAddingTemplate, setIsAddingTemplate] = useState(false);

  const documentTypes = [
    { value: "client_invoices", label: "Client Invoices" },
    { value: "purchase_orders", label: "Purchase Orders" },
    { value: "rfqs", label: "RFQs" },
    { value: "quotes", label: "Quotes" },
    { value: "contracts", label: "Contracts" },
    { value: "variations", label: "Variations" }
  ];

  const handleSaveTemplate = (template: typeof templates[0]) => {
    let updated: typeof templates;
    if (editingTemplate) {
      updated = templates.map(t => t.id === template.id ? template : t);
    } else {
      updated = [...templates, { ...template, id: Date.now().toString() }];
    }
    setTemplates(updated);
    saveTemplatesMutation.mutate(updated);
    setEditingTemplate(null);
    setIsAddingTemplate(false);
  };

  const handleDeleteTemplate = (id: string) => {
    const updated = templates.filter(t => t.id !== id);
    setTemplates(updated);
    saveTemplatesMutation.mutate(updated);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold">Templates</h3>
          <p className="text-sm text-muted-foreground">Manage terms and conditions templates for different document types</p>
        </div>
        <Button 
          onClick={() => setIsAddingTemplate(true)} 
          className="bg-primary hover:bg-primary/90"
          data-testid="button-add-template"
        >
          <Plus className="h-4 w-4 mr-2" />
          Create a Template
        </Button>
      </div>

      {/* Template List */}
      <div className="space-y-3">
        {/* Client Invoices — DB-backed */}
        <Card className="border-2 hover-elevate">
          <CardContent className="p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h4 className="font-semibold text-sm">Client Invoices</h4>
                  <Badge variant="secondary" className="text-xs">Saved to company settings</Badge>
                </div>
                <p className="text-sm text-muted-foreground line-clamp-2 mt-1">
                  {clientInvoiceContent.substring(0, 150)}...
                </p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <Badge variant="secondary" className="text-xs">Client Invoices</Badge>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setEditingClientInvoice(true)}
                  data-testid="button-edit-template-client-invoices"
                >
                  <Edit className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {templates.map((template) => (
          <Card key={template.id} className="border-2 hover-elevate">
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold text-sm">{template.name}</h4>
                  <p className="text-sm text-muted-foreground line-clamp-2 mt-1">
                    {template.content.substring(0, 150)}...
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {template.defaultFor.map(docType => {
                      const docLabel = documentTypes.find(d => d.value === docType)?.label || docType;
                      return (
                        <Badge key={docType} variant="secondary" className="text-xs">
                          {docLabel}
                        </Badge>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setEditingTemplate(template)}
                    data-testid={`button-edit-template-${template.id}`}
                  >
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDeleteTemplate(template.id)}
                    data-testid={`button-delete-template-${template.id}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Client Invoices T&C editor modal */}
      {editingClientInvoice && (
        <ClientInvoiceTermsEditor
          initialContent={clientInvoiceContent}
          onSave={(content) => {
            saveTermsMutation.mutate(content);
            setEditingClientInvoice(false);
          }}
          onCancel={() => setEditingClientInvoice(false)}
          isSaving={saveTermsMutation.isPending}
        />
      )}

      {/* Edit/Add Template Modal */}
      {(editingTemplate || isAddingTemplate) && (
        <TermsTemplateEditor
          template={editingTemplate || { id: "", name: "", content: "", defaultFor: [] }}
          documentTypes={documentTypes}
          onSave={handleSaveTemplate}
          onCancel={() => { setEditingTemplate(null); setIsAddingTemplate(false); }}
        />
      )}
    </div>
  );
}

// Client Invoices T&C Editor (DB-backed)
function ClientInvoiceTermsEditor({
  initialContent,
  onSave,
  onCancel,
  isSaving,
}: {
  initialContent: string;
  onSave: (content: string) => void;
  onCancel: () => void;
  isSaving: boolean;
}) {
  const [content, setContent] = useState(initialContent);

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" data-testid="modal-client-invoice-terms-editor">
      <Card className="w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <CardHeader className="pb-4 flex-shrink-0">
          <CardTitle className="text-lg">Edit Client Invoice Terms & Conditions</CardTitle>
          <p className="text-sm text-muted-foreground mt-1">This text appears on all client invoices. Changes are saved to your company settings.</p>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto space-y-4">
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full min-h-[300px] p-3 border rounded-md text-sm resize-y focus:outline-none focus:ring-2 focus:ring-primary bg-background"
            placeholder="Enter your terms and conditions for client invoices..."
            data-testid="textarea-client-invoice-terms"
          />
        </CardContent>
        <div className="p-4 border-t flex justify-end gap-2 flex-shrink-0">
          <Button variant="outline" onClick={onCancel} data-testid="button-cancel-client-invoice-terms">
            Cancel
          </Button>
          <Button
            onClick={() => onSave(content)}
            disabled={isSaving}
            className="bg-primary hover:bg-primary/90"
            data-testid="button-save-client-invoice-terms"
          >
            {isSaving ? "Saving..." : "Save Terms"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

// Terms Template Editor Component
function TermsTemplateEditor({
  template,
  documentTypes,
  onSave,
  onCancel
}: {
  template: { id: string; name: string; content: string; defaultFor: string[] };
  documentTypes: { value: string; label: string }[];
  onSave: (template: { id: string; name: string; content: string; defaultFor: string[] }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(template.name);
  const [content, setContent] = useState(template.content);
  const [defaultFor, setDefaultFor] = useState<string[]>(template.defaultFor);

  const handleSubmit = () => {
    onSave({ id: template.id, name, content, defaultFor });
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" data-testid="modal-template-editor">
      <Card className="w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <CardHeader className="pb-4 flex-shrink-0">
          <CardTitle className="text-lg">
            {template.id ? "Edit the Terms and Conditions Template" : "Create Terms and Conditions Template"}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto space-y-4">
          <div>
            <Label className="text-sm font-medium">Template Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Client Invoices"
              className="mt-1.5"
              data-testid="input-template-name"
            />
          </div>

          <div>
            <Label className="text-sm font-medium">Create from scratch</Label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1.5 w-full min-h-[200px] p-3 border-2 rounded-md text-sm resize-y focus:outline-none focus:ring-2 focus:ring-primary bg-background"
              placeholder="Enter your terms and conditions..."
              data-testid="textarea-template-content"
            />
          </div>

          <div>
            <Label className="text-sm font-medium">Default for</Label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {documentTypes.map(docType => (
                <Button
                  key={docType.value}
                  variant={defaultFor.includes(docType.value) ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    if (defaultFor.includes(docType.value)) {
                      setDefaultFor(defaultFor.filter(d => d !== docType.value));
                    } else {
                      setDefaultFor([...defaultFor, docType.value]);
                    }
                  }}
                  className={defaultFor.includes(docType.value) ? "bg-primary hover:bg-primary/90" : ""}
                  data-testid={`toggle-doctype-${docType.value}`}
                >
                  {docType.label}
                  {defaultFor.includes(docType.value) && <X className="h-3 w-3 ml-1" />}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
        <div className="p-4 border-t flex justify-end gap-2 flex-shrink-0">
          <Button variant="outline" onClick={onCancel} data-testid="button-cancel-template">
            Cancel
          </Button>
          <Button 
            onClick={handleSubmit} 
            className="bg-primary hover:bg-primary/90"
            data-testid="button-save-template"
          >
            <Save className="h-4 w-4 mr-2" />
            Save
          </Button>
        </div>
      </Card>
    </div>
  );
}

// Activity Feed Section Component
function ActivitySection() {
  const { toast } = useToast();
  
  // Activity types with labels, descriptions, and icons
  const ACTIVITY_TYPES = [
    { 
      key: "task", 
      label: "Tasks", 
      description: "Task creation, updates, and completion",
      icon: CheckSquare
    },
    { 
      key: "estimate", 
      label: "Estimates", 
      description: "Estimate creation and updates",
      icon: ClipboardList
    },
    { 
      key: "bill", 
      label: "Bills", 
      description: "Bill creation, updates, and payments",
      icon: Receipt
    },
    { 
      key: "variation", 
      label: "Variations", 
      description: "Variation creation, approval, and status changes",
      icon: FileCheck
    },
    { 
      key: "invoice", 
      label: "Invoices", 
      description: "Client invoice creation and payment tracking",
      icon: FileText
    },
    { 
      key: "proposal", 
      label: "Proposals", 
      description: "Proposal creation and status updates",
      icon: FileText
    },
    { 
      key: "project", 
      label: "Projects", 
      description: "Project creation and major updates",
      icon: Folder
    },
    { 
      key: "site_diary", 
      label: "Site Diary", 
      description: "Daily site diary entries",
      icon: StickyNote
    },
    { 
      key: "schedule", 
      label: "Schedule", 
      description: "Schedule item changes and updates",
      icon: Calendar
    },
    { 
      key: "other", 
      label: "Other", 
      description: "Miscellaneous activity items",
      icon: MoreHorizontal
    }
  ];

  // Fetch company settings to get current activity visibility
  const { data: companySettings, isLoading } = useQuery<CompanySettings>({
    queryKey: ["/api/company-settings"],
  });

  // Local state for visibility toggles (default all visible)
  const [visibilityState, setVisibilityState] = useState<Record<string, boolean>>(() => {
    const defaults: Record<string, boolean> = {};
    ACTIVITY_TYPES.forEach(type => {
      defaults[type.key] = true; // Default all visible
    });
    return defaults;
  });

  // Update local state when settings are loaded
  useEffect(() => {
    if (companySettings?.activityTypesVisible) {
      const savedVisibility = companySettings.activityTypesVisible as Record<string, boolean>;
      setVisibilityState(prev => {
        const merged = { ...prev };
        Object.keys(savedVisibility).forEach(key => {
          merged[key] = savedVisibility[key];
        });
        return merged;
      });
    }
  }, [companySettings]);

  // Mutation to save activity visibility settings
  const updateVisibilityMutation = useMutation({
    mutationFn: async (newVisibility: Record<string, boolean>) => {
      const response = await apiRequest("/api/company-settings", "PATCH", {
        activityTypesVisible: newVisibility
      });
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/company-settings"] });
      toast({ title: "Activity visibility settings saved" });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to save settings",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleToggle = (key: string, value: boolean) => {
    const newState = { ...visibilityState, [key]: value };
    setVisibilityState(newState);
    updateVisibilityMutation.mutate(newState);
  };

  const handleEnableAll = () => {
    const allEnabled: Record<string, boolean> = {};
    ACTIVITY_TYPES.forEach(type => {
      allEnabled[type.key] = true;
    });
    setVisibilityState(allEnabled);
    updateVisibilityMutation.mutate(allEnabled);
  };

  const handleDisableAll = () => {
    const allDisabled: Record<string, boolean> = {};
    ACTIVITY_TYPES.forEach(type => {
      allDisabled[type.key] = false;
    });
    setVisibilityState(allDisabled);
    updateVisibilityMutation.mutate(allDisabled);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full"></div>
      </div>
    );
  }

  const enabledCount = Object.values(visibilityState).filter(Boolean).length;

  return (
    <div className="space-y-6">
      <Card className="border-2">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-semibold">Activity Feed Items</CardTitle>
              <p className="text-sm text-muted-foreground mt-1">
                Select which types of activities appear in the activity feed. {enabledCount} of {ACTIVITY_TYPES.length} enabled.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button 
                variant="outline" 
                size="sm" 
                onClick={handleEnableAll}
                disabled={updateVisibilityMutation.isPending}
                data-testid="button-enable-all"
              >
                Enable All
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={handleDisableAll}
                disabled={updateVisibilityMutation.isPending}
                data-testid="button-disable-all"
              >
                Disable All
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="space-y-1">
            {ACTIVITY_TYPES.map((type) => {
              const Icon = type.icon;
              const isEnabled = visibilityState[type.key] ?? true;
              
              return (
                <div 
                  key={type.key}
                  className={`flex items-center justify-between p-3 rounded-lg transition-colors ${
                    isEnabled ? "bg-background" : "bg-muted/30"
                  }`}
                  data-testid={`activity-type-${type.key}`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-md flex items-center justify-center ${
                      isEnabled ? "bg-primary/15" : "bg-muted"
                    }`}>
                      <Icon className={`h-4 w-4 ${
                        isEnabled ? "text-primary" : "text-muted-foreground"
                      }`} />
                    </div>
                    <div>
                      <p className={`text-sm font-medium ${
                        isEnabled ? "text-foreground" : "text-muted-foreground"
                      }`}>
                        {type.label}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {type.description}
                      </p>
                    </div>
                  </div>
                  <Switch
                    checked={isEnabled}
                    onCheckedChange={(checked) => handleToggle(type.key, checked)}
                    disabled={updateVisibilityMutation.isPending}
                    data-testid={`switch-activity-${type.key}`}
                  />
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="border-2 bg-muted/20">
        <CardContent className="py-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
            <div>
              <p className="text-sm font-medium">About Activity Visibility</p>
              <p className="text-sm text-muted-foreground mt-1">
                Changes take effect immediately. Disabled activity types will be hidden from the activity feed 
                across all projects. This setting applies company-wide.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// Data Maintenance Section Component
function MaintenanceSection() {
  const { toast } = useToast();
  const [isFixingPhases, setIsFixingPhases] = useState(false);

  const fixPhasesMutation = useMutation({
    mutationFn: async () => {
      return await apiRequest("/api/projects/fix-phases", "POST", {});
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      const details = [
        `Fixed: ${data.updatedProjects || 0}`,
        `Already correct: ${data.alreadyCorrect || 0}`,
        `No status: ${data.noStatus || 0}`,
        `No mapping: ${data.noMapping || 0}`,
        `Total: ${data.totalProjects || 0}`
      ].join(' | ');
      toast({ 
        title: "Project phases updated",
        description: details
      });
      console.log("[fix-phases] Full response:", data);
      setIsFixingPhases(false);
    },
    onError: (error: any) => {
      toast({
        title: "Failed to update phases",
        description: error.message,
        variant: "destructive",
      });
      setIsFixingPhases(false);
    },
  });

  const handleFixPhases = () => {
    setIsFixingPhases(true);
    fixPhasesMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <Card className="border-2">
        <CardHeader className="pb-4">
          <CardTitle className="text-base font-semibold">Data Maintenance</CardTitle>
          <p className="text-sm text-muted-foreground mt-1">
            Run maintenance tasks to fix data issues or sync values across your projects.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between p-4 rounded-lg border bg-background">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-md flex items-center justify-center bg-primary/15">
                <Folder className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm font-medium">Fix Project Phases</p>
                <p className="text-xs text-muted-foreground">
                  Updates all projects' system phase to match their current status. 
                  Run this if projects appear in the wrong phase in the project dropdown.
                </p>
              </div>
            </div>
            <Button 
              variant="outline"
              onClick={handleFixPhases}
              disabled={fixPhasesMutation.isPending || isFixingPhases}
              data-testid="button-fix-phases"
            >
              {fixPhasesMutation.isPending ? (
                <>
                  <div className="animate-spin h-4 w-4 border-2 border-current border-t-transparent rounded-full mr-2" />
                  Fixing...
                </>
              ) : (
                "Run Fix"
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2 bg-muted/20">
        <CardContent className="py-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
            <div>
              <p className="text-sm font-medium">About Data Maintenance</p>
              <p className="text-sm text-muted-foreground mt-1">
                These maintenance tasks help keep your data in sync. They are safe to run 
                and will not delete any data. Changes take effect immediately.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// Field Settings Section Component  
function FieldSettingsSection() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("notes");
  const [isAddingField, setIsAddingField] = useState(false);
  const [editingField, setEditingField] = useState<CustomFieldDef | null>(null);
  const [deletingField, setDeletingField] = useState<CustomFieldDef | null>(null);

  // Fetch custom field definitions
  const { data: customFields = [], isLoading: isLoadingFields } = useQuery<CustomFieldDef[]>({
    queryKey: ["/api/custom-field-defs"],
  });

  // Form for adding/editing fields
  const fieldForm = useForm<InsertCustomFieldDef>({
    resolver: zodResolver(insertCustomFieldDefSchema),
    defaultValues: {
      key: "",
      label: "",
      type: "text",
      required: false,
      order: 0,
      isActive: true
    }
  });

  // Create custom field mutation
  const createFieldMutation = useMutation({
    mutationFn: async (data: InsertCustomFieldDef) => {
      const response = await apiRequest("/api/custom-field-defs", "POST", data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-field-defs"] });
      toast({ title: "Custom field created successfully" });
      setIsAddingField(false);
      fieldForm.reset();
    },
    onError: (error: any) => {
      toast({ 
        title: "Error creating field", 
        description: error.message || "Failed to create custom field",
        variant: "destructive" 
      });
    }
  });

  // Update custom field mutation
  const updateFieldMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<InsertCustomFieldDef> }) => {
      const response = await apiRequest(`/api/custom-field-defs/${id}`, "PATCH", data);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-field-defs"] });
      toast({ title: "Custom field updated successfully" });
      setEditingField(null);
      fieldForm.reset();
    },
    onError: (error: any) => {
      toast({ 
        title: "Error updating field", 
        description: error.message || "Failed to update custom field",
        variant: "destructive" 
      });
    }
  });

  // Delete custom field mutation
  const deleteFieldMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest(`/api/custom-field-defs/${id}`, "DELETE");
      return true;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/custom-field-defs"] });
      toast({ title: "Custom field deleted successfully" });
      setDeletingField(null);
    },
    onError: (error: any) => {
      toast({ 
        title: "Error deleting field", 
        description: error.message || "Failed to delete custom field",
        variant: "destructive" 
      });
    }
  });

  // Form submission handlers
  const handleAddField = (data: InsertCustomFieldDef) => {
    createFieldMutation.mutate(data);
  };

  const handleEditField = (data: InsertCustomFieldDef) => {
    if (editingField) {
      updateFieldMutation.mutate({ id: editingField.id, data });
    }
  };

  const handleDeleteField = () => {
    if (deletingField) {
      deleteFieldMutation.mutate(deletingField.id);
    }
  };

  // Reset form when editing changes
  useEffect(() => {
    if (editingField) {
      fieldForm.reset({
        key: editingField.key,
        label: editingField.label,
        type: editingField.type as "text" | "select",
        required: editingField.required,
        order: editingField.order
      });
    } else {
      fieldForm.reset({
        key: "",
        label: "",
        type: "text",
        required: false,
        order: 0
      });
    }
  }, [editingField, fieldForm]);

  // Filter fields by section
  const notesFields = customFields; // For now, all custom fields apply to notes and tasks
  const tasksFields = customFields; 

  const fieldSections = [
    {
      id: "notes",
      label: "Notes",
      icon: StickyNote,
      description: "View how custom fields appear in notes and templates",
      fields: customFields
    },
    {
      id: "tasks", 
      label: "Tasks",
      icon: CheckSquare,
      description: "View how custom fields appear in tasks and project items", 
      fields: customFields
    }
  ];

  if (isLoadingFields) {
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="flex items-center justify-center py-12">
            <div className="text-center">
              <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
              <p className="text-muted-foreground">Loading custom fields...</p>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Field Settings Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          {fieldSections.map((section) => (
            <TabsTrigger key={section.id} value={section.id} data-testid={`tab-${section.id}`}>
              <section.icon className="h-4 w-4 mr-2" />
              {section.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {fieldSections.map((section) => (
          <TabsContent key={section.id} value={section.id}>
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <section.icon className="h-5 w-5" />
                      {section.label} - Custom Fields
                    </CardTitle>
                    <p className="text-sm text-muted-foreground mt-1">
                      {section.description}
                    </p>
                    <p className="text-xs text-status-warning bg-status-warning-bg border border-status-warning/30 rounded px-2 py-1 mt-2">
                      Note: Custom fields are shared across all notes and tasks
                    </p>
                  </div>
                  <Button
                    onClick={() => setIsAddingField(true)}
                    size="sm"
                    data-testid={`button-add-field-${section.id}`}
                    disabled={section.fields.length >= 4}
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Add Field
                  </Button>
                </div>
                {section.fields.length >= 4 && (
                  <Badge variant="outline" className="w-fit">
                    Maximum 4 custom fields allowed
                  </Badge>
                )}
              </CardHeader>
              <CardContent>
                {section.fields.length === 0 ? (
                  <div className="text-center py-8">
                    <section.icon className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                    <h3 className="text-lg font-medium mb-2">No custom fields</h3>
                    <p className="text-muted-foreground mb-4">
                      Add custom fields to capture additional information for your {section.label.toLowerCase()}.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {section.fields.map((field, index) => (
                      <div
                        key={field.id}
                        className="flex items-center justify-between p-4 border rounded-lg hover-elevate"
                        data-testid={`field-item-${field.id}`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-2">
                            {field.type === 'text' ? (
                              <Type className="h-4 w-4 text-muted-foreground" />
                            ) : (
                              <List className="h-4 w-4 text-muted-foreground" />
                            )}
                            <div>
                              <div className="font-medium">{field.label}</div>
                              <div className="text-sm text-muted-foreground">
                                {field.type === 'text' ? 'Text field' : 'Select dropdown'}
                                {field.required && ' • Required'}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setEditingField(field)}
                            data-testid={index === 0 ? "button-edit-field" : `button-edit-field-${field.id}`}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeletingField(field)}
                            data-testid={index === 0 ? "button-delete-field" : `button-delete-field-${field.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        ))}
      </Tabs>

      {/* Add Field Modal */}
      {isAddingField && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" data-testid="modal-add-field">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle>Add Custom Field</CardTitle>
              <p className="text-sm text-muted-foreground">
                Create a new custom field for notes and tasks
              </p>
            </CardHeader>
            <CardContent>
              <Form {...fieldForm}>
                <form onSubmit={fieldForm.handleSubmit(handleAddField)} className="space-y-4">
                  <FormField
                    control={fieldForm.control}
                    name="key"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Field Key</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="field_name"
                            data-testid="input-field-key"
                          />
                        </FormControl>
                        <FormMessage />
                        <p className="text-xs text-muted-foreground">
                          Used internally (lowercase, underscores only)
                        </p>
                      </FormItem>
                    )}
                  />
                  
                  <FormField
                    control={fieldForm.control}
                    name="label"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Display Label</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="Field Name"
                            data-testid="input-field-label"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={fieldForm.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Field Type</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger data-testid="select-field-type">
                              <SelectValue placeholder="Select field type" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="text">Text Input</SelectItem>
                            <SelectItem value="select">Dropdown Select</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={fieldForm.control}
                    name="required"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center space-x-3 space-y-0">
                        <FormControl>
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            data-testid="checkbox-field-required"
                          />
                        </FormControl>
                        <div className="space-y-1 leading-none">
                          <FormLabel>Required field</FormLabel>
                          <p className="text-xs text-muted-foreground">
                            Users must fill this field
                          </p>
                        </div>
                      </FormItem>
                    )}
                  />

                  <div className="flex justify-end gap-2 pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setIsAddingField(false)}
                      data-testid="button-cancel-add-field"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={createFieldMutation.isPending}
                      data-testid="button-save-add-field"
                    >
                      {createFieldMutation.isPending ? (
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                      ) : null}
                      Add Field
                    </Button>
                  </div>
                </form>
              </Form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Edit Field Modal */}
      {editingField && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" data-testid="modal-edit-field">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle>Edit Custom Field</CardTitle>
              <p className="text-sm text-muted-foreground">
                Update the custom field details
              </p>
            </CardHeader>
            <CardContent>
              <Form {...fieldForm}>
                <form onSubmit={fieldForm.handleSubmit(handleEditField)} className="space-y-4">
                  <FormField
                    control={fieldForm.control}
                    name="key"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Field Key</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            disabled
                            data-testid="input-edit-field-key"
                          />
                        </FormControl>
                        <p className="text-xs text-muted-foreground">
                          Field key cannot be changed after creation
                        </p>
                      </FormItem>
                    )}
                  />
                  
                  <FormField
                    control={fieldForm.control}
                    name="label"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Display Label</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder="Field Name"
                            data-testid="input-edit-field-label"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={fieldForm.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Field Type</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger data-testid="select-edit-field-type">
                              <SelectValue placeholder="Select field type" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="text">Text Input</SelectItem>
                            <SelectItem value="select">Dropdown Select</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={fieldForm.control}
                    name="required"
                    render={({ field }) => (
                      <FormItem className="flex flex-row items-center space-x-3 space-y-0">
                        <FormControl>
                          <Checkbox
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            data-testid="checkbox-edit-field-required"
                          />
                        </FormControl>
                        <div className="space-y-1 leading-none">
                          <FormLabel>Required field</FormLabel>
                          <p className="text-xs text-muted-foreground">
                            Users must fill this field
                          </p>
                        </div>
                      </FormItem>
                    )}
                  />

                  <div className="flex justify-end gap-2 pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setEditingField(null)}
                      data-testid="button-cancel-edit-field"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={updateFieldMutation.isPending}
                      data-testid="button-save-edit-field"
                    >
                      {updateFieldMutation.isPending ? (
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                      ) : null}
                      Update Field
                    </Button>
                  </div>
                </form>
              </Form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingField && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" data-testid="modal-delete-field">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-destructive">
                <Trash2 className="h-5 w-5" />
                Delete Custom Field
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                This action cannot be undone. This will permanently delete the custom field.
              </p>
            </CardHeader>
            <CardContent>
              <div className="bg-muted p-3 rounded-lg mb-4">
                <div className="font-medium">{deletingField.label}</div>
                <div className="text-sm text-muted-foreground">
                  {deletingField.type === 'text' ? 'Text field' : 'Select dropdown'}
                  {deletingField.required && ' • Required'}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setDeletingField(null)}
                  data-testid="button-cancel-delete-field"
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  onClick={handleDeleteField}
                  disabled={deleteFieldMutation.isPending}
                  data-testid="button-confirm-delete-field"
                >
                  {deleteFieldMutation.isPending ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                  ) : null}
                  Delete Field
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

// Sortable Item Component for Drag and Drop
interface SortableItemProps {
  id: string;
  option: {
    id?: string;
    key: string;
    name: string;
    color: string | null;
    isActive: boolean;
    isDefault: boolean;
    isCompleted: boolean;
    sortOrder: number;
    categoryId: string;
  };
  index: number;
  handleOptionChange: (index: number, field: string, value: any) => void;
  handleRemoveOption: (index: number) => void;
  colorOptions: string[];
  options: any[];
  setOptions: (options: any[]) => void;
  setIsDirty: (dirty: boolean) => void;
}

function SortableItem({ 
  id, 
  option, 
  index, 
  handleOptionChange, 
  handleRemoveOption, 
  colorOptions,
  options,
  setOptions,
  setIsDirty
}: SortableItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-4 p-4 border rounded-lg hover-elevate bg-card"
      data-testid={`option-row-${index}`}
    >
      {/* Drag Handle */}
      <div className="flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="cursor-grab active:cursor-grabbing h-8 w-8"
          {...attributes}
          {...listeners}
          data-testid={`drag-handle-${index}`}
        >
          <GripVertical className="h-5 w-5 text-muted-foreground" />
        </Button>
      </div>

      {/* Color Picker */}
      <div className="flex-shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              className="w-10 h-10 rounded-md border-2 p-0 shadow-sm"
              style={{ backgroundColor: option.color || "#6B7280" }}
              data-testid={`color-select-${index}`}
            >
              <span className="sr-only">Select color</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56 p-3" align="start">
            <div className="grid grid-cols-6 gap-2">
              {colorOptions.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => handleOptionChange(index, "color", color)}
                  className="w-8 h-8 rounded-md border-2 hover:scale-110 transition-transform shadow-sm"
                  style={{ backgroundColor: color }}
                  title={color}
                  data-testid={`color-option-${color.replace('#', '')}`}
                >
                  <span className="sr-only">{color}</span>
                </button>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Name Input */}
      <div className="flex-1 min-w-[180px]">
        <Input
          value={option.name}
          onChange={(e) => handleOptionChange(index, "name", e.target.value)}
          className="h-9"
          placeholder="Option name"
          data-testid={`name-input-${index}`}
        />
      </div>

      {/* Key Input */}
      <div className="flex-1 min-w-[180px]">
        <Input
          value={option.key}
          onChange={(e) => handleOptionChange(index, "key", e.target.value)}
          className="h-9 font-mono text-sm"
          placeholder="option_key"
          data-testid={`key-input-${index}`}
        />
      </div>

      {/* Active Toggle */}
      <div className="flex-shrink-0 flex items-center justify-center w-16">
        <Checkbox
          checked={option.isActive}
          onCheckedChange={(checked) => handleOptionChange(index, "isActive", checked)}
          data-testid={`active-checkbox-${index}`}
        />
      </div>

      {/* Default Toggle */}
      <div className="flex-shrink-0 flex items-center justify-center w-16">
        <Checkbox
          checked={option.isDefault}
          onCheckedChange={(checked) => {
            // Only allow one default option per category
            const updated = options.map((opt, i) => ({
              ...opt,
              isDefault: i === index ? (checked as boolean) : false
            }));
            setOptions(updated);
            setIsDirty(true);
          }}
          data-testid={`default-checkbox-${index}`}
        />
      </div>

      {/* Completed Toggle */}
      <div className="flex-shrink-0 flex items-center justify-center w-16">
        <Checkbox
          checked={option.isCompleted}
          onCheckedChange={(checked) => {
            // Only allow one completed option per category
            const updated = options.map((opt, i) => ({
              ...opt,
              isCompleted: i === index ? (checked as boolean) : false
            }));
            setOptions(updated);
            setIsDirty(true);
          }}
          data-testid={`completed-checkbox-${index}`}
        />
      </div>

      {/* Remove Button */}
      <div className="flex-shrink-0">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => handleRemoveOption(index)}
          className="h-6 w-6 p-0"
          data-testid={`remove-button-${index}`}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

// Field Categories Section Component (Buildern-style master-detail interface)
function FieldCategoriesSection() {
  const { toast } = useToast();
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [isDirty, setIsDirty] = useState(false);
  interface LocalOption {
    id?: string;
    key: string;
    name: string;
    color: string | null;
    isActive: boolean;
    isDefault: boolean;
    isCompleted: boolean;
    sortOrder: number;
    categoryId: string;
    createdAt?: Date;
    updatedAt?: Date;
  }
  
  const [options, setOptions] = useState<LocalOption[]>([]);
  
  // Fetch field categories
  const { data: categories = [], isLoading: isLoadingCategories } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
  });

  // Auto-select first category if none selected
  useEffect(() => {
    if (categories.length > 0 && !selectedCategoryId) {
      setSelectedCategoryId(categories[0].id);
    }
  }, [categories, selectedCategoryId]);

  // Fetch options for selected category
  const selectedCategory = categories.find((cat: FieldCategoryWithOptions) => cat.id === selectedCategoryId);

  useEffect(() => {
    if (selectedCategory?.options) {
      setOptions(selectedCategory.options.map((opt: FieldOption) => ({
        id: opt.id,
        key: opt.key,
        name: opt.name,
        color: opt.color || "#6B7280",
        isActive: opt.isActive ?? true,
        isDefault: opt.isDefault ?? false,
        isCompleted: opt.isCompleted ?? false,
        sortOrder: opt.sortOrder ?? 0,
        categoryId: opt.categoryId
      })));
      setIsDirty(false);
    }
  }, [selectedCategory]);

  // Batch update options mutation
  const updateOptionsMutation = useMutation({
    mutationFn: async (optionsData: any[]) => {
      if (!selectedCategoryId) throw new Error("No category selected");
      const response = await apiRequest(`/api/field-categories/${selectedCategoryId}/options/batch`, "POST", optionsData);
      return response;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/field-categories"] });
      toast({ title: "Field options updated successfully" });
      setIsDirty(false);
    },
    onError: (error: any) => {
      // Handle 401 authentication errors specifically
      if (error.message?.includes('401') || error.message?.includes('Authentication required')) {
        toast({ 
          title: "Authentication required", 
          description: "Please log in with admin privileges to save field options",
          variant: "destructive" 
        });
      } else {
        toast({ 
          title: "Error updating options", 
          description: error.message || "Failed to update field options",
          variant: "destructive" 
        });
      }
    }
  });

  const handleSaveChanges = () => {
    updateOptionsMutation.mutate(options);
  };

  const handleDiscardChanges = () => {
    if (selectedCategory?.options) {
      setOptions(selectedCategory.options.map((opt: FieldOption) => ({
        id: opt.id,
        key: opt.key,
        name: opt.name,
        color: opt.color || "#6B7280",
        isActive: opt.isActive ?? true,
        isDefault: opt.isDefault ?? false,
        isCompleted: opt.isCompleted ?? false,
        sortOrder: opt.sortOrder ?? 0,
        categoryId: opt.categoryId
      })));
      setIsDirty(false);
    }
  };

  const handleOptionChange = (index: number, field: string, value: any) => {
    const updated = [...options];
    updated[index] = { ...updated[index], [field]: value };
    setOptions(updated);
    setIsDirty(true);
  };

  const handleAddOption = () => {
    if (!selectedCategoryId) return;
    
    const newOption: LocalOption = {
      key: `new_option_${Date.now()}`,
      name: "New Option",
      color: "#6B7280",
      isActive: true,
      isDefault: false,
      isCompleted: false,
      sortOrder: options.length,
      categoryId: selectedCategoryId
    };
    setOptions([...options, newOption]);
    setIsDirty(true);
  };

  const handleRemoveOption = (index: number) => {
    const updated = options.filter((_, i) => i !== index);
    setOptions(updated);
    setIsDirty(true);
  };

  const colorOptions = MORADA_PALETTE_HEXES;

  // Drag and drop sensors
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Handle drag end event
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (active.id !== over?.id) {
      const oldIndex = options.findIndex((option) => option.id === active.id || `option-${options.indexOf(option)}` === active.id);
      const newIndex = options.findIndex((option) => option.id === over?.id || `option-${options.indexOf(option)}` === over?.id);

      if (oldIndex !== -1 && newIndex !== -1) {
        const newOptions = arrayMove(options, oldIndex, newIndex);
        // Update sortOrder values based on new positions
        const updatedOptions = newOptions.map((option, index) => ({
          ...option,
          sortOrder: index
        }));
        setOptions(updatedOptions);
        setIsDirty(true);
      }
    }
  };

  if (isLoadingCategories) {
    return (
      <div className="text-center py-12">
        <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full mx-auto mb-4"></div>
        <p className="text-muted-foreground">Loading field categories...</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-start justify-between pb-4 mb-6 border-b flex-shrink-0">
        <div>
          <h2 className="text-lg font-semibold tracking-tight mb-1" data-testid="heading-field-settings">Field Settings</h2>
          <p className="text-sm text-muted-foreground">
            Manage predefined field categories and their options
          </p>
        </div>
        {isDirty && (
          <div className="flex gap-3">
            <Button 
              variant="outline" 
              onClick={handleDiscardChanges}
              data-testid="button-discard-changes"
            >
              <X className="h-4 w-4 mr-2" />
              Discard Changes
            </Button>
            <Button 
              onClick={handleSaveChanges}
              disabled={updateOptionsMutation.isPending}
              data-testid="button-save-changes"
            >
              {updateOptionsMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              {updateOptionsMutation.isPending ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        )}
      </div>

      <div className="flex gap-8 flex-1 overflow-hidden min-h-0">
        {/* Master Panel - Category List */}
        <Card className="w-96 flex-shrink-0 shadow-sm flex flex-col" data-testid="card-categories-master">
          <CardHeader className="pb-4 flex-shrink-0">
            <CardTitle className="text-lg" data-testid="title-field-categories">Field Categories</CardTitle>
            <p className="text-sm text-muted-foreground">
              Select a category to manage its options
            </p>
          </CardHeader>
          <CardContent className="p-0 flex-1 overflow-hidden">
            <div className="space-y-1 px-3 pb-3 overflow-y-auto h-full">
              {categories.map((category: FieldCategoryWithOptions) => (
                <button
                  key={category.id}
                  onClick={() => setSelectedCategoryId(category.id)}
                  className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-all ${
                    selectedCategoryId === category.id 
                      ? "bg-primary text-primary-foreground shadow-md" 
                      : "hover-elevate"
                  }`}
                  data-testid={`category-${category.key}`}
                >
                  <div className="flex-1">
                    <p className="font-semibold">{category.label}</p>
                    <p className={`text-xs mt-0.5 ${selectedCategoryId === category.id ? 'opacity-90' : 'text-muted-foreground'}`}>
                      {category.options?.length || 0} option{category.options?.length !== 1 ? 's' : ''}
                    </p>
                  </div>
                  <List className="h-5 w-5 opacity-70" />
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Detail Panel - Options Table */}
        <Card className="flex-1 shadow-sm flex flex-col" data-testid="card-options-detail">
          <CardHeader className="pb-5 flex-shrink-0">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-xl font-bold" data-testid="title-selected-category">
                  {selectedCategory?.label || "Select a Category"}
                </CardTitle>
                <p className="text-sm text-muted-foreground mt-1">
                  Manage options for this field category
                </p>
              </div>
              <Button 
                onClick={handleAddOption}
                data-testid="button-add-option"
              >
                <Plus className="h-4 w-4 mr-2" />
                Add Option
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-2 flex-1 overflow-hidden">
            {options.length === 0 ? (
              <div className="text-center py-16">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted mb-4">
                  <List className="h-8 w-8 text-muted-foreground" />
                </div>
                <h3 className="text-lg font-semibold mb-2">No Options Yet</h3>
                <p className="text-muted-foreground mb-6 max-w-sm mx-auto">
                  This category has no options yet. Add your first option to get started.
                </p>
                <Button 
                  onClick={handleAddOption}
                  data-testid="button-add-first-option"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add First Option
                </Button>
              </div>
            ) : (
              <div className="flex flex-col h-full overflow-hidden">
                <div className="flex items-center gap-4 px-4 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b bg-card flex-shrink-0">
                  <div className="flex-shrink-0 w-8"></div>
                  <div className="flex-shrink-0 w-10">Color</div>
                  <div className="flex-1 min-w-[180px]">Name</div>
                  <div className="flex-1 min-w-[180px]">Key</div>
                  <div className="flex-shrink-0 w-16 text-center">Active</div>
                  <div className="flex-shrink-0 w-16 text-center">Default</div>
                  <div className="flex-shrink-0 w-16 text-center">Done</div>
                  <div className="flex-shrink-0 w-9"></div>
                </div>
                <div className="flex-1 overflow-y-auto px-2 py-3 space-y-3">
                  <DndContext 
                    sensors={sensors} 
                    collisionDetection={closestCenter} 
                    onDragEnd={handleDragEnd}
                  >
                    <SortableContext 
                      items={options.map((option, index) => option.id || `option-${index}`)} 
                      strategy={verticalListSortingStrategy}
                    >
                      {options.map((option, index) => (
                        <SortableItem
                          key={option.id || `option-${index}`}
                          id={option.id || `option-${index}`}
                          option={option}
                          index={index}
                          handleOptionChange={handleOptionChange}
                          handleRemoveOption={handleRemoveOption}
                          colorOptions={colorOptions}
                          options={options}
                          setOptions={setOptions}
                          setIsDirty={setIsDirty}
                        />
                      ))}
                    </SortableContext>
                  </DndContext>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
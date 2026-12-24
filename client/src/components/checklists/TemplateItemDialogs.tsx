/** The template editor's dialogs: an item's options, and moving a checklist to another template. */
import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { type ChecklistTemplate, type ChecklistTemplateGroup, type ChecklistTemplateItem, type UserRole } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, CheckSquare, Type, CircleDot, ListChecks, X, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

// Item Form Dialog
const itemSchema = z.object({
  description: z.string().min(1, "Item description is required"),
  tooltip: z.string().optional(),
  responseType: z.enum(["checkbox", "text", "single_choice", "multiple_choice"]).default("checkbox"),
  responseOptions: z.array(z.string()).optional().default([]),
  assignedRoleId: z.string().nullable().optional(),
});

type ItemFormData = z.infer<typeof itemSchema>;

export function ItemFormDialog({
  open,
  onOpenChange,
  item,
  groupId,
  templateId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item?: ChecklistTemplateItem | null;
  groupId: string;
  templateId: string;
}) {
  const { toast } = useToast();
  const [newOption, setNewOption] = useState("");

  const { data: roles = [] } = useQuery<UserRole[]>({
    queryKey: ["/api/roles"],
    enabled: open,
  });

  const form = useForm<ItemFormData>({
    resolver: zodResolver(itemSchema),
    defaultValues: {
      description: item?.description || "",
      tooltip: item?.tooltip || "",
      responseType: (item?.responseType as ItemFormData["responseType"]) || "checkbox",
      responseOptions: (item?.responseOptions as string[]) || [],
      assignedRoleId: item?.assignedRoleId || null,
    },
  });

  const responseType = form.watch("responseType");
  const responseOptions = form.watch("responseOptions") || [];

  // Reset form when item changes
  useEffect(() => {
    if (open) {
      form.reset({
        description: item?.description || "",
        tooltip: item?.tooltip || "",
        responseType: (item?.responseType as ItemFormData["responseType"]) || "checkbox",
        responseOptions: (item?.responseOptions as string[]) || [],
        assignedRoleId: item?.assignedRoleId || null,
      });
      setNewOption("");
    }
  }, [item, open, form]);

  const addOption = () => {
    if (newOption.trim()) {
      const current = form.getValues("responseOptions") || [];
      form.setValue("responseOptions", [...current, newOption.trim()]);
      setNewOption("");
    }
  };

  const removeOption = (index: number) => {
    const current = form.getValues("responseOptions") || [];
    form.setValue("responseOptions", current.filter((_, i) => i !== index));
  };

  const createMutation = useMutation({
    mutationFn: async (data: ItemFormData) => {
      const url = item ? `/api/checklist-template-items/${item.id}` : "/api/checklist-template-items";
      const method = item ? 'PATCH' : 'POST';
      const body = item ? {
        description: data.description,
        tooltip: data.tooltip || null,
        responseType: data.responseType,
        responseOptions: data.responseOptions || [],
        assignedRoleId: data.assignedRoleId || null,
      } : {
        groupId,
        description: data.description,
        tooltip: data.tooltip || null,
        responseType: data.responseType,
        responseOptions: data.responseOptions || [],
        assignedRoleId: data.assignedRoleId || null,
        // No order: the server appends to the end of the group.
      };
      return await apiRequest(url, method, body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-template-items", templateId] });
      toast({
        title: item ? "Item updated" : "Item created",
        description: `The item has been ${item ? "updated" : "created"} successfully.`,
      });
      onOpenChange(false);
      form.reset();
    },
  });

  const onSubmit = (data: ItemFormData) => {
    createMutation.mutate(data);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{item ? "Edit" : "Add"} Item</DialogTitle>
          <DialogDescription>
            {item ? "Update" : "Create"} a checklist item
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Checklist Item</FormLabel>
                  <FormControl>
                    <Input 
                      placeholder="e.g., Check soil conditions" 
                      {...field} 
                      data-testid="input-item-description"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="tooltip"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Description (Optional)</FormLabel>
                  <FormControl>
                    <Textarea 
                      placeholder="Add extra details or notes..."
                      className="resize-none"
                      rows={2}
                      {...field} 
                      data-testid="input-item-tooltip"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="assignedRoleId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Assigned Role (Optional)</FormLabel>
                  <Select
                    value={field.value || "none"}
                    onValueChange={(v) => field.onChange(v === "none" ? null : v)}
                  >
                    <FormControl>
                      <SelectTrigger data-testid="select-assigned-role">
                        <SelectValue placeholder="No role assigned" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="none">No role assigned</SelectItem>
                      {roles.map((role) => (
                        <SelectItem key={role.id} value={role.id}>
                          {role.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="responseType"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Response Type</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger data-testid="select-response-type">
                        <SelectValue placeholder="Select response type" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="checkbox">
                        <div className="flex items-center gap-2">
                          <CheckSquare className="h-4 w-4" />
                          <span>Checkbox (Yes/No)</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="text">
                        <div className="flex items-center gap-2">
                          <Type className="h-4 w-4" />
                          <span>Text Response</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="single_choice">
                        <div className="flex items-center gap-2">
                          <CircleDot className="h-4 w-4" />
                          <span>Single Choice</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="multiple_choice">
                        <div className="flex items-center gap-2">
                          <ListChecks className="h-4 w-4" />
                          <span>Multiple Choice</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {(responseType === "single_choice" || responseType === "multiple_choice") && (
              <div className="space-y-2">
                <FormLabel>Answer Options</FormLabel>
                <div className="flex gap-2">
                  <Input
                    placeholder="e.g., Pass, Fail, N/A"
                    value={newOption}
                    onChange={(e) => setNewOption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addOption();
                      }
                    }}
                    data-testid="input-new-option"
                  />
                  <Button 
                    type="button" 
                    variant="outline" 
                    size="icon"
                    onClick={addOption}
                    data-testid="button-add-option"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {responseOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {responseOptions.map((option, index) => (
                      <Badge 
                        key={index} 
                        variant="secondary"
                        className="pl-2 pr-1 py-1 flex items-center gap-1"
                      >
                        {option}
                        <button
                          type="button"
                          onClick={() => removeOption(index)}
                          className="ml-1 hover:bg-muted rounded-full p-0.5"
                          data-testid={`button-remove-option-${index}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))}
                  </div>
                )}
                {(responseType === "single_choice" || responseType === "multiple_choice") && responseOptions.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    Add at least 2 options for {responseType === "single_choice" ? "single" : "multiple"} choice
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                data-testid="button-cancel"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createMutation.isPending}
                data-testid="button-save-item"
              >
                {createMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>) : item ? "Update" : "Create"}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export function MoveToGroupDialog({
  open,
  onOpenChange,
  sourceGroup,
  currentTemplateId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceGroup: ChecklistTemplateGroup | null;
  currentTemplateId: string;
}) {
  const { toast } = useToast();
  const [targetTemplateId, setTargetTemplateId] = useState<string>("");

  // Fetch all checklist groups (templates), excluding current one
  const { data: templates = [], isLoading } = useQuery<ChecklistTemplate[]>({
    queryKey: ["/api/checklist-templates"],
    enabled: open,
    staleTime: 30000,
  });

  // Filter out the current template - we only want to show OTHER checklist groups
  const availableTemplates = templates.filter((t) => t.id !== currentTemplateId);

  const selectedTemplate = availableTemplates.find((t) => t.id === targetTemplateId);

  const moveMutation = useMutation({
    mutationFn: async () => {
      if (!sourceGroup || !targetTemplateId) return;
      // Move the checklist (group) to a different checklist group (template)
      return await apiRequest(`/api/checklist-template-groups/${sourceGroup.id}/move-to-template`, 'POST', {
        targetTemplateId,
      });
    },
    onSuccess: () => {
      // Invalidate relevant queries
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-templates", currentTemplateId, "groups"] });
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-template-items", currentTemplateId] });
      if (selectedTemplate) {
        queryClient.invalidateQueries({ queryKey: ["/api/checklist-templates", selectedTemplate.id, "groups"] });
        queryClient.invalidateQueries({ queryKey: ["/api/checklist-template-items", selectedTemplate.id] });
      }
      toast({
        title: "Checklist moved",
        description: `"${sourceGroup?.name}" has been moved to "${selectedTemplate?.name}".`,
      });
      onOpenChange(false);
      setTargetTemplateId("");
    },
    onError: () => {
      toast({
        title: "Move failed",
        description: "Failed to move the checklist. Please try again.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move to Template</DialogTitle>
          <DialogDescription>
            Move "{sourceGroup?.name}" to a different template.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">Select destination template</label>
            <Select value={targetTemplateId} onValueChange={setTargetTemplateId} disabled={isLoading}>
              <SelectTrigger data-testid="select-target-group">
                <SelectValue placeholder={isLoading ? "Loading..." : "Choose a template..."} />
              </SelectTrigger>
              <SelectContent>
                {availableTemplates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {selectedTemplate && (
            <div className="p-3 bg-muted rounded-md text-sm">
              <p className="text-muted-foreground">
                "{sourceGroup?.name}" will be moved to "{selectedTemplate.name}"
              </p>
            </div>
          )}

          {!isLoading && availableTemplates.length === 0 && (
            <div className="p-3 bg-muted rounded-md text-sm text-center">
              <p className="text-muted-foreground">
                No other templates available. Create another template first.
              </p>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-move">
            Cancel
          </Button>
          <Button
            onClick={() => moveMutation.mutate()}
            disabled={!targetTemplateId || moveMutation.isPending}
            data-testid="button-confirm-move"
          >
            {moveMutation.isPending ? (<><Loader2 className="w-4 h-4 mr-2 animate-spin" />Moving...</>) : "Move"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

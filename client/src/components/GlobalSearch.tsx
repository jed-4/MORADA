import { useEffect, useState, useMemo } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { 
  Folder, 
  Users, 
  CheckSquare, 
  FileText,
  Building2,
  Palette,
  FileSearch,
  Receipt,
  ClipboardList,
  Calendar,
  Settings,
  User,
  Home,
  BookOpen
} from "lucide-react";
import { DialogTitle } from "@/components/ui/dialog";
import { usePermission } from "@/hooks/use-permission";
import { useDebounce } from "@/hooks/use-debounce";
import { useClientPortal } from "@/hooks/use-client-portal";
import { Marked, useKnowledgeSearch } from "@/components/knowledge/KnowledgeHome";
import { pageHref, trail, useKnowledgeTree } from "@/components/knowledge/knowledge";
import { apiRequest } from "@/lib/queryClient";
import { documentHref } from "@/lib/documentHref";
import { DOCUMENT_TYPE_INFO, displayNumber, type DocumentType } from "@shared/documentNumbers";
import type { Project, Contact, Task } from "@shared/schema";

interface DocumentHit {
  type: DocumentType;
  id: string;
  number: string;
  title: string | null;
  projectId: string | null;
  projectName: string | null;
}

interface GlobalSearchProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function GlobalSearch({ open, onOpenChange }: GlobalSearchProps) {
  const [, navigate] = useLocation();
  const [search, setSearch] = useState("");

  // Fetch data for search
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    enabled: open,
  });

  const { data: contacts = [] } = useQuery<Contact[]>({
    queryKey: ["/api/contacts"],
    enabled: open,
  });

  const { data: tasks = [] } = useQuery<Task[]>({
    queryKey: ["/api/tasks"],
    enabled: open,
  });

  // Knowledge Base pages come from the server: it searches the words inside
  // them and leaves out any page this person can't see.
  const { isClient } = useClientPortal();
  const seesKnowledge = usePermission("business.knowledge", "view") && !isClient;
  const knowledgeQuery = useDebounce(search.trim(), 200);
  const knowledge = useKnowledgeSearch(knowledgeQuery, open && seesKnowledge);
  const { pages: knowledgePages } = useKnowledgeTree(open && seesKnowledge);
  const knowledgeHits = search.trim() ? (knowledge.data?.hits ?? []).slice(0, 6) : [];
  // Documents are found by the server: by number, any part of it, or by project.
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setAsked(search.trim()), 200);
    return () => clearTimeout(t);
  }, [search]);
  const searching = asked.length >= 2;
  const { data: found, isFetching } = useQuery<DocumentHit[]>({
    queryKey: ["/api/document-search", asked],
    queryFn: () => apiRequest(`/api/document-search?q=${encodeURIComponent(asked)}`, "GET"),
    enabled: open && searching,
    staleTime: 0,
    placeholderData: (previous) => previous,
  });
  const documents = search.trim().length >= 2 && searching ? found ?? [] : [];
  const waiting = search.trim().length >= 2 && (isFetching || asked !== search.trim());

  // Filter results based on search
  const filteredProjects = useMemo(() => {
    if (!search.trim()) return projects.slice(0, 5);
    const query = search.toLowerCase();
    return projects
      .filter(p => 
        p.name.toLowerCase().includes(query) ||
        p.jobNumber?.toLowerCase().includes(query) ||
        p.description?.toLowerCase().includes(query)
      )
      .slice(0, 8);
  }, [projects, search]);

  const filteredContacts = useMemo(() => {
    if (!search.trim()) return contacts.slice(0, 5);
    const query = search.toLowerCase();
    return contacts
      .filter(c => 
        c.name?.toLowerCase().includes(query) ||
        c.company?.toLowerCase().includes(query) ||
        c.email?.toLowerCase().includes(query) ||
        c.firstName?.toLowerCase().includes(query) ||
        c.lastName?.toLowerCase().includes(query)
      )
      .slice(0, 8);
  }, [contacts, search]);

  const filteredTasks = useMemo(() => {
    if (!search.trim()) return tasks.slice(0, 5);
    const query = search.toLowerCase();
    return tasks
      .filter(t => 
        t.title.toLowerCase().includes(query) ||
        t.description?.toLowerCase().includes(query)
      )
      .slice(0, 8);
  }, [tasks, search]);

  // Quick navigation items
  const quickNavItems = [
    { name: "Dashboard", icon: Home, path: "/" },
    { name: "Projects", icon: Folder, path: "/business/projects" },
    { name: "Contacts", icon: Users, path: "/contacts" },
    { name: "Tasks", icon: CheckSquare, path: "/business/tasks" },
    { name: "Calendar", icon: Calendar, path: "/business/calendar" },
    { name: "Estimates", icon: FileText, path: "/business/estimates" },
    { name: "Bills", icon: Receipt, path: "/business/bills" },
    { name: "RFQs", icon: FileSearch, path: "/rfqs" },
    { name: "RFIs", icon: ClipboardList, path: "/business/rfis" },
    { name: "Selections", icon: Palette, path: "/business/selections" },
    { name: "Settings", icon: Settings, path: "/settings" },
    { name: "Profile", icon: User, path: "/profile" },
  ];

  const filteredNavItems = useMemo(() => {
    if (!search.trim()) return quickNavItems.slice(0, 6);
    const query = search.toLowerCase();
    return quickNavItems.filter(item => 
      item.name.toLowerCase().includes(query)
    );
  }, [search]);

  const handleSelect = (path: string) => {
    navigate(path);
    onOpenChange(false);
    setSearch("");
  };

  // Reset search when dialog closes
  useEffect(() => {
    if (!open) {
      setSearch("");
    }
  }, [open]);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} shouldFilter={false}>
      <DialogTitle className="sr-only">Search</DialogTitle>
      <CommandInput 
        placeholder="Search projects, documents by number, contacts, tasks..." 
        value={search}
        onValueChange={setSearch}
        data-testid="input-global-search"
      />
      <CommandList>
        <CommandEmpty>{waiting ? "Searching…" : "No results found."}</CommandEmpty>

        {knowledgeHits.length > 0 && (
          <CommandGroup heading="Knowledge Base">
            {knowledgeHits.map((hit) => {
              const page = knowledgePages.find((p) => p.id === hit.id);
              const where = trail(knowledgePages, page?.parentId ?? null).map((p) => p.title).join(" / ");
              return (
                <CommandItem
                  key={hit.id}
                  // Already matched on the server, typos and all: carrying the
                  // typed words keeps this list from filtering it out again.
                  value={`${search} ${hit.id}`}
                  onSelect={() => handleSelect(pageHref(hit.id))}
                  data-testid={`search-knowledge-${hit.id}`}
                >
                  <BookOpen className="h-4 w-4 mr-2 flex-shrink-0 opacity-70" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium"><Marked text={hit.title} /></span>
                    <span className="block truncate text-xs opacity-75">
                      {where}{where && hit.snippet.length > 0 && " · "}<Marked text={hit.snippet} />
                    </span>
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        
        {/* Quick Navigation */}
        {filteredNavItems.length > 0 && (
          <CommandGroup heading="Quick Navigation">
            {filteredNavItems.map((item) => (
              <CommandItem
                key={item.path}
                  value={`nav-${item.path}`}
                onSelect={() => handleSelect(item.path)}
                data-testid={`search-nav-${item.name.toLowerCase()}`}
              >
                <item.icon className="h-4 w-4 mr-2 opacity-70" />
                <span>{item.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}

        {/* Projects */}
        {filteredProjects.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Projects">
              {filteredProjects.map((project) => (
                <CommandItem
                  key={project.id}
                  value={`project-${project.id}`}
                  onSelect={() => handleSelect(`/projects/${project.id}`)}
                  data-testid={`search-project-${project.id}`}
                >
                  <Folder className="h-4 w-4 mr-2 opacity-70" />
                  <span>{project.name}</span>
                  {project.isArchived && (
                    <span className="ml-2 text-xs opacity-70">(Archived)</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {/* Documents */}
        {documents.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Documents">
              {documents.map((doc) => (
                <CommandItem
                  key={`${doc.type}-${doc.id}`}
                  value={`document-${doc.type}-${doc.id}`}
                  onSelect={() => handleSelect(documentHref(doc))}
                  data-testid={`search-document-${doc.id}`}
                >
                  <FileText className="h-4 w-4 mr-2 flex-shrink-0 opacity-70" />
                  <span className="flex-shrink-0 whitespace-nowrap font-medium tabular-nums">{displayNumber(doc.number)}</span>
                  <span className="ml-2 min-w-0 flex-1 truncate text-xs opacity-70">
                    {[DOCUMENT_TYPE_INFO[doc.type].noun.replace(/^./, (c) => c.toUpperCase()), doc.title, doc.projectName].filter(Boolean).join(" · ")}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {/* Contacts */}
        {filteredContacts.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Contacts">
              {filteredContacts.map((contact) => (
                <CommandItem
                  key={contact.id}
                  value={`contact-${contact.id}`}
                  onSelect={() => handleSelect(`/contacts?id=${contact.id}`)}
                  data-testid={`search-contact-${contact.id}`}
                >
                  <Users className="h-4 w-4 mr-2 opacity-70" />
                  <span>{contact.name || contact.company || `${contact.firstName} ${contact.lastName}`}</span>
                  {contact.contactType && (
                    <span className="ml-2 text-xs opacity-70 capitalize">({contact.contactType})</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {/* Tasks */}
        {filteredTasks.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Tasks">
              {filteredTasks.map((task) => (
                <CommandItem
                  key={task.id}
                  value={`task-${task.id}`}
                  onSelect={() => handleSelect(task.projectId ? `/projects/${task.projectId}/tasks?taskId=${task.id}` : `/business/tasks?taskId=${task.id}`)}
                  data-testid={`search-task-${task.id}`}
                >
                  <CheckSquare className="h-4 w-4 mr-2 opacity-70" />
                  <span className="truncate">{task.title}</span>
                  {task.status && (
                    <span className="ml-2 text-xs opacity-70 capitalize">({task.status})</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}
